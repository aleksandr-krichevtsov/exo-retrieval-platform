"""Compared models M0-M4 with a shared training, NLL and posterior-quantile interface (protocol section 4).

  M0  PriorMeanModel       training mean & marginal quantiles (naive K2a reference)
  M1  QuantileGBRModel     scikit-learn HistGradientBoostingRegressor at 2.5/16/50/84/97.5 % quantiles
  M2  GaussianMLPModel     PyTorch residual MLP outputting diagonal Gaussian mean and log-variance (exact NLL)
  M3  ConditionalMAFModel  PyTorch conditional masked autoregressive flow (exact NLL, joint posterior samples)
  M4  FlowEnsembleModel    Equal mixture of K=5 independently seeded M3 flows (exact log-sum-exp NLL, joint samples)
"""
from __future__ import annotations

import copy
import time
from dataclasses import dataclass, field
from typing import Callable, Dict, List, Optional, Sequence, Tuple

import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F
from scipy.stats import norm
from sklearn.ensemble import HistGradientBoostingRegressor

from .export import NumpyMAF, SurrogateBundle
from .features import FeatureScaler, add_noise_realisation
from .flows import LOG_2PI, ConditionalMAF
from .metrics import QUANTILE_LEVELS, quantiles_from_samples
from .ood import OODDetector

GAUSSIAN_Z = np.array([norm.ppf(q) for q in QUANTILE_LEVELS], dtype=np.float64)


def pick_device(prefer_cuda: bool = True) -> torch.device:
    if prefer_cuda and torch.cuda.is_available():
        return torch.device("cuda")
    return torch.device("cpu")


def set_all_seeds(seed: int) -> None:
    np.random.seed(seed)
    torch.manual_seed(seed)
    if torch.cuda.is_available():
        torch.cuda.manual_seed_all(seed)


# --------------------------------------------------------------------------- M0: Prior-mean predictor
class PriorMeanModel:
    """M0: predicts training-set mean as centre and training-set marginal quantiles as credible intervals."""

    def __init__(self) -> None:
        self.template_quantiles: Optional[np.ndarray] = None  # (5, D)

    def fit(self, train_targets: np.ndarray) -> "PriorMeanModel":
        y = np.asarray(train_targets, dtype=np.float64)
        qs = np.quantile(y, QUANTILE_LEVELS, axis=0)  # (5, D)
        mean = y.mean(axis=0)
        qs[2] = np.clip(mean, qs[1], qs[3])
        self.template_quantiles = qs
        return self

    def predict_quantiles(self, n_spectra: int) -> np.ndarray:
        if self.template_quantiles is None:
            raise RuntimeError("PriorMeanModel is not fitted")
        return np.repeat(self.template_quantiles[None, :, :], n_spectra, axis=0)


# --------------------------------------------------------------------------- M1: Gradient-boosted quantile trees
class QuantileGBRModel:
    """M1: per-parameter, per-quantile HistGradientBoostingRegressor (classical ML baseline)."""

    def __init__(
        self,
        max_iter: int = 250,
        learning_rate: float = 0.06,
        max_leaf_nodes: int = 63,
        min_samples_leaf: int = 30,
        l2_regularization: float = 1.0,
        seed: int = 0,
    ) -> None:
        self.max_iter = max_iter
        self.learning_rate = learning_rate
        self.max_leaf_nodes = max_leaf_nodes
        self.min_samples_leaf = min_samples_leaf
        self.l2_regularization = l2_regularization
        self.seed = seed
        self.scaler: Optional[FeatureScaler] = None
        self.estimators: List[List[HistGradientBoostingRegressor]] = []
        self.train_seconds: float = 0.0

    def fit(
        self,
        scaler: FeatureScaler,
        train_spectrum: np.ndarray,
        train_noise: np.ndarray,
        train_targets: np.ndarray,
        noise_augment: bool = True,
    ) -> "QuantileGBRModel":
        t0 = time.perf_counter()
        self.scaler = scaler
        rng = np.random.default_rng(self.seed + 1000)
        spec = add_noise_realisation(train_spectrum, train_noise, rng) if noise_augment else train_spectrum
        x_tr = scaler.transform_x(spec, train_noise)
        y_tr = np.asarray(train_targets, dtype=np.float64)

        self.estimators = []
        for j in range(y_tr.shape[1]):
            col_models: List[HistGradientBoostingRegressor] = []
            for q_idx, q in enumerate(QUANTILE_LEVELS):
                reg = HistGradientBoostingRegressor(
                    loss="quantile",
                    quantile=float(q),
                    max_iter=self.max_iter,
                    learning_rate=self.learning_rate,
                    max_leaf_nodes=self.max_leaf_nodes,
                    min_samples_leaf=self.min_samples_leaf,
                    l2_regularization=self.l2_regularization,
                    early_stopping=True,
                    validation_fraction=0.1,
                    n_iter_no_change=15,
                    random_state=self.seed * 100 + j * 10 + q_idx,
                )
                reg.fit(x_tr, y_tr[:, j])
                col_models.append(reg)
            self.estimators.append(col_models)
        self.train_seconds = time.perf_counter() - t0
        return self

    def predict_quantiles(self, spectrum: np.ndarray, noise: np.ndarray) -> np.ndarray:
        if self.scaler is None or not self.estimators:
            raise RuntimeError("QuantileGBRModel is not fitted")
        x = self.scaler.transform_x(spectrum, noise)
        n = x.shape[0]
        d = len(self.estimators)
        out = np.empty((n, len(QUANTILE_LEVELS), d), dtype=np.float64)
        for j, col_models in enumerate(self.estimators):
            for qi, reg in enumerate(col_models):
                out[:, qi, j] = reg.predict(x)
        # Enforce non-crossing monotonic quantiles per spectrum and parameter.
        return np.sort(out, axis=1)


# --------------------------------------------------------------------------- M2: Gaussian MLP
class GaussianMLPNet(nn.Module):
    def __init__(self, x_dim: int, y_dim: int = 6, hidden_dim: int = 256, n_layers: int = 3, dropout: float = 0.05) -> None:
        super().__init__()
        self.y_dim = y_dim
        self.in_proj = nn.Linear(x_dim, hidden_dim)
        self.in_ln = nn.LayerNorm(hidden_dim)
        self.blocks = nn.ModuleList()
        for _ in range(n_layers):
            self.blocks.append(nn.Sequential(
                nn.Linear(hidden_dim, hidden_dim),
                nn.LayerNorm(hidden_dim),
                nn.SiLU(),
                nn.Dropout(dropout) if dropout > 0 else nn.Identity(),
                nn.Linear(hidden_dim, hidden_dim),
                nn.LayerNorm(hidden_dim),
            ))
        self.head = nn.Linear(hidden_dim, 2 * y_dim)
        nn.init.zeros_(self.head.weight)
        nn.init.zeros_(self.head.bias)

    def forward(self, x: torch.Tensor) -> Tuple[torch.Tensor, torch.Tensor]:
        h = F.silu(self.in_ln(self.in_proj(x)))
        for blk in self.blocks:
            h = F.silu(h + blk(h))
        out = self.head(h)
        mu, raw_lv = out[:, : self.y_dim], out[:, self.y_dim :]
        # Smoothly bound log-variance in [-10, 3] for numerical stability.
        log_var = -3.5 + 6.5 * torch.tanh(raw_lv / 6.5)
        return mu, log_var

    def log_prob(self, y: torch.Tensor, x: torch.Tensor) -> torch.Tensor:
        mu, log_var = self.forward(x)
        inv_var = torch.exp(-log_var)
        return -0.5 * (self.y_dim * LOG_2PI + log_var.sum(dim=-1) + ((y - mu) ** 2 * inv_var).sum(dim=-1))

    def nll(self, y: torch.Tensor, x: torch.Tensor) -> torch.Tensor:
        return -self.log_prob(y, x).mean()


@dataclass
class TrainingHistory:
    epochs: List[int] = field(default_factory=list)
    train_nll: List[float] = field(default_factory=list)
    val_nll: List[float] = field(default_factory=list)
    best_epoch: int = 0
    best_val_nll: float = float("inf")
    train_seconds: float = 0.0


def _train_neural_density(
    net: nn.Module,
    scaler: FeatureScaler,
    train_spectrum: np.ndarray,
    train_noise: np.ndarray,
    train_targets: np.ndarray,
    val_spectrum_eval: np.ndarray,
    val_noise_eval: np.ndarray,
    val_targets: np.ndarray,
    *,
    train_aux: Optional[np.ndarray] = None,
    val_aux: Optional[np.ndarray] = None,
    noise_augment: bool = True,
    epochs: int = 60,
    batch_size: int = 512,
    lr: float = 1e-3,
    weight_decay: float = 1e-4,
    patience: int = 12,
    seed: int = 0,
    device: Optional[torch.device] = None,
    epoch_callback: Optional[Callable[[Dict[str, object]], None]] = None,
) -> TrainingHistory:
    """Shared training loop with dynamic per-epoch noise augmentation (D5a) and validation NLL early stopping."""
    set_all_seeds(seed)
    dev = device or pick_device()
    net.to(dev)
    t0 = time.perf_counter()

    y_tr_std = torch.from_numpy(scaler.transform_y(train_targets).astype(np.float32)).to(dev)
    x_va_std = torch.from_numpy(scaler.transform_x(val_spectrum_eval, val_noise_eval, aux=val_aux).astype(np.float32)).to(dev)
    y_va_std = torch.from_numpy(scaler.transform_y(val_targets).astype(np.float32)).to(dev)

    x_tr_clean: Optional[torch.Tensor] = None
    if not noise_augment:
        x_tr_clean = torch.from_numpy(scaler.transform_x(train_spectrum, train_noise, aux=train_aux).astype(np.float32)).to(dev)

    opt = torch.optim.AdamW(net.parameters(), lr=lr, weight_decay=weight_decay)
    sched = torch.optim.lr_scheduler.CosineAnnealingLR(opt, T_max=max(epochs, 1), eta_min=lr * 0.02)

    rng = np.random.default_rng(seed + 50000)
    n_train = len(train_spectrum)
    hist = TrainingHistory()
    best_state = copy.deepcopy(net.state_dict())
    bad_epochs = 0

    for ep in range(1, epochs + 1):
        ep_t0 = time.perf_counter()
        if noise_augment:
            noisy_spec = add_noise_realisation(train_spectrum, train_noise, rng)
            x_ep = torch.from_numpy(scaler.transform_x(noisy_spec, train_noise, aux=train_aux).astype(np.float32)).to(dev)
        else:
            assert x_tr_clean is not None
            x_ep = x_tr_clean

        perm = torch.randperm(n_train, device=dev)
        net.train()
        running_loss = 0.0
        seen = 0
        for start in range(0, n_train, batch_size):
            idx = perm[start : start + batch_size]
            xb = x_ep[idx]
            yb = y_tr_std[idx]
            opt.zero_grad(set_to_none=True)
            loss = net.nll(yb, xb)  # type: ignore[operator]
            loss.backward()
            torch.nn.utils.clip_grad_norm_(net.parameters(), max_norm=2.0)
            opt.step()
            running_loss += float(loss.detach().item()) * len(idx)
            seen += len(idx)
        sched.step()
        tr_nll = running_loss / max(seen, 1)

        net.eval()
        with torch.no_grad():
            va_losses = []
            va_counts = []
            for start in range(0, len(x_va_std), 2048):
                xb = x_va_std[start : start + 2048]
                yb = y_va_std[start : start + 2048]
                va_losses.append(float(net.nll(yb, xb).item()) * len(xb))  # type: ignore[operator]
                va_counts.append(len(xb))
            va_nll = sum(va_losses) / max(sum(va_counts), 1)

        hist.epochs.append(ep)
        hist.train_nll.append(tr_nll)
        hist.val_nll.append(va_nll)

        if va_nll < hist.best_val_nll - 1e-5:
            hist.best_val_nll = va_nll
            hist.best_epoch = ep
            best_state = copy.deepcopy(net.state_dict())
            bad_epochs = 0
        else:
            bad_epochs += 1

        if epoch_callback is not None:
            epoch_callback(
                {
                    "epoch": ep,
                    "totalEpochs": epochs,
                    "trainNll": float(tr_nll),
                    "valNll": float(va_nll),
                    "bestValNll": float(hist.best_val_nll),
                    "epochDurationMs": round((time.perf_counter() - ep_t0) * 1000.0, 2),
                }
            )

        if bad_epochs >= patience:
            break

    net.load_state_dict(best_state)
    net.eval()
    hist.train_seconds = time.perf_counter() - t0
    return hist


class GaussianMLPModel:
    """M2 wrapper providing training, exact NLL, quantiles and posterior samples."""

    def __init__(
        self,
        hidden_dim: int = 256,
        n_layers: int = 3,
        dropout: float = 0.05,
        lr: float = 1e-3,
        weight_decay: float = 1e-4,
        batch_size: int = 512,
        epochs: int = 60,
        patience: int = 12,
        seed: int = 0,
    ) -> None:
        self.hidden_dim = hidden_dim
        self.n_layers = n_layers
        self.dropout = dropout
        self.lr = lr
        self.weight_decay = weight_decay
        self.batch_size = batch_size
        self.epochs = epochs
        self.patience = patience
        self.seed = seed
        self.scaler: Optional[FeatureScaler] = None
        self.net: Optional[GaussianMLPNet] = None
        self.history: Optional[TrainingHistory] = None
        self.device: torch.device = pick_device()

    def fit(
        self,
        scaler: FeatureScaler,
        train_spectrum: np.ndarray,
        train_noise: np.ndarray,
        train_targets: np.ndarray,
        val_spectrum_eval: np.ndarray,
        val_noise_eval: np.ndarray,
        val_targets: np.ndarray,
        noise_augment: bool = True,
        device: Optional[torch.device] = None,
        epoch_callback: Optional[Callable[[Dict[str, object]], None]] = None,
    ) -> "GaussianMLPModel":
        self.scaler = scaler
        self.device = device or pick_device()
        self.net = GaussianMLPNet(
            x_dim=scaler.n_features,
            y_dim=scaler.n_targets,
            hidden_dim=self.hidden_dim,
            n_layers=self.n_layers,
            dropout=self.dropout,
        )
        self.history = _train_neural_density(
            self.net,
            scaler,
            train_spectrum,
            train_noise,
            train_targets,
            val_spectrum_eval,
            val_noise_eval,
            val_targets,
            noise_augment=noise_augment,
            epochs=self.epochs,
            batch_size=self.batch_size,
            lr=self.lr,
            weight_decay=self.weight_decay,
            patience=self.patience,
            seed=self.seed,
            device=self.device,
            epoch_callback=epoch_callback,
        )
        return self

    @torch.no_grad()
    def evaluate_nll(self, spectrum: np.ndarray, noise: np.ndarray, targets: np.ndarray) -> float:
        assert self.net is not None and self.scaler is not None
        self.net.eval()
        x = torch.from_numpy(self.scaler.transform_x(spectrum, noise).astype(np.float32)).to(self.device)
        y = torch.from_numpy(self.scaler.transform_y(targets).astype(np.float32)).to(self.device)
        total, count = 0.0, 0
        for s in range(0, len(x), 2048):
            xb, yb = x[s : s + 2048], y[s : s + 2048]
            total += float(self.net.nll(yb, xb).item()) * len(xb)
            count += len(xb)
        return total / max(count, 1)

    @torch.no_grad()
    def predict_quantiles_and_samples(
        self,
        spectrum: np.ndarray,
        noise: np.ndarray,
        n_samples: int = 2000,
        seed: int = 0,
    ) -> Tuple[np.ndarray, np.ndarray]:
        assert self.net is not None and self.scaler is not None
        self.net.eval()
        x = torch.from_numpy(self.scaler.transform_x(spectrum, noise).astype(np.float32)).to(self.device)
        mus, stds = [], []
        for s in range(0, len(x), 2048):
            mu, lv = self.net(x[s : s + 2048])
            mus.append(mu.cpu().numpy())
            stds.append(np.exp(0.5 * lv.cpu().numpy()))
        mu_std = np.concatenate(mus, axis=0).astype(np.float64)
        sd_std = np.concatenate(stds, axis=0).astype(np.float64)

        q_std = mu_std[:, None, :] + GAUSSIAN_Z[None, :, None] * sd_std[:, None, :]
        q_phys = self.scaler.inverse_transform_y(q_std)

        rng = np.random.default_rng(seed)
        eps = rng.standard_normal((len(mu_std), n_samples, mu_std.shape[1]))
        samp_phys = self.scaler.inverse_transform_y(mu_std[:, None, :] + sd_std[:, None, :] * eps)
        return q_phys, samp_phys


# --------------------------------------------------------------------------- M3: Conditional MAF
class ConditionalMAFModel:
    """M3 wrapper: conditional masked autoregressive flow with fast batched GPU sampling."""

    def __init__(
        self,
        context_dim: int = 128,
        hidden_dim: int = 192,
        n_blocks: int = 6,
        dropout: float = 0.0,
        lr: float = 1e-3,
        weight_decay: float = 1e-4,
        batch_size: int = 512,
        epochs: int = 70,
        patience: int = 14,
        seed: int = 0,
    ) -> None:
        self.context_dim = context_dim
        self.hidden_dim = hidden_dim
        self.n_blocks = n_blocks
        self.dropout = dropout
        self.lr = lr
        self.weight_decay = weight_decay
        self.batch_size = batch_size
        self.epochs = epochs
        self.patience = patience
        self.seed = seed
        self.scaler: Optional[FeatureScaler] = None
        self.net: Optional[ConditionalMAF] = None
        self.history: Optional[TrainingHistory] = None
        self.device: torch.device = pick_device()

    def fit(
        self,
        scaler: FeatureScaler,
        train_spectrum: np.ndarray,
        train_noise: np.ndarray,
        train_targets: np.ndarray,
        val_spectrum_eval: np.ndarray,
        val_noise_eval: np.ndarray,
        val_targets: np.ndarray,
        *,
        train_aux: Optional[np.ndarray] = None,
        val_aux: Optional[np.ndarray] = None,
        noise_augment: bool = True,
        device: Optional[torch.device] = None,
        epoch_callback: Optional[Callable[[Dict[str, object]], None]] = None,
    ) -> "ConditionalMAFModel":
        self.scaler = scaler
        self.device = device or pick_device()
        self.net = ConditionalMAF(
            x_dim=scaler.n_features,
            y_dim=scaler.n_targets,
            context_dim=self.context_dim,
            hidden_dim=self.hidden_dim,
            n_blocks=self.n_blocks,
            dropout=self.dropout,
        )
        self.history = _train_neural_density(
            self.net,
            scaler,
            train_spectrum,
            train_noise,
            train_targets,
            val_spectrum_eval,
            val_noise_eval,
            val_targets,
            train_aux=train_aux,
            val_aux=val_aux,
            noise_augment=noise_augment,
            epochs=self.epochs,
            batch_size=self.batch_size,
            lr=self.lr,
            weight_decay=self.weight_decay,
            patience=self.patience,
            seed=self.seed,
            device=self.device,
            epoch_callback=epoch_callback,
        )
        return self

    @torch.no_grad()
    def log_prob_array(self, spectrum: np.ndarray, noise: np.ndarray, targets: np.ndarray,
                       aux: Optional[np.ndarray] = None) -> np.ndarray:
        assert self.net is not None and self.scaler is not None
        self.net.eval()
        x = torch.from_numpy(self.scaler.transform_x(spectrum, noise, aux=aux).astype(np.float32)).to(self.device)
        y = torch.from_numpy(self.scaler.transform_y(targets).astype(np.float32)).to(self.device)
        parts: List[np.ndarray] = []
        for s in range(0, len(x), 2048):
            lp = self.net.log_prob(y[s : s + 2048], x[s : s + 2048])
            parts.append(lp.cpu().numpy())
        return np.concatenate(parts, axis=0)

    def evaluate_nll(self, spectrum: np.ndarray, noise: np.ndarray, targets: np.ndarray,
                     aux: Optional[np.ndarray] = None) -> float:
        return float(-self.log_prob_array(spectrum, noise, targets, aux=aux).mean())

    @torch.no_grad()
    def sample_posterior_batch(
        self,
        spectrum: np.ndarray,
        noise: np.ndarray,
        n_samples: int = 2000,
        seed: int = 0,
        chunk_size: int = 128,
        aux: Optional[np.ndarray] = None,
    ) -> np.ndarray:
        """Draws (N, n_samples, 6) physical posterior samples in batched GPU/CPU kernels."""
        assert self.net is not None and self.scaler is not None
        self.net.eval()
        x_np = self.scaler.transform_x(spectrum, noise, aux=aux).astype(np.float32)
        n_total = len(x_np)
        d = self.scaler.n_targets
        out = np.empty((n_total, n_samples, d), dtype=np.float32)

        gen = torch.Generator(device=self.device)
        gen.manual_seed(seed)

        for start in range(0, n_total, chunk_size):
            end = min(start + chunk_size, n_total)
            b = end - start
            xb = torch.from_numpy(x_np[start:end]).to(self.device)
            c = self.net.encoder(xb)                              # (B, C)
            c_rep = c[:, None, :].expand(b, n_samples, -1).reshape(b * n_samples, -1)
            u = torch.randn((b * n_samples, d), generator=gen, device=self.device, dtype=torch.float32)
            for block, inv_perm in zip(reversed(self.net.blocks), reversed(self.net.inv_perms)):
                v = block.inverse_step(u, c_rep)
                u = v[:, inv_perm]
            y_std = u.reshape(b, n_samples, d).cpu().numpy()
            out[start:end] = self.scaler.inverse_transform_y(y_std).astype(np.float32)
        return out

    def predict_quantiles_and_samples(
        self,
        spectrum: np.ndarray,
        noise: np.ndarray,
        n_samples: int = 2000,
        seed: int = 0,
        aux: Optional[np.ndarray] = None,
    ) -> Tuple[np.ndarray, np.ndarray]:
        samples = self.sample_posterior_batch(spectrum, noise, n_samples=n_samples, seed=seed, aux=aux)
        qs = quantiles_from_samples(samples)
        return qs, samples


# --------------------------------------------------------------------------- M4: Ensemble of K M3 flows
class FlowEnsembleModel:
    """M4: equal-weight mixture of K independently seeded M3 flows."""

    def __init__(self, members: Sequence[ConditionalMAFModel]) -> None:
        if not members:
            raise ValueError("FlowEnsembleModel needs at least one member flow")
        self.members = list(members)
        self.scaler = members[0].scaler

    def evaluate_nll(self, spectrum: np.ndarray, noise: np.ndarray, targets: np.ndarray) -> float:
        lps = np.stack([m.log_prob_array(spectrum, noise, targets) for m in self.members], axis=0)  # (K, N)
        max_lp = np.max(lps, axis=0)
        mix_lp = max_lp + np.log(np.mean(np.exp(lps - max_lp[None, :]), axis=0))
        return float(-mix_lp.mean())

    def sample_posterior_batch(
        self,
        spectrum: np.ndarray,
        noise: np.ndarray,
        n_samples: int = 2000,
        seed: int = 0,
    ) -> np.ndarray:
        k = len(self.members)
        base = n_samples // k
        rem = n_samples % k
        parts = []
        for idx, member in enumerate(self.members):
            cnt = base + (1 if idx < rem else 0)
            if cnt <= 0:
                continue
            parts.append(member.sample_posterior_batch(spectrum, noise, n_samples=cnt, seed=seed + idx * 997))
        return np.concatenate(parts, axis=1)

    def predict_quantiles_and_samples(
        self,
        spectrum: np.ndarray,
        noise: np.ndarray,
        n_samples: int = 2000,
        seed: int = 0,
    ) -> Tuple[np.ndarray, np.ndarray]:
        samples = self.sample_posterior_batch(spectrum, noise, n_samples=n_samples, seed=seed)
        return quantiles_from_samples(samples), samples

    def export_bundle(
        self,
        ood: OODDetector,
        wavelength: np.ndarray,
        width: np.ndarray,
        metadata: Dict[str, object],
    ) -> SurrogateBundle:
        assert self.scaler is not None
        raw_arrays: Dict[str, np.ndarray] = {}
        flows_np: List[NumpyMAF] = []
        for i, m in enumerate(self.members):
            assert m.net is not None
            w_dict = m.net.to_numpy_weights(prefix=f"flow{i}")
            raw_arrays.update(w_dict)
            flows_np.append(NumpyMAF(w_dict, prefix=f"flow{i}"))
        return SurrogateBundle(
            metadata=metadata,
            wavelength_grid=wavelength,
            wavelength_width=width,
            scaler=self.scaler,
            ood=ood,
            flows=flows_np,
            raw_arrays=raw_arrays,
        )


def choose_deployed_model(
    candidates: Sequence[Dict[str, object]],
    min_cov95: float = 0.85,
    tie_rel_tol: float = 0.01,
) -> Dict[str, object]:
    """Protocol section 4 fixed deployment rule:
    Among M2-M4, choose the model with the lowest validation NLL of the standardised targets whose 95 % validation
    coverage is >= 85 % for every parameter; ties within 1 % relative NLL -> the cheaper model (lower `cost_rank`).
    """
    eligible = [c for c in candidates if float(c["min_cov95"]) >= min_cov95]
    pool = eligible if eligible else list(candidates)
    best_nll = min(float(c["val_nll"]) for c in pool)
    denom = max(abs(best_nll), 1e-8)
    within_tie = [c for c in pool if abs(float(c["val_nll"]) - best_nll) / denom <= tie_rel_tol]
    within_tie.sort(key=lambda c: (int(c["cost_rank"]), float(c["val_nll"])))
    chosen = dict(within_tie[0])
    chosen["eligible_count"] = len(eligible)
    chosen["best_val_nll_in_pool"] = best_nll
    chosen["within_1pct_tie_models"] = [str(c["model_id"]) for c in within_tie]
    return chosen
