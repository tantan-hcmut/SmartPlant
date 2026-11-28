"""Feature order and physical ranges shared by training and live inference."""

from collections.abc import Mapping
from numbers import Real

import numpy as np

SENSORS = (
    ("DHT22_Air_Temperature_C", "temp_c", -40.0, 80.0),
    ("DHT22_Humidity_pct", "air_rh_pct", 0.0, 100.0),
    ("Capacitive_Soil_Moisture_pct", "soil_pct", 0.0, 100.0),
)
FIELDS = tuple(field for _, field, _, _ in SENSORS)
FEATURES = tuple(f"delta_{field}" for field in FIELDS)
LAG_MINUTES = 10
MIN_BUCKET_SAMPLES = 2


def telemetry_row(telemetry: Mapping[str, object]) -> np.ndarray:
    values = []
    for _, field, lower, upper in SENSORS:
        value = telemetry.get(field)
        if isinstance(value, bool) or not isinstance(value, Real) or not lower <= value <= upper:
            raise ValueError(f"{field} must be a number in [{lower}, {upper}].")
        values.append(value)
    return np.array([values], dtype=np.float64)
