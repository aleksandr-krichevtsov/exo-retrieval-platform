"""Interactive FastAPI web demo for the trained ABC neural surrogate (ML rubric maximum requirement).

Serves a self-contained single-page interactive interface + JSON endpoints on http://127.0.0.1:8501:
  GET  /                  Interactive HTML UI (upload 52-bin CSV or load built-in sample, run live retrieval,
                          inspect posterior intervals, OOD reliability flag, and full evaluation metrics/figures)
  GET  /api/evaluation    Full measured evaluation metrics from `docs/ml/evidence/` (H1-H4, M0-M4, OOD, latency, SHAP)
  GET  /api/sample        Sample 52-bin held-out transit spectrum CSV text from `docs/ml/examples/`
  POST /api/predict-csv   Runs 2,000-sample inference + OOD reliability check on uploaded/pasted CSV text
  GET  /figures/{name}    Serves diagnostic plots from `docs/ml/figures/`

Launch:
  python ml/scripts/demo_app.py --port 8501
"""
from __future__ import annotations

import argparse
import csv
import glob
import io
import json
import os
import sys
import time
from typing import Dict, Optional

import numpy as np
import uvicorn
from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse, HTMLResponse
from pydantic import BaseModel, Field

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
sys.path.insert(0, os.path.join(ROOT, "ml"))
from exo_ml import PARAMETERS  # noqa: E402
from exo_ml.export import SurrogateBundle  # noqa: E402

DEFAULT_BUNDLE = os.path.join(ROOT, "services", "inference", "models", "surrogate-abc-v1.npz")
DEFAULT_DOCS = os.path.join(ROOT, "docs", "ml")


class CsvPredictRequest(BaseModel):
    csv_text: str = Field(min_length=10, max_length=250_000)
    n_samples: int = Field(default=2000, ge=100, le=10000)


HTML_PAGE = """<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Exo Retrieval — Neural Surrogate Demo & Evaluation</title>
  <style>
    :root { --bg:#0f172a; --panel:#1e293b; --border:#334155; --text:#f8fafc; --muted:#94a3b8; --ok:#22c55e; --warn:#ef4444; --accent:#38bdf8; }
    * { box-sizing: border-box; }
    body { margin:0; font-family: system-ui, -apple-system, sans-serif; background:var(--bg); color:var(--text); line-height:1.5; }
    header { padding:1.25rem 2rem; border-bottom:1px solid var(--border); display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:1rem; }
    h1 { margin:0; font-size:1.25rem; }
    main { max-width:1280px; margin:0 auto; padding:1.5rem 2rem; display:grid; gap:1.5rem; }
    .grid2 { display:grid; grid-template-columns: 1fr 1.25fr; gap:1.5rem; }
    @media (max-width: 900px) { .grid2 { grid-template-columns: 1fr; } }
    .card { background:var(--panel); border:1px solid var(--border); border-radius:10px; padding:1.25rem; }
    h2 { margin-top:0; font-size:1.05rem; color:var(--accent); }
    textarea { width:100%; height:200px; background:#0b1120; color:var(--text); border:1px solid var(--border); border-radius:6px; padding:0.6rem; font-family:monospace; font-size:0.82rem; }
    button, input[type=file] { margin-top:0.6rem; }
    button { background:var(--accent); color:#0f172a; font-weight:600; border:none; border-radius:6px; padding:0.55rem 1rem; cursor:pointer; margin-right:0.5rem; }
    button.sec { background:#334155; color:var(--text); }
    table { width:100%; border-collapse:collapse; font-size:0.88rem; margin-top:0.6rem; }
    th, td { text-align:left; padding:0.45rem 0.6rem; border-bottom:1px solid var(--border); }
    th { color:var(--muted); font-weight:600; }
    .badge { display:inline-block; padding:0.2rem 0.6rem; border-radius:999px; font-size:0.8rem; font-weight:600; }
    .ok { background:rgba(34,197,94,0.18); color:var(--ok); }
    .warn { background:rgba(239,68,68,0.18); color:var(--warn); }
    .figs { display:grid; grid-template-columns: repeat(auto-fit, minmax(360px, 1fr)); gap:1rem; }
    .figs img { width:100%; border-radius:8px; border:1px solid var(--border); background:#fff; }
    .muted { color:var(--muted); font-size:0.85rem; }
  </style>
</head>
<body>
<header>
  <div>
    <h1>Exoplanet Atmospheric Retrieval — Neural Surrogate Interactive Demo</h1>
    <div class="muted" id="ver">Loading model metadata...</div>
  </div>
</header>
<main>
  <div class="grid2">
    <section class="card">
      <h2>1. Input Transit Spectrum (52 Ariel Bins, 0.55–7.28 µm)</h2>
      <div class="muted">Paste or upload CSV with columns <code>wavelength_um,depth,depth_err</code>:</div>
      <input type="file" id="fileInput" accept=".csv" />
      <textarea id="csvBox" spellcheck="false"></textarea>
      <div>
        <button onclick="runPredict()">Run Retrieval (2,000 samples)</button>
        <button class="sec" onclick="loadSample(1.0)">Load Held-Out Sample</button>
        <button class="sec" onclick="loadSample(3.5)">Simulate OOD (Noise ×3.5)</button>
      </div>
    </section>
    <section class="card">
      <h2>2. Posterior Summary & Reliability Flag</h2>
      <div id="predMeta" class="muted">Click "Run Retrieval" to compute atmospheric posteriors.</div>
      <div id="predOut"></div>
    </section>
  </div>
  <section class="card">
    <h2>3. Pre-Registered Protocol Evaluation Metrics (Held-Out Split, 2,202 Spectra with Nested Sampling)</h2>
    <div id="evalSummary" class="muted">Loading evaluation report...</div>
    <div id="evalTable"></div>
  </section>
  <section class="card">
    <h2>4. Diagnostic Visualisations (HPO, Calibration, Posteriors, OOD, SHAP, Latency)</h2>
    <div class="figs" id="figGrid"></div>
  </section>
</main>
<script>
let baseSample = "";
async function init() {
  const s = await fetch("/api/sample").then(r => r.json());
  baseSample = s.csv_text;
  document.getElementById("csvBox").value = baseSample;
  document.getElementById("fileInput").addEventListener("change", async (ev) => {
    const f = ev.target.files[0];
    if (f) document.getElementById("csvBox").value = await f.text();
  });
  const evData = await fetch("/api/evaluation").then(r => r.json());
  document.getElementById("ver").textContent =
    `Model: ${evData.software_version} (${evData.deployed_model_id}) | Bundle OOD threshold: ${evData.ood_threshold}`;
  renderEval(evData);
  await runPredict();
}
function loadSample(noiseScale) {
  if (!baseSample) return;
  if (noiseScale === 1.0) { document.getElementById("csvBox").value = baseSample; return; }
  const lines = baseSample.trim().split(/\\r?\\n/);
  const out = [lines[0]];
  for (let i = 1; i < lines.length; i++) {
    const [w, d, e] = lines[i].split(",").map(Number);
    const pert = d + (Math.sin(i * 12.9898) * 2.2) * (e * noiseScale);
    out.push(`${w.toFixed(6)},${Math.max(1e-6, pert).toFixed(8)},${(e * noiseScale).toFixed(8)}`);
  }
  document.getElementById("csvBox").value = out.join("\\n");
}
async function runPredict() {
  const csv_text = document.getElementById("csvBox").value;
  const r = await fetch("/api/predict-csv", {
    method: "POST", headers: {"content-type": "application/json"},
    body: JSON.stringify({ csv_text, n_samples: 2000 })
  });
  const d = await r.json();
  if (!r.ok) {
    document.getElementById("predMeta").innerHTML = `<span class="badge warn">Error: ${d.detail}</span>`;
    return;
  }
  const badge = d.in_distribution
    ? `<span class="badge ok">Within training domain (score ${d.ood_score} ≤ ${d.ood_threshold})</span>`
    : `<span class="badge warn">OUT OF DISTRIBUTION (score ${d.ood_score} > ${d.ood_threshold}) — ${d.ood_reason}</span>`;
  document.getElementById("predMeta").innerHTML = `${badge} &nbsp; Latency: <b>${d.latency_ms} ms</b>`;
  const rows = d.parameters.map(p =>
    `<tr><td><code>${p.code}</code></td><td><b>${p.median.toFixed(3)}</b></td>` +
    `<td>[${p.ci68[0].toFixed(3)}, ${p.ci68[1].toFixed(3)}]</td>` +
    `<td>[${p.ci95[0].toFixed(3)}, ${p.ci95[1].toFixed(3)}]</td></tr>`
  ).join("");
  document.getElementById("predOut").innerHTML =
    `<table><thead><tr><th>Parameter</th><th>Median</th><th>68 % CI</th><th>95 % CI</th></tr></thead><tbody>${rows}</tbody></table>`;
}
function renderEval(ev) {
  if (!ev.heldout) { document.getElementById("evalSummary").textContent = "No heldout_evaluation.json found."; return; }
  const h = ev.heldout;
  const depKey = h.deployed_model_id === "M4" ? "M4_flow_ensemble" : "M3_conditional_maf_5seeds";
  const cleanP = h.heldout_clean_2202[depKey].parameters;
  const noisyP = h.heldout_noisy_seed3_2202[depKey].parameters;
  const nsP = h.heldout_clean_2202.NS_baseline_US_4_4.parameters;
  const ood = h.ood_reliability_K3a;
  const lat = ev.latency ? ev.latency.variants.numpy_folded_batched_runtime.latency : null;
  document.getElementById("evalSummary").innerHTML =
    `OOD detection (B1+B2): <b>${(ood.B1_plus_B2_combined_4404.rate*100).toFixed(1)} %</b> | ` +
    `ID unchanged false-flag rate: <b>${(ood.heldout_unchanged_9187.rate*100).toFixed(2)} %</b>` +
    (lat ? ` | Single-core median latency: <b>${lat.median_ms} ms</b> (P90: ${lat.p90_ms} ms)` : "");
  const rows = Object.keys(cleanP).map(code =>
    `<tr><td><code>${code}</code></td>` +
    `<td>${cleanP[code].k2a.toFixed(3)}</td>` +
    `<td>${(cleanP[code].cov68*100).toFixed(1)} % (NS: ${(nsP[code].cov68*100).toFixed(1)} %)</td>` +
    `<td>${(noisyP[code].cov68*100).toFixed(1)} %</td>` +
    `<td>${(noisyP[code].cov95*100).toFixed(1)} %</td>` +
    `<td>${noisyP[code].mae.toFixed(3)}</td><td>${noisyP[code].rmse.toFixed(3)}</td></tr>`
  ).join("");
  document.getElementById("evalTable").innerHTML =
    `<table><thead><tr><th>Parameter</th><th>K2(a) clean</th><th>68 % cov (clean vs NS)</th>` +
    `<th>68 % cov (noisy, H2)</th><th>95 % cov (noisy, H2)</th><th>MAE</th><th>RMSE</th></tr></thead><tbody>${rows}</tbody></table>`;
  document.getElementById("figGrid").innerHTML = (ev.figures || []).map(f =>
    `<a href="/figures/${f}" target="_blank"><img src="/figures/${f}" alt="${f}" /></a>`
  ).join("");
}
init();
</script>
</body>
</html>
"""


def parse_csv_text(text: str):
    rows = list(csv.DictReader(line for line in io.StringIO(text.lstrip("\ufeff")) if line.strip()))
    if not rows:
        raise ValueError("CSV contains no rows")
    req = {"wavelength_um", "depth", "depth_err"}
    hdr = {k.strip() for k in (rows[0].keys() or []) if k}
    if not req.issubset(hdr):
        raise ValueError("CSV header must include wavelength_um,depth,depth_err")
    norm_rows = [{k.strip(): v for k, v in r.items() if k} for r in rows]
    wl = np.array([float(r["wavelength_um"]) for r in norm_rows], dtype=np.float64)
    dp = np.array([float(r["depth"]) for r in norm_rows], dtype=np.float64)
    er = np.array([float(r["depth_err"]) for r in norm_rows], dtype=np.float64)
    return wl, dp, er


def create_demo_app(bundle_path: str = DEFAULT_BUNDLE, docs_dir: str = DEFAULT_DOCS) -> FastAPI:
    bundle = SurrogateBundle.load(bundle_path)
    app = FastAPI(title="Exo Retrieval — Neural Surrogate Interactive Demo", version="0.1.0")

    @app.get("/", response_class=HTMLResponse)
    def index():
        return HTMLResponse(HTML_PAGE)

    @app.get("/api/sample")
    def sample():
        csvs = sorted(glob.glob(os.path.join(docs_dir, "examples", "*.csv")))
        if csvs:
            with open(csvs[0], encoding="utf-8") as f:
                return {"filename": os.path.basename(csvs[0]), "csv_text": f.read()}
        asc = np.argsort(bundle.wavelength_grid)
        lines = ["wavelength_um,depth,depth_err"] + [
            f"{bundle.wavelength_grid[i]:.6f},0.01250000,0.00005000" for i in asc
        ]
        return {"filename": "synthetic_52bin.csv", "csv_text": "\n".join(lines) + "\n"}

    @app.get("/api/evaluation")
    def evaluation() -> Dict[str, object]:
        ev_dir = os.path.join(docs_dir, "evidence")
        held_p = os.path.join(ev_dir, "heldout_evaluation.json")
        lat_p = os.path.join(ev_dir, "latency_optimization.json")
        fig_dir = os.path.join(docs_dir, "figures")
        figs = sorted(os.path.basename(p) for p in glob.glob(os.path.join(fig_dir, "*.png"))) if os.path.isdir(fig_dir) else []
        held_obj = None
        if os.path.isfile(held_p):
            with open(held_p, encoding="utf-8") as f:
                held_obj = json.load(f)
        lat_obj = None
        if os.path.isfile(lat_p):
            with open(lat_p, encoding="utf-8") as f:
                lat_obj = json.load(f)
        return {
            "software_version": bundle.software_version,
            "deployed_model_id": bundle.model_id,
            "ood_threshold": round(float(bundle.ood.mahalanobis_threshold), 4),
            "heldout": held_obj,
            "latency": lat_obj,
            "figures": figs,
        }

    @app.post("/api/predict-csv")
    def predict_csv(req: CsvPredictRequest) -> Dict[str, object]:
        try:
            wl, dp, er = parse_csv_text(req.csv_text)
            t0 = time.perf_counter()
            out = bundle.predict_summary(dp, er, wavelength=wl, requested_parameters=PARAMETERS, n_samples=req.n_samples)
            ms = round((time.perf_counter() - t0) * 1000.0, 2)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        return {
            "software_version": out["software_version"],
            "latency_ms": ms,
            "in_distribution": not bool(out["ood"]["flagged"]),
            "ood_score": round(float(out["ood"]["ood_score"]), 4),
            "ood_threshold": round(float(out["ood"]["ood_threshold"]), 4),
            "ood_reason": out["ood"]["reason"],
            "parameters": [
                {
                    "code": p["code"],
                    "median": float(p["median"]),
                    "ci68": [float(p["ci68"][0]), float(p["ci68"][1])],
                    "ci95": [float(p["ci95"][0]), float(p["ci95"][1])],
                }
                for p in out["parameters"]
            ],
        }

    @app.get("/figures/{name}")
    def figure(name: str):
        safe = os.path.basename(name)
        path = os.path.join(docs_dir, "figures", safe)
        if not os.path.isfile(path):
            raise HTTPException(status_code=404, detail="figure not found")
        return FileResponse(path, media_type="image/png")

    return app


def main(argv: Optional[list] = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--bundle", default=DEFAULT_BUNDLE)
    ap.add_argument("--docs-dir", default=DEFAULT_DOCS)
    ap.add_argument("--host", default="127.0.0.1")
    ap.add_argument("--port", type=int, default=8501)
    args = ap.parse_args(argv)
    app = create_demo_app(args.bundle, args.docs_dir)
    uvicorn.run(app, host=args.host, port=args.port)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
