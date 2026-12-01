from concurrent.futures import ThreadPoolExecutor
from hashlib import sha256
import json
from threading import Lock


BATCH_SIZE = 50
ACK_TIMEOUT_SECONDS = 5
MEASUREMENTS = ("temperature", "humidity", "soil", "forecast")


def history_target(config):
    token = config.get("token")
    if token:
        return sha256((config["host"] + "\0" + token).encode()).hexdigest()
    return None


def event_sample(row):
    value = json.loads(row["value"])
    if row["kind"] == "pump":
        return {"ts": row["ts"], "values": {"event_pump_level": int(value)}}
    if row["kind"] == "ota" and isinstance(value, dict):
        return {"ts": row["ts"], "values": {"event_ota": value["ota_state"], **value}}
    return {"ts": row["ts"], "values": {"event_" + row["kind"]: value}}


class CloudHistory:
    def __init__(self, storage):
        self.storage = storage
        self.worker = ThreadPoolExecutor(max_workers=1, thread_name_prefix="coreiot-history")
        self.lock = Lock()
        self.jobs = set()

    def schedule(self, client, target, node):
        if not target:
            return
        job = (target, node)
        with self.lock:
            if job in self.jobs:
                return
            self.jobs.add(job)
            self.worker.submit(self.replay, client, target, node)

    def replay(self, client, target, node):
        try:
            if not client.is_connected() or not (owner := self.storage.paired(node)):
                return
            rows = self.storage.pending_cloud_samples(target, node, BATCH_SIZE)
            operations = self.storage.pending_cloud_operations(target, node, BATCH_SIZE)
            samples = [
                {"ts": row["ts"], "values": {key: row[key] for key in MEASUREMENTS if row[key] is not None}}
                for row in rows
            ]
            samples = [sample for sample in samples if sample["values"]]
            # Stored samples carry no transient Rule Chain triggers.
            samples.extend(map(event_sample, operations))
            current = self.storage.paired(node)
            if current is None or current[0] != owner[0]:
                return
            if samples:
                info = client.publish("v1/gateway/telemetry",
                                      json.dumps({node: sorted(samples, key=lambda sample: sample["ts"])}), qos=1)
                try:
                    info.wait_for_publish(timeout=ACK_TIMEOUT_SECONDS)
                    if not info.is_published():
                        return
                except (RuntimeError, ValueError):
                    return
            self.storage.acknowledge_cloud_samples(target, [row["id"] for row in rows])
            self.storage.acknowledge_cloud_operations([row["id"] for row in operations])
        finally:
            with self.lock:
                self.jobs.discard((target, node))
