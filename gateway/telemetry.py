"""Validate board measurements and apply the dry-soil alarm hold window."""

from dataclasses import dataclass

from model.features import SENSORS

SOIL_ALERT_HOLD_MS = 15_000
SOIL_ADC_MAX = (1 << 12) - 1
MEASUREMENT_LIMITS = {
    name: (minimum, maximum)
    for name, (_, _, minimum, maximum) in zip(("temperature", "humidity", "soil"), SENSORS)
} | {"forecast": (0, 100)}


@dataclass
class SoilAlarmWindow:
    condition: tuple
    started: int
    last_sample: int


def soil_alarm(entry, ts, soil, health, thresholds, disturbed):
    dry, wet = thresholds.get("dryThreshold"), thresholds.get("wetThreshold")
    target = None
    if not disturbed and soil is not None and health.get("soil_valid") is True and dry is not None and wet is not None and dry < wet:
        if soil <= dry:
            target = True
        elif soil >= wet:
            target = False
    pending = entry.get("soil_pending")
    condition = (target, dry, wet)
    if target is None:
        entry.pop("soil_pending", None)
    elif not pending or pending.condition != condition or ts - pending.last_sample > SOIL_ALERT_HOLD_MS:
        entry["soil_pending"] = SoilAlarmWindow(condition, ts, ts)
    else:
        pending.last_sample = ts
        if ts - pending.started >= SOIL_ALERT_HOLD_MS and entry.get("health", {}).get("soil_alarm") is not target:
            return target
    return None


def decode_telemetry(values, ts, previous_phase):
    reading = {"ts": ts}
    for key, (low, high) in MEASUREMENT_LIMITS.items():
        value = values.get(key)
        reading[key] = value if type(value) in (int, float) and low <= value <= high else None
    if values.get("dhtOk") is False:
        reading.update(temperature=None, humidity=None)
    if values.get("soilOk") is False:
        reading.update(soil=None, forecast=None)
    phase = values.get("phase", previous_phase)
    disturbed = values.get("pump") is True or phase != "idle"
    health = {cloud: values[device] for device, cloud in (("soilOk", "soil_valid"), ("dhtOk", "dht_valid"))
              if type(values.get(device)) is bool}
    health["forecast_valid"] = reading["forecast"] is not None
    if values.get("soilStatus") in ("valid", "settling"):
        health["soilStatus"] = values["soilStatus"]
    for key in ("soilAdc", "soilSpread"):
        if type(values.get(key)) is int and 0 <= values[key] <= SOIL_ADC_MAX:
            health[key] = values[key]
    thresholds = {key: values[key] for key in ("dryThreshold", "wetThreshold")
                  if type(values.get(key)) is int and 0 <= values[key] <= 100}
    return reading, disturbed, health, thresholds
