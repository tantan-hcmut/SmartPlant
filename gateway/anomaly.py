from pathlib import Path
from statistics import median
from model.features import FIELDS, LAG_MINUTES, MIN_BUCKET_SAMPLES, telemetry_row
from model.inference import GatewayAnomalyModel

MODEL_DIR = Path(__file__).resolve().parent / "model"

BUCKET_MS = LAG_MINUTES * 60_000
SENSOR_KEYS = ("temperature", "humidity", "soil")


def aggregate(rows):
    good = []
    for row in rows:
        mapped = dict(zip(FIELDS, (row[key] for key in SENSOR_KEYS)))
        try:
            telemetry_row(mapped)
        except ValueError:
            continue
        good.append(mapped)
    if len(good) < MIN_BUCKET_SAMPLES:
        return None, len(good)
    return {key: median(row[key] for row in good) for key in FIELDS}, len(good)


class Detector:
    def __init__(self, storage):
        self.storage = storage
        self.model = GatewayAnomalyModel.load(MODEL_DIR)
        self.completed = {}

    def update(self, node, ts):
        end = ((ts - 1) // BUCKET_MS) * BUCKET_MS
        if node not in self.completed:
            latest = self.storage.last_result(node)
            self.completed[node] = latest["ts"] if latest else 0
        if end <= self.completed[node]:
            return None
        current_rows = self.storage.readings(node, end - BUCKET_MS, end)
        if not current_rows:
            return None
        previous_rows = self.storage.readings(node, end - 2 * BUCKET_MS, end - BUCKET_MS)
        current, count = aggregate(current_rows)
        previous, previous_count = aggregate(previous_rows)
        if not current or not previous:
            result = {
                "status": "invalid_current_reading" if current is None and count == 0 else "insufficient_bucket_samples",
                "anomaly_score": None, "is_anomaly": None,
            }
        else:
            result = self.model.predict(
                current, previous,
                current_samples=count, previous_samples=previous_count,
                watering_or_soaking=any(row["disturbed"] for row in current_rows + previous_rows),
            )
        self.storage.add_result(node, end, result)
        self.completed[node] = end
        return result
