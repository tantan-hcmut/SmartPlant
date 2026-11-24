"""Score forecast error and deduplicated dry crossings in quiet intervals."""

import numpy as np
import pandas as pd

from .dataset import DRY_THRESHOLD_PCT, NEAR_DRY_MAX_PCT


def _near_dry(windows: pd.DataFrame) -> np.ndarray:
    soil = windows["current_soil_pct"].to_numpy()
    return (soil > DRY_THRESHOLD_PCT) & (soil <= NEAR_DRY_MAX_PCT)


def warning_metrics(
    windows: pd.DataFrame, delta: np.ndarray, margin_fraction: float, supported: np.ndarray
) -> dict:
    near = _near_dry(windows)
    actual = near & windows["crossing_at"].notna().to_numpy()
    conservative_delta = delta + margin_fraction * np.maximum(0, -delta)
    alert = near & supported & (windows["current_soil_pct"].to_numpy() + conservative_delta <= DRY_THRESHOLD_PCT)
    true_alert = actual & alert
    events = windows.loc[actual, ["probe", "crossing_at"]].drop_duplicates()
    detected = windows.loc[true_alert, ["probe", "crossing_at"]].assign(alert_at=windows.index[true_alert])
    first = detected.groupby(["probe", "crossing_at"], as_index=False)["alert_at"].min()
    alarm_count = int(alert.sum())
    lead = (first["crossing_at"] - first["alert_at"]).dt.total_seconds() / 60
    return {
        "dry_threshold_pct": DRY_THRESHOLD_PCT,
        "near_dry_max_pct": NEAR_DRY_MAX_PCT,
        "margin_fraction_of_predicted_drop": margin_fraction,
        "near_dry_windows": int(near.sum()),
        "unsupported_near_dry_windows": int((near & ~supported).sum()),
        "alerts": alarm_count,
        "correct_alerts": int(true_alert.sum()),
        "alert_precision": float(true_alert.sum() / alarm_count) if alarm_count else 0.0,
        "crossing_events": len(events),
        "events_detected": len(first),
        "event_recall": len(first) / len(events) if len(events) else 0.0,
        "median_first_alert_lead_min": float(lead.median()) if len(lead) else None,
    }


def forecast_errors(windows: pd.DataFrame, delta: np.ndarray) -> dict:
    predicted = np.clip(windows["current_soil_pct"].to_numpy() + delta, 0, 100)
    error = predicted - windows["future_soil_pct"].to_numpy()
    near = _near_dry(windows)
    return {
        "mae_pp": float(np.abs(error).mean()),
        "rmse_pp": float(np.sqrt(np.square(error).mean())),
        "near_dry_mae_pp": float(np.abs(error[near]).mean()) if near.any() else None,
    }


def choose_warning_margin(windows: pd.DataFrame, delta: np.ndarray, supported: np.ndarray) -> dict:
    trials = []
    for step in range(13):
        margin = step / 20
        pooled = warning_metrics(windows, delta, margin, supported)
        by_room = {}
        for name in windows["compartment"].unique():
            group = windows["compartment"].eq(name).to_numpy()
            by_room[name] = warning_metrics(windows.loc[group], delta[group], margin, supported[group])
        pooled["per_compartment"] = by_room
        trials.append(pooled)
    acceptable = [
        row for row in trials
        if row["alert_precision"] >= 0.85
        and row["event_recall"] >= 0.40
        and all(item["alerts"] >= 10 and item["alert_precision"] >= 0.75 for item in row["per_compartment"].values())
    ]
    if acceptable:
        return max(acceptable, key=lambda row: (row["event_recall"], -row["margin_fraction_of_predicted_drop"]))
    return max(trials, key=lambda row: (row["event_recall"] >= 0.4, row["alert_precision"]))


def release_checks(errors: dict, baseline: dict, validation: dict, test: dict) -> dict:
    """Bench criteria are separate from field commissioning."""
    checks = {
        "validation_precision_at_least_85pct": validation["alert_precision"] >= 0.85,
        "validation_event_recall_at_least_40pct": validation["event_recall"] >= 0.40,
        "all_validation_compartments_at_least_75pct": all(
            row["alerts"] >= 10 and row["alert_precision"] >= 0.75
            for row in validation["per_compartment"].values()
        ),
        "test_mae_improvement_at_least_10pct": errors["mae_pp"] <= baseline["mae_pp"] * 0.90,
        "test_near_dry_mae_improved": (
            errors["near_dry_mae_pp"] is not None
            and baseline["near_dry_mae_pp"] is not None
            and errors["near_dry_mae_pp"] < baseline["near_dry_mae_pp"]
        ),
        "test_has_at_least_10_crossings": test["crossing_events"] >= 10,
        "test_precision_at_least_70pct": test["alert_precision"] >= 0.70,
        "test_event_recall_at_least_40pct": test["event_recall"] >= 0.40,
    }
    return {"passed": all(checks.values()), "checks": checks}
