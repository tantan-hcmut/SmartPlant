import json

from flask import abort, jsonify, request

from anomaly import BUCKET_MS, MODEL_DIR, aggregate
from mqtt_protocol import NODE, timestamp

WINDOWS_MINUTES = {30, 120, 360}
FLEET_BUCKET_MINUTES = 30
FLEET_WINDOW_MINUTES = 360
MS_PER_MINUTE = 60_000


def register_monitoring(app, store):
    metadata = json.loads((MODEL_DIR / "metadata.json").read_text(encoding="utf-8"))

    @app.get("/api/alerts")
    def alerts():
        node = request.args.get("node")
        if node is not None and not NODE.fullmatch(node):
            abort(400)
        return jsonify(alerts=store.alerts(node))

    @app.get("/api/activity")
    def activity():
        bucket = FLEET_BUCKET_MINUTES * MS_PER_MINUTE
        end = timestamp()
        start = end - FLEET_WINDOW_MINUTES * MS_PER_MINUTE
        rows = {row["bucket"]: row for row in store.activity(start, end, bucket)}
        starts = store.pump_starts(start, end, bucket)
        return jsonify(soil=store.soil_activity(start, end, bucket), bins=[
            rows.get(ts, {"bucket": ts, "samples": 0, "nodes": 0}) | {"pump_starts": starts.get(ts, 0)}
            for ts in range(start // bucket * bucket, end + 1, bucket)
        ])

    @app.get("/api/analysis")
    def analysis():
        node = request.args.get("node")
        if node is not None and not NODE.fullmatch(node):
            abort(400)
        outcome = request.args.get("outcome")
        if outcome is not None and outcome not in {"normal", "anomaly", "unscored"}:
            abort(400)
        end = timestamp()
        start = end - FLEET_WINDOW_MINUTES * MS_PER_MINUTE
        results = store.results(node)
        return jsonify(
            model={key: metadata[key] for key in
                   ("model_version", "model_type", "lag_minutes", "minimum_bucket_samples", "threshold")},
            counts=store.analysis_counts(start, end, node),
            window={"start": start, "end": end},
            trend=[row for row in results if row["ts"] > start] if node else [],
            results=store.results(node, outcome) if outcome else results,
        )

    @app.get("/api/analysis/<node>/<int:end>")
    def analysis_detail(node, end):
        if not NODE.fullmatch(node) or end > timestamp():
            abort(404)
        result = store.analysis_result(node, end)
        if not result:
            abort(404)
        windows = []
        for window_end in (end - BUCKET_MS, end):
            rows = store.readings(node, window_end - BUCKET_MS, window_end)
            values, valid = aggregate(rows)
            windows.append({
                "start": window_end - BUCKET_MS, "end": window_end, "valid": valid,
                "samples": len(rows), "median": values,
                "disturbed": any(row["disturbed"] for row in rows),
            })
        return jsonify(result=result, windows=windows)

    @app.get("/api/history")
    def fleet_history():
        minutes = request.args.get("minutes", 30, type=int)
        if minutes not in WINDOWS_MINUTES:
            abort(400)
        end = timestamp()
        return jsonify(nodes=store.history_summary(end - minutes * MS_PER_MINUTE, end), end=end)

    @app.get("/api/operations")
    def operations():
        node = request.args.get("node")
        if node is not None and not NODE.fullmatch(node):
            abort(400)
        kind = request.args.get("kind")
        if kind is not None and kind != "pump":
            abort(400)
        minutes = request.args.get("minutes", 360, type=int)
        if minutes not in WINDOWS_MINUTES:
            abort(400)
        end = timestamp()
        return jsonify(events=store.operations(end - minutes * MS_PER_MINUTE, end, node, kind))

    @app.get("/api/nodes/<node>/history")
    def history(node):
        if not NODE.fullmatch(node):
            abort(404)
        minutes = request.args.get("minutes", 30, type=int)
        if minutes not in WINDOWS_MINUTES:
            abort(400)
        end = request.args.get("end", timestamp(), type=int)
        if not 0 < end <= timestamp():
            abort(400)
        rows = store.readings(node, end - minutes * MS_PER_MINUTE, end)
        return jsonify(samples=rows, end=end, alerts=store.alerts(node))
