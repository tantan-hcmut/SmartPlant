import csv
from datetime import datetime, timezone
from io import StringIO
import json

from flask import Response, abort, jsonify, request

from anomaly import BUCKET_MS, MODEL_DIR, aggregate
from mqtt_protocol import NODE, timestamp

WINDOWS_MINUTES = {30, 120, 360, 1440, 10080, 43200}
OPERATION_KINDS = {"pump", "mode", "ai_pause", "ai_status", "water_trigger", "ota"}
FLEET_BUCKET_MINUTES = 30
FLEET_WINDOW_MINUTES = 360
MS_PER_MINUTE = 60_000
MAX_HISTORY_MS = 32 * 24 * 60 * MS_PER_MINUTE
HISTORY_PAGE_SIZE = 25
CHART_POINTS = 420
EXPORT_CHUNK_MS = 60 * MS_PER_MINUTE
MEASUREMENT_KEYS = ("temperature", "humidity", "soil", "forecast")


def history_range(default_minutes):
    now = timestamp()
    try:
        end = int(request.args.get("end", now))
        if "start" in request.args:
            start = int(request.args["start"])
        else:
            minutes = int(request.args.get("minutes", default_minutes))
            if minutes not in WINDOWS_MINUTES:
                abort(400)
            start = end - minutes * MS_PER_MINUTE
    except ValueError:
        abort(400)
    if not 0 < start < end <= now or end - start > MAX_HISTORY_MS:
        abort(400)
    return start, end


def csv_response(name, header, rows):
    def generate():
        output = StringIO()
        writer = csv.writer(output)
        writer.writerow(header)
        yield "\ufeff" + output.getvalue()
        for row in rows:
            output.seek(0)
            output.truncate()
            writer.writerow(row)
            yield output.getvalue()
    return Response(generate(), mimetype="text/csv",
                    headers={"Content-Disposition": f'attachment; filename="{name}"'})


def iso_time(ts):
    return datetime.fromtimestamp(ts / 1000, tz=timezone.utc).isoformat(timespec="milliseconds")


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
        start, end = history_range(30)
        return jsonify(nodes=store.history_summary(start - 1, end), start=start, end=end)

    @app.get("/api/operations")
    def operations():
        node = request.args.get("node")
        if node is not None and not NODE.fullmatch(node):
            abort(400)
        kind = request.args.get("kind")
        if kind is not None and kind not in OPERATION_KINDS:
            abort(400)
        start, end = history_range(360)
        page = request.args.get("page", 1, type=int)
        if not 1 <= page <= 100_000:
            abort(400)
        if request.args.get("format") == "csv":
            def export():
                offset = 0
                while rows := store.operations(start - 1, end, node, kind, offset=offset):
                    for row in rows:
                        value = row["value"]
                        yield iso_time(row["ts"]), row["node"], row["kind"], (
                            json.dumps(value, ensure_ascii=False) if isinstance(value, dict) else value
                        )
                    offset += len(rows)
            return csv_response("smartplant-van-hanh.csv", ("time_utc", "node", "event", "value"), export())
        rows = store.operations(start - 1, end, node, kind, limit=HISTORY_PAGE_SIZE + 1,
                                offset=(page - 1) * HISTORY_PAGE_SIZE)
        return jsonify(events=rows[:HISTORY_PAGE_SIZE], hasMore=len(rows) > HISTORY_PAGE_SIZE,
                       start=start, end=end, page=page)

    @app.get("/api/nodes/<node>/history")
    def history(node):
        if not NODE.fullmatch(node):
            abort(404)
        start, end = history_range(30)
        if request.args.get("format") == "csv":
            def export():
                for chunk in range(start - 1, end, EXPORT_CHUNK_MS):
                    for row in store.readings(node, chunk, min(end, chunk + EXPORT_CHUNK_MS)):
                        yield (iso_time(row["ts"]), *(row[key] for key in MEASUREMENT_KEYS))
            return csv_response(f"{node}-history.csv",
                                ("time_utc", "temperature_c", "air_rh_pct", "soil_pct", "forecast_pct"), export())
        bucket = 0
        if end - start > 360 * MS_PER_MINUTE:
            bucket = max(MS_PER_MINUTE, (end - start + CHART_POINTS - 1) // CHART_POINTS)
        rows = store.chart_readings(node, start - 1, end, bucket) if bucket else store.readings(node, start - 1, end)
        return jsonify(samples=rows, start=start, end=end, bucket=bucket, alerts=store.alerts(node))
