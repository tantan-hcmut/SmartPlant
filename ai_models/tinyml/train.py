"""Fit a robust three-feature drying forecast on CPU and export a TFLM header."""

from hashlib import sha256
from pathlib import Path

import numpy as np
import pandas as pd
import tensorflow as tf
from sklearn.linear_model import HuberRegressor

from ..common import write_bytes, write_json
from ..datasets.download import provenance
from .dataset import (
    COMPARTMENTS,
    DRY_THRESHOLD_PCT,
    FEATURES,
    FEATURE_WEIGHTS,
    HORIZON_MINUTES,
    LOOKBACK_MINUTES,
    NEAR_DRY_MAX_PCT,
    QUIET_HISTORY_MINUTES,
    SOAK_MINUTES,
    STEP_MINUTES,
    TARGET,
    build_splits,
)
from .evaluate import choose_warning_margin, forecast_errors, release_checks, warning_metrics
from .export_tflite import (
    CALIBRATION_TAIL,
    HEADER_FILE,
    MODEL_FILE,
    calibration_bounds,
    convert_int8,
    make_header,
    open_interpreter,
    predict_int8,
    quantization,
)

PRIOR = np.array([0.25, 0.75, 0.75, 0.0])
PRIOR_PENALTY = 0.5


def _features(windows: pd.DataFrame) -> np.ndarray:
    return windows[list(FEATURES)].to_numpy(dtype=np.float32)


def _fit(windows: pd.DataFrame) -> np.ndarray:
    x = np.column_stack([_features(windows), np.ones(len(windows))])
    weights = np.where(windows["current_soil_pct"].between(25, 55), 2.5, 1.0)
    weights /= windows["compartment"].map(windows["compartment"].value_counts()).to_numpy()
    weights /= weights.mean()
    # Fit the residual around the slope-based prior.
    model = HuberRegressor(alpha=PRIOR_PENALTY * len(x), max_iter=300, fit_intercept=False)
    model.fit(x, windows[TARGET].to_numpy() - x @ PRIOR, sample_weight=weights)
    return PRIOR + model.coef_


def _export(coefficients: np.ndarray, training: np.ndarray) -> bytes:
    edge = tf.keras.Sequential([tf.keras.Input(shape=(len(FEATURES),)), tf.keras.layers.Dense(1)])
    weights = coefficients[:-1].astype(np.float32).reshape(-1, 1)
    bias = coefficients[-1:].astype(np.float32)
    edge.set_weights([weights, bias])
    return convert_int8(edge, training)


def _support(interpreter: tf.lite.Interpreter, training: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    q = quantization(interpreter.get_input_details()[0])
    lower, upper = calibration_bounds(training)
    return np.maximum(lower, q["real_min"]), np.minimum(upper, q["real_max"])


def _in_support(samples: np.ndarray, bounds: tuple[np.ndarray, np.ndarray]) -> np.ndarray:
    lower, upper = bounds
    return ((samples >= lower) & (samples <= upper)).all(axis=1)


def _validate_by_compartment(dev: pd.DataFrame) -> tuple[np.ndarray, np.ndarray]:
    delta = np.empty(len(dev), dtype=float)
    supported = np.zeros(len(dev), dtype=bool)
    for room in dev["compartment"].unique():
        mask = dev["compartment"].eq(room).to_numpy()
        fit = dev.loc[~mask]
        training = _features(fit)
        heldout = _features(dev.loc[mask])
        interpreter = open_interpreter(_export(_fit(fit), training))
        delta[mask] = predict_int8(interpreter, heldout)
        supported[mask] = _in_support(heldout, _support(interpreter, training))
    return delta, supported


def train(data_dir: Path, output_dir: Path) -> dict:
    splits, coverage = build_splits(data_dir)
    dev = pd.concat([splits["train"], splits["validation"]])
    test = splits["test"]
    training, test_x = _features(dev), _features(test)
    validated_delta, validation_supported = _validate_by_compartment(dev)
    chosen_warning = choose_warning_margin(dev, validated_delta, validation_supported)
    margin = chosen_warning["margin_fraction_of_predicted_drop"]
    coefficients = _fit(dev)
    content = _export(coefficients, training)
    interpreter = open_interpreter(content)
    input_q = quantization(interpreter.get_input_details()[0])
    lower, upper = _support(interpreter, training)

    test_delta = predict_int8(interpreter, test_x)
    test_warning = warning_metrics(test, test_delta, margin, _in_support(test_x, (lower, upper)))
    quantized = forecast_errors(test, test_delta)
    persistence = forecast_errors(test, np.zeros(len(test)))
    trend = test["endpoint_trend_120min_pp"].to_numpy()
    checks = release_checks(quantized, persistence, chosen_warning, test_warning)
    metrics = {
        "compartments": COMPARTMENTS,
        "windows": {name: len(part) for name, part in splits.items()},
        "probe_coverage": coverage,
        "fit_compartments": list(dev["compartment"].unique()),
        "validation_leave_one_compartment_out": {
            **forecast_errors(dev, validated_delta),
            "warning": chosen_warning,
        },
        "test": {
            "tflite_int8": quantized,
            "float32": forecast_errors(test, test_x @ coefficients[:-1] + coefficients[-1]),
            "persistence": persistence,
            "linear_trend_120min": forecast_errors(test, trend),
            "least_squares_trend_120min": forecast_errors(test, test["least_squares_trend_120min_pp"].to_numpy()),
            "warning": test_warning,
            "linear_trend_warning": warning_metrics(test, trend, margin, np.ones(len(test), dtype=bool)),
        },
        "bench_quality": checks,
        "model_size_bytes": len(content),
    }
    example = training[:1]
    metadata = {
        "schema_version": 2,
        "model_version": "soil_forecast_v1",
        "model_type": "HuberRegressor",
        "model_sha256": sha256(content).hexdigest(),
        "dataset": provenance("tinyml"),
        "features": list(FEATURES),
        "step_minutes": STEP_MINUTES,
        "lookback_minutes": LOOKBACK_MINUTES,
        "feature_weights_oldest_first": {feature: weights.tolist() for feature, weights in zip(FEATURES, FEATURE_WEIGHTS)},
        "trend_method": "least_squares_projection_to_60_minutes",
        "quiet_history_minutes": QUIET_HISTORY_MINUTES,
        "soak_minutes": SOAK_MINUTES,
        "horizon_minutes": HORIZON_MINUTES,
        "target": TARGET,
        "forecast_field": "soil_forecast_pct",
        "weight_quantization": "per_tensor",
        "calibration_tail_probability": CALIBRATION_TAIL,
        "fit_prior": PRIOR.tolist(),
        "fit_prior_penalty_per_sample": PRIOR_PENALTY,
        "supported_feature_ranges_pp": {
            field: {"min": float(lo), "max": float(hi)}
            for field, lo, hi in zip(FEATURES, lower, upper)
        },
        "input_quantization": input_q,
        "output_quantization": quantization(interpreter.get_output_details()[0]),
        "warning": {
            "dry_threshold_pct": DRY_THRESHOLD_PCT,
            "near_dry_max_pct": NEAR_DRY_MAX_PCT,
            "margin_fraction_of_predicted_drop": margin,
            "bench_quality_passed": checks["passed"],
        },
        "tensorflow_version": tf.__version__,
        "reference_vector": {
            "features": example[0].tolist(),
            "int8_prediction_pp": float(predict_int8(interpreter, example)[0]),
        },
    }
    write_bytes(output_dir / MODEL_FILE, content)
    write_bytes(output_dir / HEADER_FILE, make_header(content))
    write_json(output_dir / "metrics.json", metrics)
    write_json(output_dir / "metadata.json", metadata)
    return metrics
