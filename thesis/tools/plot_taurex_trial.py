"""Plots the TauREx trial of 30 October 2026 from its saved output (figures/data/) -> figures/taurex-trial.png.

    python thesis/tools/plot_taurex_trial.py

Text is at least 10 pt when the image is printed 17 cm wide (rule 7.2). Needs numpy and matplotlib.
"""
import json
import os

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np

FIG = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "figures")
plt.rcParams.update({"font.family": "Liberation Sans", "font.size": 10, "axes.titlesize": 10, "axes.spines.top": False, "axes.spines.right": False})
obs = np.loadtxt(os.path.join(FIG, "data", "taurex-trial-spectrum.txt"))
r = json.load(open(os.path.join(FIG, "data", "taurex-trial-result.json"), encoding="utf-8"))
P, blue = r["posterior"], "#2F5C9E"
rows = [("planet_radius", "Planet radius, Jupiter radii", 1.0, "{:.3f}"), ("T", "Temperature, K", 1200.0, "{:.0f}"),
        ("log_H2O", "log10 of water abundance", -3.5, "{:.2f}"), ("log_clouds_pressure", "log10 of cloud pressure, Pa", 4.0, "{:.2f}")]
fig, ax = plt.subplots(2, 1, figsize=(17 / 2.54, 12.2 / 2.54), height_ratios=[1.5, 1])
ax[0].errorbar(obs[:, 0], obs[:, 1] * 100, obs[:, 2] * 100, fmt="o", ms=2.5, lw=1, color=blue)
ax[0].set(xscale="log", xlabel="Wavelength, µm", ylabel="Transit depth, %", title="Simulated spectrum: 52 bins, errors of 50 parts per million")
ax[0].set_xticks([1.2, 1.5, 2, 3, 4, 5, 7], ["1.2", "1.5", "2", "3", "4", "5", "7"])
ax[0].xaxis.set_minor_formatter(matplotlib.ticker.NullFormatter())
for i, (k, name, true, fmt) in enumerate(reversed(rows)):
    v, lo, hi = P[k]["value"], P[k]["sigma_m"], P[k]["sigma_p"]
    s = (v - true) / (lo if v > true else hi)      # distance from the truth in units of the interval on that side
    ax[1].plot([0, s], [i, i], color=blue, lw=1.2)
    ax[1].plot(s, i, "o", color=blue)
    ax[1].text(1.12, i, f"{fmt.format(v)} (true {fmt.format(true)})", va="center")
ax[1].axvspan(-1, 1, color="#EEF2F8", zorder=0)
ax[1].axvline(0, color="#3A4A63", lw=1, ls="--")
ax[1].set(xlim=(-1.25, 2.0), ylim=(-0.6, 3.6), xlabel="(retrieved median − true value) / σ", title="Retrieved parameters; the shaded band is ±1σ")
ax[1].set_yticks(range(4), [n for _, n, _, _ in reversed(rows)])
ax[1].set_xticks([-1, -0.5, 0, 0.5, 1])
fig.tight_layout()
fig.savefig(os.path.join(FIG, "taurex-trial.png"), dpi=300)
