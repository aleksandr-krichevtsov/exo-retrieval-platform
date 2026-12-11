"""Leakage-free splits (BA US-1.1, decision D2 in docs/ml/README.md).

ABC re-uses each planet configuration (star + planet) for up to 19 atmospheres. A random split by instance would put
the same star and planet — and therefore nearly the same transit-depth level and scale height — into training and
evaluation. Instances are therefore split by configuration: every configuration belongs to exactly one split.

Splits (Level 2 only, after cleaning):
  heldout   configurations drawn until about `heldout_traced` instances with a nested-sampling retrieval are
            included; used once, for the final evaluation (K2, K3a, K1)
  val       about `val_fraction` of the remaining configurations; early stopping, HPO, model choice and the
            OOD threshold
  train     everything else
Level-1 instances that are not in Level 2 form the separate set `level1_only` (never used for training); those whose
configuration also occurs in the training split are marked, so the independent check can exclude them.
"""
from __future__ import annotations

from typing import Dict

import numpy as np

SPLIT_CODES = {"train": 0, "val": 1, "heldout": 2}


def group_split(groups: np.ndarray, has_trace: np.ndarray, seed: int = 20261205, heldout_traced: int = 2200,
                val_fraction: float = 0.1) -> np.ndarray:
    """Returns one split code per instance (SPLIT_CODES). Deterministic for a given seed and input order."""
    groups = np.asarray(groups)
    has_trace = np.asarray(has_trace, dtype=bool)
    if groups.shape != has_trace.shape:
        raise ValueError("groups and has_trace must have the same length")
    rng = np.random.default_rng(seed)
    unique = np.unique(groups)
    order = rng.permutation(unique)
    traced_per_group = {g: 0 for g in unique}
    for g, t in zip(groups, has_trace):
        if t:
            traced_per_group[g] += 1
    split_of_group: Dict[int, int] = {}
    traced = 0
    k = 0
    while traced < heldout_traced and k < len(order):
        g = order[k]
        split_of_group[g] = SPLIT_CODES["heldout"]
        traced += traced_per_group[g]
        k += 1
    rest = order[k:]
    n_val = int(round(val_fraction * len(rest)))
    for g in rest[:n_val]:
        split_of_group[g] = SPLIT_CODES["val"]
    for g in rest[n_val:]:
        split_of_group[g] = SPLIT_CODES["train"]
    return np.array([split_of_group[g] for g in groups], dtype=np.int8)


def check_disjoint(groups: np.ndarray, split: np.ndarray) -> None:
    """Raises if a configuration appears in two splits (the acceptance criterion of US-1.1, by configuration)."""
    seen: Dict[int, int] = {}
    for g, s in zip(groups, split):
        if seen.setdefault(int(g), int(s)) != int(s):
            raise AssertionError(f"configuration {g} is in two splits")
