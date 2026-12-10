"""Fit a robust covariance model on measured ten-minute sensor changes."""

from hashlib import sha256
from io import BytesIO
from pathlib import Path

import joblib
import numpy as np
import pandas as pd
import sklearn
from sklearn.covariance import MinCovDet

from ..common import chronological_split, split_summary, write_bytes, write_json
from ..datasets.cropwhisper import VALID_STATUS, read_log
from ..datasets.download import provenance
from ..datasets.eucalyptus import read_test_nodes
from .evaluate import evaluate
from .features import FEATURES, FIELDS, LAG_MINUTES, MIN_BUCKET_SAMPLES, SENSORS
from .inference import GatewayAnomalyModel, MODEL_FILE, SCHEMA_VERSION, SCORE_METHOD

VALIDATION_QUANTILE = 0.99
SEED = 42


def _bucket_pairs(levels: pd.DataFrame) -> pd.DataFrame:
    complete = levels.dropna()
    grouped = complete.resample(f"{LAG_MINUTES}min", closed="right", label="right")
    bins = grouped.median().where(grouped.count().ge(MIN_BUCKET_SAMPLES))
    changes = bins.diff().set_axis(FEATURES, axis="columns")
    return bins.join(changes).dropna()


def build_pairs(raw: pd.DataFrame) -> pd.DataFrame:
    levels = pd.DataFrame(index=raw.index)
    for column, field, lower, upper in SENSORS:
        values = pd.to_numeric(raw[column], errors="coerce")
        levels[field] = values.where(values.between(lower, upper))
    levels = levels.where(raw["Sensor_Status"].isin(VALID_STATUS))
    return _bucket_pairs(levels)


def _eucalyptus_pairs(data_dir: Path) -> dict[str, pd.DataFrame]:
    result = {}
    for name, raw in read_test_nodes(data_dir).items():
        for _, field, lower, upper in SENSORS:
            raw[field] = raw[field].where(raw[field].between(lower, upper))
        result[name] = _bucket_pairs(raw)
    return result


def _large_faults_pass(report: dict) -> bool:
    return all(
        sample["eligible_clean_rows"] >= 100 and sample["detection_rate"] >= 0.90
        for sensor in report["injected_faults_on_unflagged_test_rows"]["large"].values()
        for sample in sensor.values()
    )


def train(data_dir: Path, output_dir: Path) -> dict:
    raw = read_log(data_dir)
    pairs = build_pairs(raw)
    splits = chronological_split(pairs, history_minutes=2 * LAG_MINUTES)
    train_x, validation_x, test_x = (
        splits[name][list(FEATURES)].to_numpy(dtype=np.float64)
        for name in ("train", "validation", "test")
    )
    test_levels = splits["test"][list(FIELDS)].to_numpy(dtype=np.float64)

    model = MinCovDet(random_state=SEED, support_fraction=0.75).fit(train_x)
    validation_scores = model.mahalanobis(validation_x)
    threshold = float(np.quantile(validation_scores, VALIDATION_QUANTILE))
    baseline_scale = np.maximum(np.quantile(np.abs(validation_x), 0.95, axis=0), 1e-6)

    def baseline_score(values: np.ndarray) -> np.ndarray:
        return np.max(np.abs(values) / baseline_scale, axis=1)

    baseline_validation = baseline_score(validation_x)
    baseline_threshold = float(np.quantile(baseline_validation, VALIDATION_QUANTILE))
    source_result = evaluate(model.mahalanobis, validation_scores, test_x, test_levels, threshold)
    external = _eucalyptus_pairs(data_dir)
    pooled = pd.concat(external.values())
    external_result = evaluate(
        model.mahalanobis,
        validation_scores,
        pooled[list(FEATURES)].to_numpy(dtype=np.float64),
        pooled[list(FIELDS)].to_numpy(dtype=np.float64),
        threshold,
    )
    detector = GatewayAnomalyModel(model=model, threshold=threshold)
    timeouts = raw.loc[raw["Sensor_Status"].eq("DHT22_TIMEOUT")]
    detected_timeouts = sum(
        detector.predict({field: row[column] for column, field, _, _ in SENSORS})["status"] == "invalid_current_reading"
        for _, row in timeouts.iterrows()
    )
    checks = {
        "source_natural_alert_rate_at_most_3pct": source_result["test_alert_rate"] <= 0.03,
        "external_natural_alert_rate_at_most_10pct": external_result["test_alert_rate"] <= 0.10,
        "source_large_fault_recall_at_least_90pct": _large_faults_pass(source_result),
        "external_large_fault_recall_at_least_90pct": _large_faults_pass(external_result),
        "at_least_two_external_nodes_with_pairs": sum(not part.empty for part in external.values()) >= 2,
        "all_logged_dht_timeouts_caught": len(timeouts) > 0 and detected_timeouts == len(timeouts),
    }
    metrics = {
        "source_rows": len(raw),
        "source_status_counts": raw["Sensor_Status"].value_counts().to_dict(),
        "valid_pairs": len(pairs),
        "split": split_summary(splits),
        "threshold": threshold,
        "train_feature_ranges": {
            field: {"min": float(splits["train"][field].min()), "max": float(splits["train"][field].max())}
            for field in FEATURES
        },
        **source_result,
        "independent_eucalyptus_test": {
            "nodes": {
                name: {
                    "pairs": len(part),
                    "status": "insufficient_bucket_samples" if part.empty else "scored",
                    "alerts": (
                        int(np.count_nonzero(model.mahalanobis(part[list(FEATURES)].to_numpy()) > threshold))
                        if not part.empty else 0
                    ),
                }
                for name, part in external.items()
            },
            "pairs": len(pooled),
            **external_result,
        },
        "observed_dht_timeouts": {"rows": len(timeouts), "flagged_by_input_validation": detected_timeouts},
        "bench_quality": {"passed": all(checks.values()), "checks": checks},
        "quantile_change_baseline": {
            "scale": dict(zip(FEATURES, baseline_scale.tolist())),
            "threshold": baseline_threshold,
            **evaluate(baseline_score, baseline_validation, test_x, test_levels, baseline_threshold),
        },
    }

    buffer = BytesIO()
    joblib.dump(model, buffer, compress=3)
    content = buffer.getvalue()
    metadata = {
        "schema_version": SCHEMA_VERSION,
        "model_version": "gateway_anomaly_v1",
        "model_type": "MinCovDet",
        "model_sha256": sha256(content).hexdigest(),
        "dataset": provenance("gateway_ai"),
        "features": list(FEATURES),
        "telemetry_fields": list(FIELDS),
        "lag_minutes": LAG_MINUTES,
        "minimum_bucket_samples": MIN_BUCKET_SAMPLES,
        "aggregation": "right_closed_10_minute_median",
        "dataset_columns": [column for column, _, _, _ in SENSORS],
        "score_method": SCORE_METHOD,
        "threshold": threshold,
        "validation_quantile": VALIDATION_QUANTILE,
        "threshold_operator": ">",
        "seed": SEED,
        "scikit_learn_version": sklearn.__version__,
    }
    write_bytes(output_dir / MODEL_FILE, content)
    write_json(output_dir / "metrics.json", metrics)
    write_json(output_dir / "metadata.json", metadata)
    return metrics
