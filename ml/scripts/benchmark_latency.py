"""Single-core inference cost and optimisation benchmark (protocol section 7, H4 / NFR-1).

MUST be invoked with `OMP_NUM_THREADS=1 MKL_NUM_THREADS=1 OPENBLAS_NUM_THREADS=1` set in the environment
before starting Python so BLAS/OpenMP and PyTorch execute strictly on one CPU core.

Measures on 200 held-out spectra (after 10 warm-up calls), 2,000 posterior samples + OOD reliability flag:
  1. PyTorch eager baseline (masks multiplied dynamically per forward pass, context repeated across samples)
  2. Optimised NumPy runtime (masks folded into weights, context hoisted once per spectrum, 2-row output slicing)
  3. PyTorch dynamic int8 quantisation (`torch.ao.quantization.quantize_dynamic` on `FoldedConditionalMAF`)
  4. NumPy int8 weight-quantised bundle (4x compressed symmetric per-channel int8 weights)
Next to each stage's median and P90 latency, computes exact K2(a) across all 2,202 held-out spectra with NS.
"""
from __future__ import annotations

import os

os.environ.setdefault("OMP_NUM_THREADS", "1")
os.environ.setdefault("MKL_NUM_THREADS", "1")
os.environ.setdefault("OPENBLAS_NUM_THREADS", "1")
os.environ.setdefault("NUMEXPR_NUM_THREADS", "1")

import argparse
import json
import platform
import sys
import time
from typing import Callable, Dict, List

import numpy as np
import torch

torch.set_num_threads(1)
try:
    torch.set_num_interop_threads(1)
except RuntimeError:
    pass

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
from exo_ml import PARAMETERS  # noqa: E402
from exo_ml.export import SurrogateBundle, deterministic_spectrum_seed  # noqa: E402
from exo_ml.flows import ConditionalMAF  # noqa: E402
from exo_ml.metrics import QUANTILE_LEVELS, per_spectrum_k2a  # noqa: E402


def _measure_latency(
    fn_one: Callable[[np.ndarray, np.ndarray, int], object],
    spectra: np.ndarray,
    noises: np.ndarray,
    wavelength: np.ndarray,
    warmup: int = 10,
) -> Dict[str, float]:
    seeds = [deterministic_spectrum_seed(wavelength, spectra[i], noises[i]) for i in range(len(spectra))]
    for i in range(min(warmup, len(spectra))):
        fn_one(spectra[i], noises[i], seeds[i])
    times: List[float] = []
    for i in range(len(spectra)):
        t0 = time.perf_counter()
        fn_one(spectra[i], noises[i], seeds[i])
        times.append(time.perf_counter() - t0)
    arr = np.array(times, dtype=np.float64)
    return {
        "median_s": float(np.median(arr)),
        "p90_s": float(np.percentile(arr, 90)),
        "mean_s": float(np.mean(arr)),
        "min_s": float(np.min(arr)),
        "max_s": float(np.max(arr)),
        "median_ms": round(float(np.median(arr) * 1000.0), 3),
        "p90_ms": round(float(np.percentile(arr, 90) * 1000.0), 3),
        "h4_le_1s": bool(np.median(arr) <= 1.0),
    }


def _evaluate_all_k2a(
    fn_quantiles: Callable[[np.ndarray, np.ndarray, int], np.ndarray],
    spectra: np.ndarray,
    noises: np.ndarray,
    ns_quantiles: np.ndarray,
    wavelength: np.ndarray,
) -> Dict[str, object]:
    preds = np.empty((len(spectra), len(QUANTILE_LEVELS), len(PARAMETERS)), dtype=np.float64)
    for i in range(len(spectra)):
        seed = deterministic_spectrum_seed(wavelength, spectra[i], noises[i])
        preds[i] = fn_quantiles(spectra[i], noises[i], seed)
    k2a = per_spectrum_k2a(preds, ns_quantiles).mean(axis=0)
    return {
        "per_parameter": {code: float(k2a[j]) for j, code in enumerate(PARAMETERS)},
        "mean_k2a": float(k2a.mean()),
        "max_k2a": float(k2a.max()),
    }


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--data-dir", required=True)
    ap.add_argument("--checkpoints", required=True, help="Path to deployed PyTorch checkpoint (.pt)")
    ap.add_argument("--bundle", required=True, help="Path to exported SurrogateBundle (.npz)")
    ap.add_argument("--out", required=True, help="Output JSON path")
    ap.add_argument("--n-latency", type=int, default=200)
    ap.add_argument("--warmup", type=int, default=10)
    ap.add_argument("--samples", type=int, default=2000)
    args = ap.parse_args(argv)

    ds = np.load(os.path.join(args.data_dir, "dataset.npz"), allow_pickle=False)
    ns = np.load(os.path.join(args.data_dir, "ns_summary.npz"), allow_pickle=False)
    sel_held_ns = (ds["source"] == 0) & ds["keep"] & (ds["split"] == 2) & ns["has_trace"]
    held_spec = ds["spectrum"][sel_held_ns]
    held_noise = ds["noise"][sel_held_ns]
    held_ns_q = ns["quantiles"][sel_held_ns]

    lat_spec = held_spec[: args.n_latency]
    lat_noise = held_noise[: args.n_latency]

    bundle_fp32 = SurrogateBundle.load(args.bundle, int8_weights=False)
    bundle_int8 = SurrogateBundle.load(args.bundle, int8_weights=True)
    wl = bundle_fp32.wavelength_grid
    scaler = bundle_fp32.scaler
    ood = bundle_fp32.ood

    ckpt = torch.load(args.checkpoints, map_location="cpu", weights_only=True)
    arch = ckpt["arch"]
    torch_flows: List[ConditionalMAF] = []
    for state in ckpt["member_states"]:
        net = ConditionalMAF(
            x_dim=int(arch["x_dim"]),
            y_dim=int(arch["y_dim"]),
            context_dim=int(arch["context_dim"]),
            hidden_dim=int(arch["hidden_dim"]),
            n_blocks=int(arch["n_blocks"]),
            dropout=0.0,
        )
        net.load_state_dict(state)
        net.eval()
        torch_flows.append(net)

    folded_flows = [net.fold_masks() for net in torch_flows]
    try:
        quant_flows = [
            torch.ao.quantization.quantize_dynamic(f, {torch.nn.Linear}, dtype=torch.qint8)
            for f in folded_flows
        ]
    except Exception:
        torch.backends.quantized.engine = "qnnpack"
        quant_flows = [
            torch.ao.quantization.quantize_dynamic(f, {torch.nn.Linear}, dtype=torch.qint8)
            for f in folded_flows
        ]

    n_flows = len(torch_flows)
    n_samples = args.samples

    def run_torch_eager(s: np.ndarray, n: np.ndarray, seed: int) -> np.ndarray:
        rng = np.random.default_rng(seed)
        ood.evaluate(scaler, s, n)
        x_sc = torch.from_numpy(scaler.transform_x(s, n).astype(np.float32))
        base = n_samples // n_flows
        rem = n_samples % n_flows
        parts = []
        for idx, net in enumerate(torch_flows):
            cnt = base + (1 if idx < rem else 0)
            z = torch.from_numpy(rng.standard_normal((cnt, net.y_dim), dtype=np.float32))
            parts.append(net.sample_eager(x_sc, z).numpy())
        y_phys = scaler.inverse_transform_y(np.concatenate(parts, axis=0))
        return np.quantile(y_phys, QUANTILE_LEVELS, axis=0)

    def run_numpy_opt(s: np.ndarray, n: np.ndarray, seed: int) -> np.ndarray:
        samp, _ = bundle_fp32.sample_posterior(s, n, n_samples=n_samples, seed=seed)
        return np.quantile(samp, QUANTILE_LEVELS, axis=0)

    def run_torch_int8(s: np.ndarray, n: np.ndarray, seed: int) -> np.ndarray:
        rng = np.random.default_rng(seed)
        ood.evaluate(scaler, s, n)
        x_sc = torch.from_numpy(scaler.transform_x(s, n).astype(np.float32))
        base = n_samples // n_flows
        rem = n_samples % n_flows
        parts = []
        for idx, qnet in enumerate(quant_flows):
            cnt = base + (1 if idx < rem else 0)
            z = torch.from_numpy(rng.standard_normal((cnt, 6), dtype=np.float32))
            parts.append(qnet.sample_one(x_sc, z).numpy())
        y_phys = scaler.inverse_transform_y(np.concatenate(parts, axis=0))
        return np.quantile(y_phys, QUANTILE_LEVELS, axis=0)

    def run_numpy_int8(s: np.ndarray, n: np.ndarray, seed: int) -> np.ndarray:
        samp, _ = bundle_int8.sample_posterior(s, n, n_samples=n_samples, seed=seed)
        return np.quantile(samp, QUANTILE_LEVELS, axis=0)

    print("[latency] 1/4 PyTorch eager baseline...", flush=True)
    lat_eager = _measure_latency(run_torch_eager, lat_spec, lat_noise, wl, args.warmup)
    k2a_eager = _evaluate_all_k2a(run_torch_eager, held_spec, held_noise, held_ns_q, wl)

    print("[latency] 2/4 Optimised NumPy runtime (folded masks, hoisted context)...", flush=True)
    lat_numpy = _measure_latency(run_numpy_opt, lat_spec, lat_noise, wl, args.warmup)
    k2a_numpy = _evaluate_all_k2a(run_numpy_opt, held_spec, held_noise, held_ns_q, wl)

    print("[latency] 3/4 PyTorch dynamic int8 quantisation...", flush=True)
    lat_pt_int8 = _measure_latency(run_torch_int8, lat_spec, lat_noise, wl, args.warmup)
    k2a_pt_int8 = _evaluate_all_k2a(run_torch_int8, held_spec, held_noise, held_ns_q, wl)

    print("[latency] 4/4 NumPy symmetric int8 weight-quantised bundle...", flush=True)
    lat_np_int8 = _measure_latency(run_numpy_int8, lat_spec, lat_noise, wl, args.warmup)
    k2a_np_int8 = _evaluate_all_k2a(run_numpy_int8, held_spec, held_noise, held_ns_q, wl)

    base_mean = k2a_eager["mean_k2a"]
    base_max = k2a_eager["max_k2a"]
    base_med_s = lat_eager["median_s"]

    def enrich(lat: Dict[str, float], k2: Dict[str, object]) -> Dict[str, object]:
        return {
            "latency": lat,
            "speedup_vs_eager": round(float(base_med_s / max(lat["median_s"], 1e-9)), 2),
            "k2a_clean_heldout": k2,
            "delta_mean_k2a_vs_eager": float(k2["mean_k2a"] - base_mean),  # type: ignore[operator]
            "delta_max_k2a_vs_eager": float(k2["max_k2a"] - base_max),     # type: ignore[operator]
        }

    fp32_weight_bytes = int(sum(v.nbytes for k, v in bundle_fp32.raw_arrays.items() if k.endswith(("_w", "_w1", "_w2", "_w3"))))
    report = {
        "environment": {
            "cpu": platform.processor() or platform.machine(),
            "platform": platform.platform(),
            "python": platform.python_version(),
            "numpy": np.__version__,
            "torch": torch.__version__,
            "torch_num_threads": torch.get_num_threads(),
            "omp_num_threads": os.environ.get("OMP_NUM_THREADS"),
            "quantized_engine": str(torch.backends.quantized.engine),
        },
        "protocol": {
            "n_heldout_latency_spectra": int(len(lat_spec)),
            "n_heldout_k2a_spectra": int(len(held_spec)),
            "warmup_calls": int(args.warmup),
            "posterior_samples_total": int(n_samples),
            "n_flows_in_deployed_model": int(n_flows),
            "bundle_file_bytes": int(os.path.getsize(args.bundle)),
            "fp32_linear_weight_bytes": fp32_weight_bytes,
            "int8_linear_weight_bytes_approx": fp32_weight_bytes // 4,
        },
        "variants": {
            "pytorch_eager_baseline": enrich(lat_eager, k2a_eager),
            "numpy_folded_batched_runtime": enrich(lat_numpy, k2a_numpy),
            "pytorch_dynamic_int8": enrich(lat_pt_int8, k2a_pt_int8),
            "numpy_int8_weight_quantised": enrich(lat_np_int8, k2a_np_int8),
        },
    }
    os.makedirs(os.path.dirname(os.path.abspath(args.out)), exist_ok=True)
    with open(args.out, "w", encoding="utf-8") as f:
        json.dump(report, f, indent=2)
    for name, v in report["variants"].items():
        lat = v["latency"]
        print(f"  {name:30s}: median={lat['median_ms']:7.2f} ms, p90={lat['p90_ms']:7.2f} ms, "
              f"speedup={v['speedup_vs_eager']:5.2f}x, max_K2a={v['k2a_clean_heldout']['max_k2a']:.4f} "
              f"(dMax={v['delta_max_k2a_vs_eager']:+.5f})")
    return 0


if __name__ == "__main__":
    sys.exit(main())
