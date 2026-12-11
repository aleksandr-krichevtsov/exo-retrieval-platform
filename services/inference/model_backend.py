"""Model layer of the inference service: the ModelBackend interface, the STUB backend and the backend registry.

Standard library only, so that `python3 messages.py --examples` (the contract test of the Node services) runs without
the service's third-party packages.

A backend turns one transit spectrum into estimates of the requested atmospheric parameters with credible intervals
and an out-of-distribution (OOD) score. The rest of the service (HTTP API, RabbitMQ worker) only talks to this
interface, so the trained neural surrogate replaces the stub by adding one class here (or in its own module that
calls register_backend) and setting MODEL_BACKEND / MODEL_PATH — nothing else changes.

The STUB is not a retrieval: its numbers are deterministic placeholders derived from the spectrum, and every answer
carries softwareVersion "stub-0.1.0" and is_stub = True.
"""
from __future__ import annotations

import hashlib
import json
import math
import statistics
from abc import ABC, abstractmethod
from dataclasses import dataclass, field
from typing import Callable, Dict, List, Optional, Sequence, Tuple


@dataclass(frozen=True)
class SpectrumPoint:
    """One bin of a transit spectrum: wavelength in micrometres, transit depth and its 1-sigma uncertainty."""
    wavelength_um: float
    depth: float
    depth_err: float


@dataclass(frozen=True)
class ParameterEstimate:
    """Posterior summary of one parameter: median and the 68 % and 95 % credible intervals as (lower, upper)."""
    code: str
    median: float
    ci68: Tuple[float, float]
    ci95: Tuple[float, float]


@dataclass(frozen=True)
class Prediction:
    """What a backend returns for one spectrum. ood_score above ood_threshold means the input looks unlike the
    training data and the estimates must not be trusted (BA K3)."""
    parameters: List[ParameterEstimate]
    ood_score: float
    ood_threshold: float


@dataclass(frozen=True)
class ModelInfo:
    name: str
    software_version: str
    stub: bool
    parameters: List[str] = field(default_factory=list)


class ModelOutputError(Exception):
    """The backend produced an answer that breaks the output rules (missing parameter, NaN, unordered interval).
    Treated as a model error: the worker retries the message and then fails the job."""


class ModelBackend(ABC):
    """Interface of every model. Implementations must be safe to call from one thread at a time
    (InferenceService serialises the calls: the model runs on one CPU core, BA K1)."""

    name: str = "abstract"
    software_version: str = "0"
    stub: bool = False

    def __init__(self) -> None:
        self._loaded = False

    @property
    def loaded(self) -> bool:
        return self._loaded

    def load(self) -> None:
        """Loads weights and other artefacts. Called once at start-up; readiness stays false until it returns."""
        self._loaded = True

    @abstractmethod
    def supported_parameters(self) -> List[str]:
        """Codes of the parameters the model can estimate (catalog.parameter.code)."""

    @abstractmethod
    def predict(self, spectrum: Sequence[SpectrumPoint], parameters: Sequence[str]) -> Prediction:
        """Estimates the requested parameters for one spectrum."""

    def info(self) -> ModelInfo:
        return ModelInfo(self.name, self.software_version, self.stub, self.supported_parameters())


class StubBackend(ModelBackend):
    """Placeholder model for the 8-bin test data of the automated tests (the trained model is surrogate_backend.py).

    Same input and output shape as the real model, deterministic for a given spectrum (repeated deliveries give the
    same answer). The OOD score compares the median uncertainty with a typical noise level, so noisy spectra are
    flagged, as the real model will do with its own score."""

    name = "stub"
    software_version = "stub-0.1.0"
    stub = True
    OOD_THRESHOLD = 3.0
    REFERENCE_NOISE = 5e-5  # typical 1-sigma depth uncertainty of the training spectra (placeholder)
    PLACEHOLDER: Dict[str, Tuple[float, float]] = {  # centre and half-width of the 68 % interval
        "temperature": (1200.0, 90.0), "log_h2o": (-3.6, 0.4), "log_co2": (-6.1, 0.8),
        "log_ch4": (-7.9, 1.2), "log_co": (-5.2, 1.4), "log_nh3": (-8.8, 1.3),
    }
    UNKNOWN = (0.0, 1.0)  # placeholder for a code the stub does not know
    WIDEN_OOD = 2.5  # intervals of a flagged spectrum are wider

    def supported_parameters(self) -> List[str]:
        return list(self.PLACEHOLDER)

    def predict(self, spectrum: Sequence[SpectrumPoint], parameters: Sequence[str]) -> Prediction:
        if not spectrum:
            raise ValueError("spectrum is empty")
        # Same seed as the first stub (stage 2), so answers recorded in the API examples stay reproducible.
        canonical = json.dumps([{"wavelength_um": p.wavelength_um, "depth": p.depth, "depth_err": p.depth_err} for p in spectrum],
                               sort_keys=True)
        seed = int(hashlib.sha256(canonical.encode()).hexdigest()[:8], 16)
        ood_score = round(statistics.median(p.depth_err for p in spectrum) / self.REFERENCE_NOISE, 2)
        widen = 1.0 if ood_score <= self.OOD_THRESHOLD else self.WIDEN_OOD
        estimates = []
        for i, code in enumerate(parameters):
            centre, half = self.PLACEHOLDER.get(code, self.UNKNOWN)
            shift = ((seed >> (i * 3)) % 100 - 50) / 100 * half
            m, h = centre + shift, half * widen
            estimates.append(ParameterEstimate(code, round(m, 3), (round(m - h, 3), round(m + h, 3)),
                                               (round(m - 2 * h, 3), round(m + 2 * h, 3))))
        return Prediction(estimates, ood_score, self.OOD_THRESHOLD)


BackendFactory = Callable[..., ModelBackend]
_REGISTRY: Dict[str, BackendFactory] = {}


def register_backend(name: str) -> Callable[[BackendFactory], BackendFactory]:
    """Class decorator: makes a backend selectable with MODEL_BACKEND=<name>."""
    def add(factory: BackendFactory) -> BackendFactory:
        _REGISTRY[name] = factory
        return factory
    return add


register_backend(StubBackend.name)(StubBackend)
__import__("surrogate_backend")  # registers "surrogate" (standard library only at import time)


def available_backends() -> List[str]:
    return sorted(_REGISTRY)


def create_backend(name: str = StubBackend.name, model_path: Optional[str] = None) -> ModelBackend:
    """Creates the backend chosen by MODEL_BACKEND. MODEL_PATH (weights) is passed to backends that take it."""
    if name not in _REGISTRY:
        raise ValueError(f"unknown model backend {name!r}; available: {', '.join(available_backends())}")
    factory = _REGISTRY[name]
    if not model_path:
        return factory()
    try:
        return factory(model_path=model_path)
    except TypeError as e:
        raise ValueError(f"model backend {name!r} does not take MODEL_PATH") from e


def _finite(x: float) -> bool:
    return isinstance(x, (int, float)) and not isinstance(x, bool) and math.isfinite(x)


def check_prediction(prediction: Prediction, requested: Sequence[str]) -> None:
    """Output rules every backend must keep (the InferenceCompleted contract and common sense):
    one estimate per requested code in the same order, finite numbers, lower <= median <= upper,
    the 95 % interval contains the 68 % interval, a finite non-negative OOD score."""
    codes = [p.code for p in prediction.parameters]
    if codes != list(requested):
        raise ModelOutputError(f"the model answered for {codes}, not for {list(requested)}")
    if not (_finite(prediction.ood_score) and prediction.ood_score >= 0 and _finite(prediction.ood_threshold)):
        raise ModelOutputError("the OOD score or threshold is not a finite non-negative number")
    for p in prediction.parameters:
        values = (p.median, *p.ci68, *p.ci95)
        if not all(_finite(v) for v in values):
            raise ModelOutputError(f"{p.code}: a value is not a finite number")
        if not (p.ci95[0] <= p.ci68[0] <= p.median <= p.ci68[1] <= p.ci95[1]):
            raise ModelOutputError(f"{p.code}: the intervals are not ordered around the median")


def run_backend(backend: ModelBackend, body: dict) -> dict:
    """Runs one request {parameters, spectrum} through a backend and returns the answer in the contract shape
    (parameters, oodScore, oodThreshold, softwareVersion). Raises ValueError for a bad request and
    ModelOutputError for a bad answer."""
    # Numbers are passed as received (no float() cast): the stub's seed depends on their JSON form.
    spectrum = [SpectrumPoint(p["wavelength_um"], p["depth"], p["depth_err"]) for p in body["spectrum"]]
    parameters = list(body["parameters"])
    prediction = backend.predict(spectrum, parameters)
    check_prediction(prediction, parameters)
    return {
        "parameters": [{"code": p.code, "median": p.median, "ci68": list(p.ci68), "ci95": list(p.ci95)} for p in prediction.parameters],
        "oodScore": prediction.ood_score,
        "oodThreshold": prediction.ood_threshold,
        "softwareVersion": backend.software_version,
    }
