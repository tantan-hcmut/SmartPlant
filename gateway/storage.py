from pathlib import Path
import json
import sqlite3
from threading import Lock

from garden import Position


class Storage:
    def __init__(self, path: Path):
        path.parent.mkdir(parents=True, exist_ok=True)
        self.lock = Lock()
        self.db = sqlite3.connect(path, check_same_thread=False)
        self.db.row_factory = sqlite3.Row
        with self.db:
            self.db.executescript("""
                PRAGMA journal_mode=WAL;
                CREATE TABLE IF NOT EXISTS samples (
                    id INTEGER PRIMARY KEY,
                    node TEXT NOT NULL, ts INTEGER NOT NULL,
                    temperature REAL, humidity REAL, soil REAL, forecast REAL,
                    disturbed INTEGER NOT NULL
                );
                CREATE INDEX IF NOT EXISTS sample_window ON samples(node, ts);
                CREATE TABLE IF NOT EXISTS results (
                    node TEXT NOT NULL, ts INTEGER NOT NULL,
                    status TEXT NOT NULL, score REAL, anomaly INTEGER,
                    PRIMARY KEY(node, ts)
                );
                CREATE TABLE IF NOT EXISTS cloud_history (
                    target TEXT NOT NULL, sample_id INTEGER NOT NULL,
                    PRIMARY KEY(target, sample_id)
                );
                CREATE TABLE IF NOT EXISTS operation_events (
                    id INTEGER PRIMARY KEY,
                    node TEXT NOT NULL, ts INTEGER NOT NULL, kind TEXT NOT NULL,
                    value TEXT NOT NULL, cloud_target TEXT, delivered INTEGER NOT NULL DEFAULT 0
                );
                CREATE INDEX IF NOT EXISTS operation_window ON operation_events(node, ts);
                CREATE INDEX IF NOT EXISTS operation_pending ON operation_events(cloud_target, node, delivered, ts);
                CREATE TABLE IF NOT EXISTS paired_nodes (
                    node TEXT PRIMARY KEY, owner BLOB NOT NULL, revision TEXT, settings TEXT
                );
                CREATE TABLE IF NOT EXISTS pairing_releases (
                    node TEXT PRIMARY KEY, owner BLOB NOT NULL
                );
                CREATE TABLE IF NOT EXISTS garden_positions (
                    node TEXT PRIMARY KEY, zone TEXT NOT NULL, zone_key TEXT NOT NULL,
                    bed INTEGER NOT NULL, slot INTEGER NOT NULL,
                    UNIQUE(zone_key, bed, slot)
                );
                CREATE TABLE IF NOT EXISTS pending_settings (
                    node TEXT PRIMARY KEY, request_id TEXT NOT NULL, base TEXT NOT NULL,
                    changes TEXT NOT NULL, status TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS cloud_setting_requests (
                    target TEXT NOT NULL, node TEXT NOT NULL, request_id TEXT NOT NULL,
                    PRIMARY KEY(target, node, request_id)
                );
            """)

    def paired(self, node):
        with self.lock:
            row = self.db.execute("SELECT owner,revision,settings FROM paired_nodes WHERE node=?", (node,)).fetchone()
            if row:
                return row["owner"], row["revision"], json.loads(row["settings"] or "{}")
            return None

    def pair_node(self, node, key, position):
        with self.lock, self.db:
            self.db.execute("INSERT OR REPLACE INTO paired_nodes(node,owner) VALUES (?,?)", (node, key))
            self.db.execute("DELETE FROM pairing_releases WHERE node=?", (node,))
            self.write_position(node, position)
            self.db.execute("DELETE FROM pending_settings WHERE node=?", (node,))

    def positions(self):
        with self.lock:
            return {
                row["node"]: Position(row["zone"], row["bed"], row["slot"])
                for row in self.db.execute("SELECT node, zone, bed, slot FROM garden_positions")
            }

    def set_position(self, node, position):
        with self.lock, self.db:
            self.write_position(node, position)

    def write_position(self, node, position):
        zone_key, bed, slot = position.coordinate
        self.db.execute(
            """INSERT INTO garden_positions(node, zone, zone_key, bed, slot) VALUES (?, ?, ?, ?, ?)
               ON CONFLICT(node) DO UPDATE SET zone=excluded.zone, zone_key=excluded.zone_key,
               bed=excluded.bed, slot=excluded.slot""",
            (node, position.zone, zone_key, bed, slot),
        )

    def release_owner(self, node):
        with self.lock:
            row = self.db.execute("SELECT owner FROM pairing_releases WHERE node=?", (node,)).fetchone()
            return row["owner"] if row else None

    def finish_pairing_release(self, node):
        with self.lock, self.db:
            self.db.execute("DELETE FROM pairing_releases WHERE node=?", (node,))

    def forget_pairing(self, node, release=False):
        with self.lock, self.db:
            if release:
                self.db.execute(
                    "INSERT OR REPLACE INTO pairing_releases SELECT node,owner FROM paired_nodes WHERE node=?", (node,)
                )
            else:
                self.db.execute("DELETE FROM pairing_releases WHERE node=?", (node,))
            self.db.execute("DELETE FROM pending_settings WHERE node=?", (node,))
            self.db.execute("DELETE FROM paired_nodes WHERE node=?", (node,))
            self.db.execute("DELETE FROM garden_positions WHERE node=?", (node,))

    def update_settings(self, node, revision, settings):
        with self.lock, self.db:
            self.db.execute("UPDATE paired_nodes SET revision=?,settings=? WHERE node=? AND revision IS NOT ?",
                            (revision, json.dumps(settings), node, revision))

    def stage_settings(self, node, request_id, base, changes, cloud_target=None, status="pending"):
        with self.lock, self.db:
            if cloud_target:
                registered = self.db.execute("INSERT OR IGNORE INTO cloud_setting_requests VALUES (?,?,?)",
                                             (cloud_target, node, request_id))
                if not registered.rowcount:
                    return False
            self.db.execute("INSERT OR REPLACE INTO pending_settings VALUES (?,?,?,?,?)",
                            (node, request_id, base, json.dumps(changes), status))
            return True

    def staged_settings(self, node):
        with self.lock:
            row = self.db.execute("SELECT * FROM pending_settings WHERE node=?", (node,)).fetchone()
            if not row:
                return None
            return dict(row) | {"changes": json.loads(row["changes"])}

    def finish_settings(self, node, request_id, status):
        with self.lock, self.db:
            result = self.db.execute("UPDATE pending_settings SET status=? WHERE node=? AND request_id=?",
                                     (status, node, request_id))
            return result.rowcount == 1

    def add_sample(self, node, ts, values, disturbed, cloud_target=None):
        with self.lock, self.db:
            sample = self.db.execute(
                """INSERT INTO samples(node, ts, temperature, humidity, soil, forecast, disturbed)
                   VALUES (?, ?, ?, ?, ?, ?, ?)""",
                (node, ts, *(values[key] for key in ("temperature", "humidity", "soil", "forecast")), disturbed),
            )
            if cloud_target:
                self.db.execute("INSERT INTO cloud_history VALUES (?, ?)", (cloud_target, sample.lastrowid))
            return sample.lastrowid

    def pending_cloud_samples(self, target, node, limit):
        with self.lock:
            return [dict(row) for row in self.db.execute(
                """SELECT s.id, s.ts, s.temperature, s.humidity, s.soil, s.forecast
                   FROM cloud_history h JOIN samples s ON h.sample_id=s.id
                   WHERE h.target=? AND s.node=? ORDER BY s.ts, s.id LIMIT ?""",
                (target, node, limit),
            )]

    def acknowledge_cloud_samples(self, target, sample_ids):
        with self.lock, self.db:
            self.db.executemany(
                "DELETE FROM cloud_history WHERE target=? AND sample_id=?",
                ((target, sample_id) for sample_id in sample_ids),
            )

    def record_operation(self, node, ts, kind, value, target):
        with self.lock, self.db:
            self.db.execute(
                "INSERT INTO operation_events(node,ts,kind,value,cloud_target) VALUES (?,?,?,?,?)",
                (node, ts, kind, json.dumps(value, ensure_ascii=False), target),
            )

    def last_ota(self, node):
        with self.lock:
            row = self.db.execute(
                """SELECT ts,value FROM operation_events WHERE node=? AND kind='ota'
                   ORDER BY ts DESC,id DESC LIMIT 1""", (node,)
            ).fetchone()
        return (row["ts"], json.loads(row["value"])) if row else (0, None)

    def operations(self, start, end, node=None, kind=None, *, limit=500, offset=0):
        with self.lock:
            filter_node = "AND node=?" if node else ""
            filter_kind = "AND kind=?" if kind else ""
            args = [start, end, *(value for value in (node, kind) if value)]
            rows = self.db.execute(
                f"""SELECT node,ts,kind,value FROM operation_events
                    WHERE ts>? AND ts<=? {filter_node} {filter_kind} ORDER BY ts DESC,id DESC LIMIT ? OFFSET ?""",
                (*args, limit, offset),
            )
            return [dict(row) | {"value": json.loads(row["value"])} for row in rows]

    def pending_cloud_operations(self, target, node, limit):
        with self.lock:
            return [dict(row) for row in self.db.execute(
                """SELECT id,ts,kind,value FROM operation_events
                   WHERE cloud_target=? AND node=? AND delivered=0 ORDER BY ts,id LIMIT ?""",
                (target, node, limit),
            )]

    def acknowledge_cloud_operations(self, ids):
        with self.lock, self.db:
            self.db.executemany("UPDATE operation_events SET delivered=1 WHERE id=?", ((row_id,) for row_id in ids))

    def history_summary(self, start, end):
        with self.lock:
            return [dict(row) for row in self.db.execute(
                """SELECT node, COUNT(*) AS samples, MAX(ts) AS latest,
                          MIN(soil) AS lowest_soil, MAX(soil) AS highest_soil
                   FROM samples WHERE ts > ? AND ts <= ?
                   GROUP BY node ORDER BY latest DESC, node""", (start, end)
            )]

    def readings(self, node, start, end):
        with self.lock:
            return [
                dict(row) for row in self.db.execute(
                    """SELECT ts, temperature, humidity, soil, forecast, disturbed
                       FROM samples WHERE node=? AND ts>? AND ts<=? ORDER BY ts, id""",
                    (node, start, end),
                )
            ]

    def chart_readings(self, node, start, end, bucket):
        with self.lock:
            return [dict(row) for row in self.db.execute(
                """SELECT MIN(ts) AS ts, AVG(temperature) AS temperature, AVG(humidity) AS humidity,
                          AVG(soil) AS soil, AVG(forecast) AS forecast
                   FROM samples WHERE node=? AND ts>? AND ts<=?
                   GROUP BY (ts - ?) / ? ORDER BY MIN(ts)""",
                (node, start, end, start, bucket),
            )]

    def latest_samples(self):
        with self.lock:
            return [dict(row) for row in self.db.execute(
                """SELECT n.node,s.ts,s.temperature,s.humidity,s.soil,s.forecast
                   FROM paired_nodes n LEFT JOIN samples s ON s.id=(
                       SELECT t.id FROM samples t WHERE t.node=n.node ORDER BY t.ts DESC,t.id DESC LIMIT 1
                   )"""
            )]

    def last_result(self, node):
        with self.lock:
            row = self.db.execute(
                "SELECT ts,status,score,anomaly FROM results WHERE node=? ORDER BY ts DESC LIMIT 1", (node,)
            ).fetchone()
            return dict(row) if row else None

    def add_result(self, node, ts, result):
        with self.lock, self.db:
            self.db.execute(
                "INSERT OR REPLACE INTO results VALUES (?, ?, ?, ?, ?)",
                (node, ts, result["status"], result["anomaly_score"], result["is_anomaly"]),
            )

    def alerts(self, node=None):
        condition = "AND node=?" if node is not None else ""
        parameters = (node,) if node is not None else ()
        with self.lock:
            return [dict(row) for row in self.db.execute(
                f"""SELECT node,ts,status,score FROM results
                    WHERE status='scored' AND anomaly=1 {condition} ORDER BY ts DESC,node LIMIT 50""", parameters
            )]

    def activity(self, start, end, period):
        with self.lock:
            return [dict(row) for row in self.db.execute(
                """WITH per_node AS (
                        SELECT ts / ? * ? AS bucket, node, COUNT(*) AS samples,
                               AVG(temperature) AS temperature, AVG(humidity) AS humidity,
                               AVG(soil) AS soil
                        FROM samples WHERE ts > ? AND ts <= ? GROUP BY bucket,node
                    )
                    SELECT bucket,SUM(samples) AS samples,COUNT(*) AS nodes,
                           AVG(temperature) AS temperature,AVG(humidity) AS humidity,AVG(soil) AS soil,
                           MIN(soil) AS soil_min,MAX(soil) AS soil_max
                    FROM per_node GROUP BY bucket ORDER BY bucket""",
                (period, period, start, end),
            )]

    def soil_activity(self, start, end, period):
        with self.lock:
            return [dict(row) for row in self.db.execute(
                """SELECT node, ts / ? * ? AS bucket, AVG(soil) AS soil
                   FROM samples WHERE ts > ? AND ts <= ? AND soil IS NOT NULL
                   GROUP BY node,bucket ORDER BY node,bucket""",
                (period, period, start, end),
            )]

    def pump_starts(self, start, end, period):
        with self.lock:
            return {row["bucket"]: row["starts"] for row in self.db.execute(
                """SELECT ts / ? * ? AS bucket, COUNT(*) AS starts
                   FROM operation_events WHERE ts > ? AND ts <= ? AND kind = 'pump' AND value = 'true'
                   GROUP BY bucket""",
                (period, period, start, end),
            )}

    def results(self, node=None, outcome=None):
        outcomes = {
            "normal": "AND status='scored' AND anomaly=0",
            "anomaly": "AND status='scored' AND anomaly=1",
            "unscored": "AND (status<>'scored' OR anomaly IS NULL)",
        }
        condition = "AND node=?" if node else ""
        with self.lock:
            return [dict(row) for row in self.db.execute(
                f"""SELECT node,ts,status,score,anomaly FROM results WHERE 1=1
                    {condition} {outcomes.get(outcome, "")}
                    ORDER BY ts DESC,node LIMIT 100""", (node,) if node else (),
            )]

    def analysis_counts(self, start, end, node=None):
        condition = "AND node=?" if node else ""
        parameters = (start, end, node) if node else (start, end)
        with self.lock:
            return {row["outcome"]: row["total"] for row in self.db.execute(
                f"""SELECT CASE WHEN status='scored' AND anomaly=1 THEN 'anomaly'
                                WHEN status='scored' AND anomaly=0 THEN 'normal'
                                ELSE 'unscored' END AS outcome, COUNT(*) AS total
                    FROM results WHERE ts > ? AND ts <= ? {condition} GROUP BY outcome""", parameters,
            )}

    def analysis_result(self, node, ts):
        with self.lock:
            row = self.db.execute(
                "SELECT node,ts,status,score,anomaly FROM results WHERE node=? AND ts=?", (node, ts),
            ).fetchone()
            return dict(row) if row else None
