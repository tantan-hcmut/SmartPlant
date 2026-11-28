"""Measure alert rate on unlabelled logs and sensitivity to injected jumps."""

from collections.abc import Callable

import numpy as np

from .features import SENSORS

FAULT_MAGNITUDES = {"moderate": (1.5, 5.0, 3.0), "large": (3.0, 15.0, 10.0)}


def evaluate(
    score: Callable[[np.ndarray], np.ndarray],
    validation_scores: np.ndarray,
    test: np.ndarray,
    test_levels: np.ndarray,
    threshold: float,
) -> dict:
    flagged = score(test) > threshold
    changes = test[~flagged]
    levels = test_levels[~flagged]
    faults = {}
    for case, magnitudes in FAULT_MAGNITUDES.items():
        faults[case] = {}
        for column, ((_, field, lower, upper), magnitude) in enumerate(zip(SENSORS, magnitudes)):
            faults[case][field] = {}
            for direction, shift in (("rise", magnitude), ("drop", -magnitude)):
                shifted_level = levels[:, column] + shift
                in_range = (shifted_level >= lower) & (shifted_level <= upper)
                injected = changes[in_range].copy()
                injected[:, column] += shift
                count = len(injected)
                detected = int(np.count_nonzero(score(injected) > threshold)) if count else 0
                faults[case][field][direction] = {
                    "shift": shift,
                    "eligible_clean_rows": count,
                    "detected": detected,
                    "detection_rate": detected / count if count else None,
                }
    return {
        "validation_alert_rate": float(np.mean(validation_scores > threshold)),
        "test_alert_rate": float(np.mean(flagged)),
        "test_alerts": int(np.count_nonzero(flagged)),
        "test_has_ground_truth_labels": False,
        "injected_faults_on_unflagged_test_rows": faults,
    }
