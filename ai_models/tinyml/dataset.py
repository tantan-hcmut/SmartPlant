"""Create aligned dry-down windows from Wageningen dwarf tomato pots."""

from pathlib import Path
from zipfile import ZipFile

import numpy as np
import pandas as pd

from ..datasets.download import POT_FILE

STEP_MINUTES = 10
HORIZON_MINUTES = 60
LOOKBACK_MINUTES = (30, 90, 40)
QUIET_HISTORY_MINUTES = 120
SOAK_MINUTES = 30
WARMUP_DAYS = 10
DRY_THRESHOLD_PCT = 35.0
NEAR_DRY_MAX_PCT = 45.0
FEATURES = ("soil_trend_from_30min_pp", "soil_trend_from_90min_pp", "recent_reading_correction_pp")
TARGET = "delta_60_pp"
COMPARTMENTS = {
    "train": ("agrifusion", "ideas", "mugrow"),
    "validation": ("tomatonuts",),
    "test": ("trigger",),
}

_SERIES_DIR = "autonomous_greenhouse_challenge4_timeseries/timeseries"
_FLOW_COUNTER = "compartment/water_supply/water_flow_duration"
_SUBSTRATE = "compartment/substrate/relative_permittivity"
_PROBES = (_SUBSTRATE, f"{_SUBSTRATE}.1", f"{_SUBSTRATE}.2")
_RESAMPLE = {"rule": f"{STEP_MINUTES}min", "closed": "right", "label": "right"}


def _read_compartment(archive: ZipFile, name: str) -> pd.DataFrame:
    with archive.open(f"{_SERIES_DIR}/{name}.csv") as source:
        frame = pd.read_csv(source, usecols=["time", _FLOW_COUNTER, *_PROBES])
    frame["time"] = pd.to_datetime(frame["time"], utc=True)
    return frame.set_index("time").sort_index().asfreq("5min")


def _quiet_window(flow: pd.Series) -> pd.Series:
    # Irrigation increases the counter. The daily reset decreases it.
    uncertain = flow.isna() | flow.shift().isna()
    irrigation_or_gap = flow.diff().gt(0) | uncertain
    flagged = irrigation_or_gap.resample(**_RESAMPLE).max().fillna(True)
    flagged |= flow.resample(**_RESAMPLE).count().ne(2)
    soak_bins = SOAK_MINUTES // STEP_MINUTES + 1
    blocked = flagged.rolling(soak_bins, min_periods=1).max().astype(bool)
    future_bins = HORIZON_MINUTES // STEP_MINUTES
    total_bins = QUIET_HISTORY_MINUTES // STEP_MINUTES + future_bins + 1
    return blocked.rolling(total_bins).sum().shift(-future_bins).eq(0)


def _fit_weights(minutes: int, forecast_change: bool) -> np.ndarray:
    indices = np.arange(minutes // STEP_MINUTES + 1, dtype=float)
    centered = indices - indices.mean()
    slope = centered / (centered @ centered)
    if forecast_change:
        return (HORIZON_MINUTES / STEP_MINUTES) * slope
    return 1 / len(indices) + centered[-1] * slope


def _current_reading_correction() -> np.ndarray:
    weights = _fit_weights(LOOKBACK_MINUTES[2], forecast_change=False)
    weights[-1] -= 1
    return weights


FEATURE_WEIGHTS = (
    _fit_weights(LOOKBACK_MINUTES[0], forecast_change=True),
    _fit_weights(LOOKBACK_MINUTES[1], forecast_change=True),
    _current_reading_correction(),
)


def _apply_weights(soil: pd.Series, weights: np.ndarray) -> pd.Series:
    return soil.rolling(len(weights)).apply(lambda readings: readings @ weights, raw=True)


def _probe_windows(
    signal: pd.Series, training_start: pd.Timestamp, quiet: pd.Series, probe: str
) -> tuple[pd.DataFrame, dict]:
    signal = signal.where(signal.between(3, 60))
    warmup = signal.loc[signal.index < training_start].dropna()
    low, high = warmup.quantile([0.05, 0.95]).to_numpy()
    if len(warmup) < 288 or not high > low:
        raise ValueError(f"Calibration window for {probe} has insufficient sensor variation.")
    normalized = 100 * (signal - low) / (high - low)
    bins = normalized.resample(**_RESAMPLE)
    soil = bins.median().where(bins.count().eq(2))
    future_bins = HORIZON_MINUTES // STEP_MINUTES
    history_bins = QUIET_HISTORY_MINUTES // STEP_MINUTES
    total_bins = history_bins + future_bins + 1
    in_range = soil.between(0, 100).rolling(total_bins).sum().shift(-future_bins).eq(total_bins)
    future = soil.shift(-future_bins)
    frame = pd.DataFrame({
        **{feature: _apply_weights(soil, weights) for feature, weights in zip(FEATURES, FEATURE_WEIGHTS)},
        "endpoint_trend_120min_pp": (soil - soil.shift(history_bins)) * future_bins / history_bins,
        "least_squares_trend_120min_pp": _apply_weights(soil, _fit_weights(QUIET_HISTORY_MINUTES, forecast_change=True)),
        "current_soil_pct": soil,
        "future_soil_pct": future,
        TARGET: future - soil,
        "probe": probe,
        "compartment": probe.split("/", 1)[0],
    })
    crossing = soil.index.to_series().where(soil.shift(1).gt(DRY_THRESHOLD_PCT) & soil.le(DRY_THRESHOLD_PCT))
    next_crossing = crossing.bfill()
    horizon = soil.index + pd.Timedelta(minutes=HORIZON_MINUTES)
    frame["crossing_at"] = next_crossing.where(next_crossing.le(horizon))
    guard = pd.Timedelta(minutes=QUIET_HISTORY_MINUTES + STEP_MINUTES)
    frame = frame.loc[quiet & in_range & (frame.index >= training_start + guard)]
    return frame, {
        "probe": probe,
        "warmup_samples": len(warmup),
        "warmup_end": training_start.isoformat(),
        "permittivity_low": float(low),
        "permittivity_high": float(high),
        "windows": len(frame),
    }


def build_splits(data_dir: Path) -> tuple[dict[str, pd.DataFrame], dict[str, list[dict]]]:
    splits = {}
    coverage = {}
    with ZipFile(data_dir / POT_FILE) as archive:
        for split, rooms in COMPARTMENTS.items():
            windows = []
            coverage[split] = []
            for room in rooms:
                raw = _read_compartment(archive, room)
                start = raw.index[0] + pd.Timedelta(days=WARMUP_DAYS)
                quiet = _quiet_window(raw[_FLOW_COUNTER])
                for index, sensor in enumerate(_PROBES, start=1):
                    frame, info = _probe_windows(raw[sensor], start, quiet, f"{room}/{index}")
                    windows.append(frame)
                    coverage[split].append(info)
            splits[split] = pd.concat(windows).sort_index()
            if splits[split].empty:
                raise ValueError(f"The {split} partition has no valid dry-down windows.")
    return splits, coverage
