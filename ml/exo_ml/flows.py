"""Conditional Masked Autoregressive Flow (MAF) in PyTorch (Papamakarios et al. 2017; Germain et al. 2015).

Provides:
  - ConditionalMAF: exact log-density evaluation for training/validation NLL and exact autoregressive sampling.
  - FoldedConditionalMAF: mathematically identical module with binary MADE masks folded into standard nn.Linear
    weights so PyTorch dynamic int8 quantisation (`torch.ao.quantization.quantize_dynamic`) quantises every layer.
  - to_numpy_weights(): exports all weights (with masks folded) as plain numpy float32 arrays for the PyTorch-free
    inference runtime (`exo_ml.export`).
"""
from __future__ import annotations

import math
from typing import Dict, List, Sequence, Tuple

import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F

LOG_2PI = math.log(2.0 * math.pi)


def make_permutations(dim: int, n_blocks: int) -> List[List[int]]:
    """Alternating cyclic shifts and their reversals so every coordinate conditions on every other coordinate."""
    perms: List[List[int]] = []
    for k in range(n_blocks):
        shift = (k // 2) % dim
        base = [(i + shift) % dim for i in range(dim)]
        if k % 2 == 1:
            base = list(reversed(base))
        perms.append(base)
    return perms


def invert_permutation(perm: Sequence[int]) -> List[int]:
    inv = [0] * len(perm)
    for i, p in enumerate(perm):
        inv[p] = i
    return inv


def build_made_masks(dim: int, hidden_dim: int) -> Tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Constructs binary autoregressive masks (M1, M2, M3) for a 2-hidden-layer conditional MADE block.

    Input degrees: d_in = [1, 2, ..., dim].
    Hidden degrees cycle through {0, 1, ..., dim - 1}; degree-0 hidden units receive zero y-inputs and transform
    only the spectrum context vector nonlinearly, feeding all output coordinates (including d_out = 1).
    """
    d_in = np.arange(1, dim + 1, dtype=np.int64)
    d_h1 = np.arange(hidden_dim, dtype=np.int64) % dim
    d_h2 = np.arange(hidden_dim, dtype=np.int64) % dim
    d_out = np.concatenate([d_in, d_in])

    m1 = (d_h1[:, None] >= d_in[None, :]).astype(np.float32)   # (H, D)
    m2 = (d_h2[:, None] >= d_h1[None, :]).astype(np.float32)   # (H, H)
    m3 = (d_out[:, None] > d_h2[None, :]).astype(np.float32)   # (2D, H)
    return m1, m2, m3


class MaskedLinear(nn.Module):
    def __init__(self, in_features: int, out_features: int, mask: np.ndarray) -> None:
        super().__init__()
        self.linear = nn.Linear(in_features, out_features)
        self.register_buffer("mask", torch.from_numpy(mask.astype(np.float32)))

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        return F.linear(x, self.linear.weight * self.mask, self.linear.bias)

    def to_folded_linear(self) -> nn.Linear:
        folded = nn.Linear(self.linear.in_features, self.linear.out_features)
        with torch.no_grad():
            folded.weight.copy_(self.linear.weight * self.mask)
            folded.bias.copy_(self.linear.bias)
        return folded


class ContextEncoder(nn.Module):
    """Maps the 106-D (or 115-D) spectrum feature vector to a context embedding once per spectrum."""

    def __init__(self, x_dim: int, context_dim: int, dropout: float = 0.0) -> None:
        super().__init__()
        self.fc1 = nn.Linear(x_dim, context_dim)
        self.ln1 = nn.LayerNorm(context_dim, eps=1e-5)
        self.fc2 = nn.Linear(context_dim, context_dim)
        self.ln2 = nn.LayerNorm(context_dim, eps=1e-5)
        self.drop = nn.Dropout(dropout) if dropout > 0 else nn.Identity()

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        h = F.silu(self.ln1(self.fc1(x)))
        h_res = self.drop(self.fc2(h))
        return F.silu(self.ln2(h + h_res))


class MADEBlock(nn.Module):
    """One conditional autoregressive affine layer: w = (v - mu(v_<, c)) * exp(-s(v_<, c))."""

    def __init__(self, dim: int, context_dim: int, hidden_dim: int, max_log_scale: float = 2.0) -> None:
        super().__init__()
        self.dim = dim
        self.max_log_scale = max_log_scale
        m1, m2, m3 = build_made_masks(dim, hidden_dim)
        self.net1 = MaskedLinear(dim, hidden_dim, m1)
        self.ctx1 = nn.Linear(context_dim, hidden_dim, bias=False)
        self.net2 = MaskedLinear(hidden_dim, hidden_dim, m2)
        self.net3 = MaskedLinear(hidden_dim, 2 * dim, m3)
        self.ctx_out = nn.Linear(context_dim, 2 * dim, bias=False)
        # Zero-initialise output heads so each block begins as the identity transformation.
        nn.init.zeros_(self.net3.linear.weight)
        nn.init.zeros_(self.net3.linear.bias)
        nn.init.zeros_(self.ctx_out.weight)

    def _mu_and_scale(self, v: torch.Tensor, c: torch.Tensor) -> Tuple[torch.Tensor, torch.Tensor]:
        h1 = F.silu(self.net1(v) + self.ctx1(c))
        h2 = F.silu(self.net2(h1))
        out = self.net3(h2) + self.ctx_out(c)
        mu, raw_alpha = out[..., : self.dim], out[..., self.dim :]
        s = self.max_log_scale * torch.tanh(raw_alpha / self.max_log_scale)
        return mu, s

    def forward_step(self, v: torch.Tensor, c: torch.Tensor) -> Tuple[torch.Tensor, torch.Tensor]:
        mu, s = self._mu_and_scale(v, c)
        w = (v - mu) * torch.exp(-s)
        log_det = -s.sum(dim=-1)
        return w, log_det

    def inverse_step(self, w: torch.Tensor, c: torch.Tensor) -> torch.Tensor:
        v = torch.zeros_like(w)
        for j in range(self.dim):
            mu, s = self._mu_and_scale(v, c)
            v = v.clone()
            v[..., j] = w[..., j] * torch.exp(s[..., j]) + mu[..., j]
        return v


class FoldedMADEBlock(nn.Module):
    """MADEBlock with masks folded into standard nn.Linear modules and context hoisted outside the sample loop."""

    def __init__(self, block: MADEBlock) -> None:
        super().__init__()
        self.dim = block.dim
        self.max_log_scale = block.max_log_scale
        self.net1 = block.net1.to_folded_linear()
        self.ctx1 = nn.Linear(block.ctx1.in_features, block.ctx1.out_features, bias=False)
        self.net2 = block.net2.to_folded_linear()
        self.net3 = block.net3.to_folded_linear()
        self.ctx_out = nn.Linear(block.ctx_out.in_features, block.ctx_out.out_features, bias=False)
        with torch.no_grad():
            self.ctx1.weight.copy_(block.ctx1.weight)
            self.ctx_out.weight.copy_(block.ctx_out.weight)

    def inverse_step_hoisted(self, w: torch.Tensor, c_single: torch.Tensor) -> torch.Tensor:
        """w: (S, D), c_single: (1, C) -> v: (S, D)."""
        ctx1_proj = self.ctx1(c_single)
        ctx_out_proj = self.ctx_out(c_single)
        v = torch.zeros_like(w)
        for j in range(self.dim):
            h1 = F.silu(self.net1(v) + ctx1_proj)
            h2 = F.silu(self.net2(h1))
            out = self.net3(h2) + ctx_out_proj
            mu_j = out[:, j]
            raw_j = out[:, self.dim + j]
            s_j = self.max_log_scale * torch.tanh(raw_j / self.max_log_scale)
            v[:, j] = w[:, j] * torch.exp(s_j) + mu_j
        return v


class ConditionalMAF(nn.Module):
    """Conditional Masked Autoregressive Flow modelling p(y_std | x_std)."""

    def __init__(
        self,
        x_dim: int,
        y_dim: int = 6,
        context_dim: int = 128,
        hidden_dim: int = 192,
        n_blocks: int = 6,
        dropout: float = 0.0,
        max_log_scale: float = 2.0,
    ) -> None:
        super().__init__()
        self.x_dim = x_dim
        self.y_dim = y_dim
        self.context_dim = context_dim
        self.hidden_dim = hidden_dim
        self.n_blocks = n_blocks
        self.dropout = dropout
        self.max_log_scale = max_log_scale

        self.encoder = ContextEncoder(x_dim, context_dim, dropout=dropout)
        self.blocks = nn.ModuleList(
            [MADEBlock(y_dim, context_dim, hidden_dim, max_log_scale=max_log_scale) for _ in range(n_blocks)]
        )
        self.perms = make_permutations(y_dim, n_blocks)
        self.inv_perms = [invert_permutation(p) for p in self.perms]

    def forward_flow(self, y: torch.Tensor, x: torch.Tensor) -> Tuple[torch.Tensor, torch.Tensor]:
        c = self.encoder(x)
        u = y
        total_log_det = torch.zeros(y.shape[0], dtype=y.dtype, device=y.device)
        for block, perm in zip(self.blocks, self.perms):
            v = u[:, perm]
            u, ld = block.forward_step(v, c)
            total_log_det = total_log_det + ld
        return u, total_log_det

    def log_prob(self, y: torch.Tensor, x: torch.Tensor) -> torch.Tensor:
        z, log_det = self.forward_flow(y, x)
        log_base = -0.5 * (self.y_dim * LOG_2PI + (z ** 2).sum(dim=-1))
        return log_base + log_det

    def nll(self, y: torch.Tensor, x: torch.Tensor) -> torch.Tensor:
        return -self.log_prob(y, x).mean()

    @torch.no_grad()
    def inverse_flow(self, z: torch.Tensor, x: torch.Tensor) -> torch.Tensor:
        """Inverse transformation z -> y for matched batch shapes z (B, D), x (B, X)."""
        c = self.encoder(x)
        u = z
        for block, inv_perm in zip(reversed(self.blocks), reversed(self.inv_perms)):
            v = block.inverse_step(u, c)
            u = v[:, inv_perm]
        return u

    @torch.no_grad()
    def sample_eager(self, x_single: torch.Tensor, z_samples: torch.Tensor) -> torch.Tensor:
        """Eager PyTorch baseline for one spectrum x_single (X,) or (1, X) with z_samples (S, D)."""
        if x_single.ndim == 1:
            x_single = x_single[None, :]
        x_rep = x_single.expand(z_samples.shape[0], -1)
        return self.inverse_flow(z_samples, x_rep)

    def fold_masks(self) -> "FoldedConditionalMAF":
        self.eval()
        return FoldedConditionalMAF(self)

    def to_numpy_weights(self, prefix: str = "flow0") -> Dict[str, np.ndarray]:
        """Exports folded weights as float32 numpy arrays for `exo_ml.export.NumpyMAF`."""
        self.eval()
        arrays: Dict[str, np.ndarray] = {
            f"{prefix}_n_blocks": np.array(self.n_blocks, dtype=np.int64),
            f"{prefix}_y_dim": np.array(self.y_dim, dtype=np.int64),
            f"{prefix}_max_log_scale": np.array(self.max_log_scale, dtype=np.float32),
            f"{prefix}_perms": np.array(self.perms, dtype=np.int64),
            f"{prefix}_inv_perms": np.array(self.inv_perms, dtype=np.int64),
        }
        enc = self.encoder
        with torch.no_grad():
            arrays[f"{prefix}_enc_fc1_w"] = enc.fc1.weight.detach().cpu().numpy().astype(np.float32)
            arrays[f"{prefix}_enc_fc1_b"] = enc.fc1.bias.detach().cpu().numpy().astype(np.float32)
            arrays[f"{prefix}_enc_ln1_w"] = enc.ln1.weight.detach().cpu().numpy().astype(np.float32)
            arrays[f"{prefix}_enc_ln1_b"] = enc.ln1.bias.detach().cpu().numpy().astype(np.float32)
            arrays[f"{prefix}_enc_fc2_w"] = enc.fc2.weight.detach().cpu().numpy().astype(np.float32)
            arrays[f"{prefix}_enc_fc2_b"] = enc.fc2.bias.detach().cpu().numpy().astype(np.float32)
            arrays[f"{prefix}_enc_ln2_w"] = enc.ln2.weight.detach().cpu().numpy().astype(np.float32)
            arrays[f"{prefix}_enc_ln2_b"] = enc.ln2.bias.detach().cpu().numpy().astype(np.float32)

            for k, blk in enumerate(self.blocks):
                assert isinstance(blk, MADEBlock)
                arrays[f"{prefix}_b{k}_w1"] = (blk.net1.linear.weight * blk.net1.mask).detach().cpu().numpy().astype(np.float32)
                arrays[f"{prefix}_b{k}_b1"] = blk.net1.linear.bias.detach().cpu().numpy().astype(np.float32)
                arrays[f"{prefix}_b{k}_ctx1_w"] = blk.ctx1.weight.detach().cpu().numpy().astype(np.float32)
                arrays[f"{prefix}_b{k}_w2"] = (blk.net2.linear.weight * blk.net2.mask).detach().cpu().numpy().astype(np.float32)
                arrays[f"{prefix}_b{k}_b2"] = blk.net2.linear.bias.detach().cpu().numpy().astype(np.float32)
                arrays[f"{prefix}_b{k}_w3"] = (blk.net3.linear.weight * blk.net3.mask).detach().cpu().numpy().astype(np.float32)
                arrays[f"{prefix}_b{k}_b3"] = blk.net3.linear.bias.detach().cpu().numpy().astype(np.float32)
                arrays[f"{prefix}_b{k}_ctx_out_w"] = blk.ctx_out.weight.detach().cpu().numpy().astype(np.float32)
        return arrays


class FoldedConditionalMAF(nn.Module):
    """Folded PyTorch MAF compatible with `torch.ao.quantization.quantize_dynamic(..., {nn.Linear}, dtype=torch.qint8)`."""

    def __init__(self, maf: ConditionalMAF) -> None:
        super().__init__()
        self.y_dim = maf.y_dim
        self.inv_perms = [list(p) for p in maf.inv_perms]
        self.encoder = ContextEncoder(maf.x_dim, maf.context_dim, dropout=0.0)
        with torch.no_grad():
            self.encoder.load_state_dict(maf.encoder.state_dict())
        self.encoder.eval()
        self.blocks = nn.ModuleList([FoldedMADEBlock(b) for b in maf.blocks])  # type: ignore[arg-type]

    @torch.no_grad()
    def sample_one(self, x_single: torch.Tensor, z_samples: torch.Tensor) -> torch.Tensor:
        if x_single.ndim == 1:
            x_single = x_single[None, :]
        c = self.encoder(x_single)
        u = z_samples.clone()
        for block, inv_perm in zip(reversed(self.blocks), reversed(self.inv_perms)):
            assert isinstance(block, FoldedMADEBlock)
            v = block.inverse_step_hoisted(u, c)
            u = v[:, inv_perm]
        return u
