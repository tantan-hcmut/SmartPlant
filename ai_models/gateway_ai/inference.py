"""Load the fitted Gateway model and score a ten-minute sensor change."""

import json
from collections.abc import Mapping
from dataclasses import dataclass
from hashlib import sha256
from io import BytesIO
from math import isfinite
from pathlib import Path

import joblib
import numpy as np
import sklearn
from sklearn.covariance import MinCovDet

from .features import FEATURES, LAG_MINUTES, MIN_BUCKET_SAMPLES, telemetry_row

MODEL_FILE = "gateway_anomaly.joblib"
SCORE_METHOD = "squared_mahalanobis"
SCHEMA_VERSION = 3


def anomaly_scores(model: MinCovDet, samples: np.ndarray) -> np.ndarray:
    return model.mahalanobis(samples)


@dataclass(frozen=True)
class GatewayAnomalyModel:
    model: MinCovDet
    threshold: float

    @classmethod
    def load(cls, directory: str | Path) -> "GatewayAnomalyModel":
        directory = Path(directory)
        metadata = json.loads((directory / "metadata.json").read_text(encoding="utf-8"))
        if (
            metadata.get("schema_version") != SCHEMA_VERSION
            or metadata.get("features") != list(FEATURES)
            or metadata.get("score_method") != SCORE_METHOD
            or metadata.get("lag_minutes") != LAG_MINUTES
            or metadata.get("minimum_bucket_samples") != MIN_BUCKET_SAMPLES
        ):
            raise ValueError("Unsupported Gateway AI metadata or feature order.")
        threshold = float(metadata["threshold"])
        if not isfinite(threshold) or threshold <= 0:
            raise ValueError("Gateway AI threshold must be finite and positive.")
        version = metadata.get("scikit_learn_version")
        if version != sklearn.__version__:
            raise ValueError(f"Model needs scikit-learn {version}. Installed {sklearn.__version__}.")
        content = (directory / MODEL_FILE).read_bytes()
        if sha256(content).hexdigest() != metadata.get("model_sha256"):
            raise ValueError("Gateway model and metadata come from different exports.")
        model = joblib.load(BytesIO(content))
        if not isinstance(model, MinCovDet) or getattr(model, "n_features_in_", None) != len(FEATURES):
            raise ValueError("Gateway artifact must contain a fitted three-input MinCovDet.")
        return cls(model=model, threshold=threshold)

    def predict(
        self,
        telemetry: Mapping[str, object],
        previous: Mapping[str, object] | None = None,
        *,
        elapsed_seconds: int = LAG_MINUTES * 60,
        watering_or_soaking: bool = False,
        current_samples: int | None = None,
        previous_samples: int | None = None,
    ) -> dict[str, bool | float | str | None]:
        try:
            current_row = telemetry_row(telemetry)
        except ValueError:
            return {"status": "invalid_current_reading", "anomaly_score": None, "is_anomaly": None}
        if watering_or_soaking:
            return {"status": "watering_or_soaking", "anomaly_score": None, "is_anomaly": None}
        if previous is None or elapsed_seconds != LAG_MINUTES * 60:
            return {"status": "need_10_minute_pair", "anomaly_score": None, "is_anomaly": None}
        if (
            current_samples is None or previous_samples is None
            or min(current_samples, previous_samples) < MIN_BUCKET_SAMPLES
        ):
            return {"status": "insufficient_bucket_samples", "anomaly_score": None, "is_anomaly": None}
        try:
            change = current_row - telemetry_row(previous)
        except ValueError:
            return {"status": "invalid_reference_reading", "anomaly_score": None, "is_anomaly": None}
        score = float(anomaly_scores(self.model, change)[0])
        return {"status": "scored", "anomaly_score": score, "is_anomaly": score > self.threshold}
