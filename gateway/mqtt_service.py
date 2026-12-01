from concurrent.futures import ThreadPoolExecutor
from dataclasses import asdict, dataclass, field
import json
from threading import BoundedSemaphore, Event, RLock
from time import monotonic
from uuid import uuid4

from paho.mqtt import client as mqtt

from anomaly import BUCKET_MS
from cloud_history import CloudHistory, history_target
from ota_reporting import board_report
from core_commands import accept_settings, dispatch_management, dispatch_rpc
from garden import Position
from mqtt_protocol import COMMAND_TIMEOUT, NODE, command_payload, read_object, timestamp
from telemetry import decode_telemetry, soil_alarm
from node_protocol import MAX_SEQUENCE, NONCE, REVISION, claim_key, config_patch, signature, signed_command, verify

CORE_NODE_PROFILE = "Plant-Node"
CORE_RPC_REQUEST = "v1/devices/me/rpc/request/"
CORE_RPC_RESPONSE = "v1/devices/me/rpc/response/"
STALE_SECONDS = 45
PAIR_OFFER_FRESH_SECONDS = 8
PAIR_RETRY_SECONDS = 1
FLEET_HEARTBEAT_MS = 60_000
FORECAST_MAX_AGE_MS = 600_000
AI_RECOVERY_WINDOWS = 2


@dataclass
class Command:
    sequence: int
    done: Event = field(default_factory=Event)
    result: str = "missing"


@dataclass
class Claim:
    position: Position
    keys: dict[str, bytes] = field(default_factory=dict)
    accepted: Event = field(default_factory=Event)


class Gateway:
    def __init__(self, storage, detector, broker, core, start_ota=None):
        self.storage, self.detector = storage, detector
        self.start_ota = start_ota
        self.lock = RLock()
        self.nodes = {
            row["node"]: {"reading": row if row["ts"] is not None else None, "ai": storage.last_result(row["node"])}
            for row in storage.latest_samples()
        }
        self.pending = {}
        self.positions = storage.positions()
        self.offers = {}
        self.claims = {}
        self.settings_jobs = set()
        self.ai_jobs = set()
        self.node_worker = ThreadPoolExecutor(max_workers=4, thread_name_prefix="node-control")
        self.updating = set()
        self.local = self.client(broker, self.local_connect, self.local_lost, self.local_message)
        self.core = None
        self.cloud_target = history_target(core)
        self.cloud_history = CloudHistory(storage)
        self.announced = set()
        self.position_report = {}
        self.result_report = {}
        self.fleet_report = None
        self.attr_request_id = 0
        self.attr_requested = {}
        self.worker = ThreadPoolExecutor(max_workers=4, thread_name_prefix="coreiot-rpc")
        self.rpc_slots = BoundedSemaphore(8)
        if core.get("token"):
            self.core = self.client(core, self.core_connect, self.core_lost, self.core_message)
            self.core.loop_start()
        self.local.loop_start()

    @staticmethod
    def mqtt_client(config):
        client = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2)
        name = config.get("token") or config.get("username")
        if name:
            client.username_pw_set(name, config.get("password"))
        if config.get("tls"):
            client.tls_set()
        return client

    @classmethod
    def client(cls, config, on_connect, on_disconnect, on_message):
        client = cls.mqtt_client(config)
        client.on_connect, client.on_disconnect, client.on_message = on_connect, on_disconnect, on_message
        client.connect_async(config["host"], config["port"], keepalive=30)
        return client

    @classmethod
    def check_connection(cls, config):
        client = cls.mqtt_client(config)
        ready = Event()
        reply = []

        def connected(client, userdata, flags, reason, properties):
            reply.append(reason)
            ready.set()

        client.on_connect = connected
        client.connect_timeout = 3
        try:
            client.connect(config["host"], config["port"])
            client.loop_start()
            if not ready.wait(3):
                raise ValueError("Máy chủ chưa phản hồi yêu cầu kết nối MQTT.")
            if reply[0].is_failure:
                raise ValueError("Máy chủ từ chối kết nối MQTT. Kiểm tra thông tin đăng nhập.")
        except OSError as error:
            raise ValueError("Không kết nối được máy chủ. Kiểm tra host, cổng và TLS.") from error
        finally:
            client.disconnect()
            client.loop_stop()

    def replace_connection(self, kind, config, persist):
        if kind == "mqtt":
            new = self.client(config, self.local_connect, self.local_lost, self.local_message)
        else:
            new = self.client(config, self.core_connect, self.core_lost, self.core_message)
        with self.lock:
            persist()
            if kind == "mqtt":
                old, self.local = self.local, new
                self.offers.clear()
                for node, entry in self.nodes.items():
                    entry.pop("live", None)
                    self.offline(node)
            else:
                old, self.core = self.core, new
                self.cloud_target = history_target(config)
                self.announced.clear()
                self.fleet_report = None
            new.loop_start()
        if old:
            old.disconnect()
            old.loop_stop()

    def local_connect(self, client, userdata, flags, reason, properties):
        if not reason.is_failure:
            with self.lock:
                if client is self.local:
                    client.subscribe([("smartplant/+/state", 1), ("smartplant/+/telemetry", 0),
                                      ("smartplant/+/pair", 1)])

    def local_lost(self, client, *args):
        with self.lock:
            if client is not self.local:
                return
            self.offers.clear()
            for node, entry in self.nodes.items():
                entry.pop("live", None)
                self.offline(node)

    def core_connect(self, client, userdata, flags, reason, properties):
        if reason.is_failure:
            return
        client.subscribe([("v1/gateway/rpc", 1), ("v1/gateway/attributes", 1),
                          ("v1/gateway/attributes/response", 1), (CORE_RPC_REQUEST + "+", 1)])
        with self.lock:
            if client is not self.core:
                return
            self.announced.clear()
            self.attr_requested.clear()
            self.position_report.clear()
            self.result_report.clear()
            self.fleet_report = None
            for node, entry in self.nodes.items():
                entry.pop("cloud_soil_alarm", None)
                if self.online(entry):
                    self.sync(node, {"online": True}, timestamp())
            self.publish_fleet(timestamp())

    def core_lost(self, client, *args):
        with self.lock:
            if client is self.core:
                self.announced.clear()

    def sync(self, node, values, ts):
        if not self.core or not self.core.is_connected():
            return
        if node not in self.announced:
            info = self.core.publish("v1/gateway/connect", json.dumps({"device": node, "type": CORE_NODE_PROFILE}), qos=1)
            if info.rc != mqtt.MQTT_ERR_SUCCESS:
                return
            self.announced.add(node)
        values = {key: val for key, val in values.items() if val is not None}
        position = self.positions.get(node)
        # The first sample after reconnect also refreshes the latest values used by public Entity Views.
        publish_position = node not in self.position_report or self.position_report[node] != position
        if publish_position:
            values["gardenPosition"] = json.dumps(asdict(position), ensure_ascii=False) if position else ""
        analysis = self.nodes.get(node, {}).get("ai")
        publish_analysis = bool(analysis and self.result_report.get(node) != analysis["ts"])
        if publish_analysis:
            outcome = {1: "anomaly", 0: "normal"}.get(analysis["anomaly"], "unscored")
            values.update(aiStatus=analysis["status"], aiResult=outcome, aiWindowEndedAt=analysis["ts"])
        if values:
            info = self.core.publish("v1/gateway/telemetry", json.dumps({node: [{"ts": ts, "values": values}]}), qos=1)
            if info.rc != mqtt.MQTT_ERR_SUCCESS:
                return False
        if publish_position:
            self.position_report[node] = position
        if publish_analysis:
            self.result_report[node] = analysis["ts"]
        if values.get("online") is True:
            self.cloud_history.schedule(self.core, self.cloud_target, node)
            self.request_cloud_settings(node)
        self.publish_fleet(ts)
        return True

    def publish_fleet(self, ts):
        active = [entry for entry in self.nodes.values() if self.online(entry)]
        total = len(self.nodes)
        values = {
            "fleet_total": total,
            "fleet_online": len(active),
            "fleet_offline": total - len(active),
            "fleet_watering": sum(entry.get("state", {}).get("pump") is True for entry in active),
            "fleet_attention": sum(
                health.get("soil_valid") is False or health.get("dht_valid") is False or health.get("soil_alarm") is True
                or entry.get("state", {}).get("aiPaused") is True
                for entry in active for health in [entry.get("health", {})]
            ),
        }
        previous = self.fleet_report
        if previous and previous[1] == values and ts - previous[0] < FLEET_HEARTBEAT_MS:
            return
        info = self.core.publish("v1/devices/me/telemetry", json.dumps({"ts": ts, "values": values}), qos=1)
        if info.rc == mqtt.MQTT_ERR_SUCCESS:
            self.fleet_report = (ts, values)

    def request_cloud_settings(self, node):
        now = monotonic()
        if now - self.attr_requested.get(node, -60) < 60:
            return
        self.attr_request_id = (self.attr_request_id + 1) % 0x7fffffff
        request = {"id": self.attr_request_id, "device": node, "keys": ["desiredConfig"], "client": False}
        info = self.core.publish("v1/gateway/attributes/request", json.dumps(request), qos=1)
        if info.rc == mqtt.MQTT_ERR_SUCCESS:
            self.attr_requested[node] = now

    def report_cloud_settings(self, node, values):
        if not self.core or not self.core.is_connected() or node not in self.announced:
            return
        self.core.publish("v1/gateway/attributes", json.dumps({node: values}), qos=1)

    def offline(self, node, *, publish_state=True):
        pending = self.pending.get(node)
        if pending:
            pending.done.set()
        if node not in self.updating and self.core and self.core.is_connected() and node in self.announced:
            if publish_state:
                self.sync(node, {"online": False}, timestamp())
            self.core.publish("v1/gateway/disconnect", json.dumps({"device": node}), qos=1)
            self.announced.discard(node)

    def set_updating(self, node, updating):
        with self.lock:
            if updating:
                self.updating.add(node)
            else:
                self.updating.discard(node)
                if not self.online(self.nodes.get(node, {})):
                    self.offline(node)

    def pairing_offers(self):
        with self.lock:
            now = monotonic()
            self.offers = {node: entry for node, entry in self.offers.items() if entry[1] > now}
            return sorted(self.offers)

    def available_position(self, node, position):
        for other, assigned in self.positions.items():
            if other != node and assigned.coordinate == position.coordinate:
                raise ValueError(f"Ô trồng đang được dùng bởi {other}.")
        for other, claim in self.claims.items():
            if other != node and claim.position.coordinate == position.coordinate:
                raise ValueError("Ô trồng đang được dùng trong một yêu cầu ghép.")

    def plant_position(self, node):
        with self.lock:
            position = self.positions.get(node)
            if position is None:
                raise ValueError("Chậu chưa ghép với Gateway.")
            return asdict(position)

    def set_position(self, node, position):
        with self.lock:
            if not self.storage.paired(node):
                raise ValueError("Chậu chưa ghép với Gateway.")
            if node in self.claims:
                raise ValueError("Chờ ghép xong trước khi đổi vị trí.")
            self.available_position(node, position)
            self.storage.set_position(node, position)
            self.positions[node] = position
            if node in self.announced:
                self.sync(node, {}, timestamp())

    def detach_plant(self, node, confirmed):
        if confirmed is not True:
            raise ValueError("Cần xác nhận gỡ chậu khỏi Gateway.")
        with self.lock:
            if any(node in active for active in (self.pending, self.claims, self.updating, self.settings_jobs, self.ai_jobs)):
                raise ValueError("Chậu đang xử lý lệnh. Chờ thao tác hiện tại hoàn tất.")
            entry = self.nodes.get(node, {})
            if self.online(entry) and entry.get("state", {}).get("pump") is True:
                raise ValueError("Tắt bơm trước khi gỡ chậu.")
            self.storage.forget_pairing(node, release=True)
            if self.online(entry) and entry.get("owner_release"):
                self.send_pairing_release(node, self.storage.release_owner(node), entry["boot"], entry["command_seq"])
            self.offers.pop(node, None)
            self.positions.pop(node, None)
            self.nodes.pop(node, None)
            self.offline(node)
            self.position_report.pop(node, None)
            self.result_report.pop(node, None)
            self.attr_requested.pop(node, None)
            if self.core and self.core.is_connected():
                self.publish_fleet(timestamp())

    def pair(self, node, code, position):
        with self.lock:
            if self.storage.paired(node):
                raise ValueError("Board đã ghép. Gỡ thiết bị khỏi Gateway trước khi ghép lại.")
            offer = self.offers.get(node)
            if not offer or offer[1] <= monotonic() or not self.local.is_connected():
                raise ValueError("Nhấn BOOT trên board đang kết nối MQTT để hiện mã mới.")
            if node in self.claims:
                raise ValueError("Gateway đang xác minh mã của node này.")
            self.available_position(node, position)
            nonce = offer[0]
            claim = self.claims[node] = Claim(position, {nonce: claim_key(node, nonce, code)})
            deadline = monotonic() + COMMAND_TIMEOUT
        try:
            while monotonic() < deadline:
                with self.lock:
                    if claim.accepted.is_set():
                        return
                    offer = self.offers.get(node)
                    if offer and offer[1] > monotonic() and self.local.is_connected():
                        nonce = offer[0]
                        if nonce not in claim.keys:
                            claim.keys[nonce] = claim_key(node, nonce, code)
                        packet = {"offer": nonce, "pair": signature(claim.keys[nonce], "claim")}
                        self.local.publish(f"smartplant/{node}/cmd", json.dumps(packet), qos=1)
                if claim.accepted.wait(max(0, min(PAIR_RETRY_SECONDS, deadline - monotonic()))):
                    return
        finally:
            with self.lock:
                self.claims.pop(node, None)
        if not claim.accepted.is_set():
            raise ValueError("Board chưa xác nhận. Kiểm tra mã hiện tại trên LCD hoặc nhấn BOOT để lấy mã mới.")

    def authenticated_values(self, node, stream, packet):
        claim = self.claims.get(node)
        if claim and not claim.accepted.is_set() and stream == "state":
            for key in claim.keys.values():
                claimed = verify(key, node, stream, packet)
                if claimed and claimed.get("online") is True:
                    self.storage.pair_node(node, key, claim.position)
                    self.positions[node] = claim.position
                    self.offers.pop(node, None)
                    previous = self.nodes.get(node, {})
                    self.nodes[node] = {key: previous[key] for key in ("reading", "ai") if key in previous}
                    claim.accepted.set()
                    return claimed
        owner = self.storage.paired(node)
        return verify(owner[0], node, stream, packet) if owner else None

    def send_pairing_release(self, node, owner, boot, command_sequence):
        if owner and self.local.is_connected() and type(command_sequence) is int and 0 <= command_sequence < MAX_SEQUENCE:
            command = signed_command(owner, node, boot, command_sequence + 1, {"releaseOwner": True})
            self.local.publish(f"smartplant/{node}/cmd", command, qos=1)

    def handle_pairing_release(self, node, packet):
        owner = self.storage.release_owner(node)
        if not owner or not (state := verify(owner, node, "state", packet)):
            return
        if state.get("ownerReleased") is True:
            self.storage.finish_pairing_release(node)
        elif state.get("online") is True and state.get("ownerRelease") is True and state.get("pump") is False:
            self.send_pairing_release(node, owner, packet["boot"], state.get("commandSeq"))

    def local_message(self, client, userdata, message):
        parts = message.topic.split("/")
        if (len(parts) != 3 or parts[0] != "smartplant"
                or parts[2] not in {"pair", "state", "telemetry"} or message.retain):
            return
        _, node, stream = parts
        packet = read_object(message.payload)
        if not NODE.fullmatch(node) or not packet:
            return
        ts = timestamp()
        with self.lock:
            if client is not self.local:
                return
            if stream == "pair":
                offer = packet.get("offer")
                if (isinstance(offer, str) and NONCE.fullmatch(offer) and packet.get("nodeId") == node
                        and not self.storage.paired(node)):
                    self.offers[node] = (offer, monotonic() + PAIR_OFFER_FRESH_SECONDS)
                return
            values = self.authenticated_values(node, stream, packet)
            if not values:
                if stream == "state":
                    self.handle_pairing_release(node, packet)
                return
            entry = self.nodes.setdefault(node, {})
            boot, sequence = packet["boot"], packet["seq"]
            if entry.get("boot") != boot:
                if stream != "state" or values.get("online") is not True or boot in entry.get("past_boots", ()):
                    return
                if entry.get("boot"):
                    entry.setdefault("past_boots", set()).add(entry["boot"])
                entry.update(boot=boot, stream_seq={}, command_seq=0)
                if node in self.pending:
                    self.pending[node].done.set()
            last = entry.setdefault("stream_seq", {})
            if sequence <= last.get(stream, 0):
                return
            last[stream] = sequence
            if stream == "state":
                if values.get("online") is True:
                    self.record_state(node, entry, values, ts)
            else:
                self.record_telemetry(node, entry, values, ts)

    def record_state(self, node, entry, values, ts):
        previous = entry.get("state") or {}
        entry["state"] = {key: values[key] for key in (
            "pump", "mode", "phase", "available", "version", "lanIp", "untimedPump", "gatewayAccess",
            "aiPaused", "configRevision", "waterTrigger"
        ) if key in values}
        for key, kind in (("pump", "pump"), ("mode", "mode"), ("aiPaused", "ai_pause")):
            current = entry["state"].get(key)
            if key in previous and current is not None and current != previous[key]:
                self.storage.record_operation(node, ts, kind, current, self.cloud_target)
        trigger = entry["state"].get("waterTrigger")
        if ("pump" in previous and trigger in {"manual", "dry", "forecast"}
                and entry["state"].get("pump") is True
                and (not previous["pump"] or previous.get("waterTrigger") != trigger)):
            self.storage.record_operation(node, ts, "water_trigger", trigger, self.cloud_target)
        entry["live"] = monotonic()
        entry["owner_release"] = values.get("ownerRelease") is True
        ack = values.get("commandSeq")
        if type(ack) is int and 0 <= ack <= MAX_SEQUENCE:
            entry["command_seq"] = max(entry.get("command_seq", 0), ack)
            pending = self.pending.get(node)
            if pending and not pending.done.is_set() and ack == pending.sequence:
                pending.result = values.get("commandResult", "rejected")
                pending.done.set()
        if values.get("factoryReset") is True:
            self.storage.forget_pairing(node)
            self.positions.pop(node, None)
            self.nodes.pop(node, None)
            self.report_cloud_settings(node, {"reportedConfig": {}, "configSync": {"status": "factory_reset"}})
            self.sync(node, {"online": False, "pump": False, "pumpActive": 0}, ts)
            self.offline(node, publish_state=False)
            return
        revision, settings = values.get("configRevision"), values.get("settings")
        if isinstance(revision, str) and REVISION.fullmatch(revision) and isinstance(settings, dict):
            self.storage.update_settings(node, revision, settings)
            self.schedule_settings(node)
        cloud_state = {key: value for key, value in entry["state"].items()
                       if key not in {"lanIp", "gatewayAccess"}}
        if type(cloud_state.get("pump")) is bool:
            cloud_state["pumpActive"] = int(cloud_state["pump"])
        self.sync(node, {"online": True, "node_last_seen": ts, **cloud_state}, ts)
        if isinstance(revision, str) and isinstance(settings, dict):
            self.report_cloud_settings(node, {"reportedConfig": {"revision": revision, "settings": settings}})

    def record_telemetry(self, node, entry, values, ts):
        self.record_board_ota(node, entry, values, ts)
        if not any(key in values for key in ("temperature", "humidity", "soil")):
            return
        reading, disturbed, health, thresholds = decode_telemetry(values, ts, entry.get("state", {}).get("phase"))
        entry.update(reading=reading, live=monotonic())
        self.storage.add_sample(node, ts, reading, disturbed, self.cloud_target)
        result = self.detector.update(node, ts)
        if result:
            entry["ai"] = self.storage.last_result(node)
            self.storage.record_operation(node, entry["ai"]["ts"], "ai_status", result["status"], self.cloud_target)
            if result["anomaly_score"] is not None:
                self.storage.record_operation(node, entry["ai"]["ts"], "ai_score",
                                              result["anomaly_score"], self.cloud_target)
        extra = {"anomalyScore": result["anomaly_score"], "anomaly": result["is_anomaly"]} if result else {}
        dry_alarm = soil_alarm(entry, int(monotonic() * 1000), reading["soil"], health, thresholds, disturbed)
        node_health = entry.setdefault("health", {})
        node_health.update(health)
        self.evaluate_ai(node, entry, result)
        if dry_alarm is not None:
            node_health["soil_alarm"] = dry_alarm
        core_values = extra | health | thresholds
        forecast_age = values.get("forecastAgeMs")
        if reading["forecast"] is not None and type(forecast_age) is int and 0 <= forecast_age <= FORECAST_MAX_AGE_MS:
            core_values["forecast_issued_at"] = ts - forecast_age
        if result and result["status"] == "scored":
            core_values["anomalyThreshold"] = self.detector.model.threshold
        soil_status = node_health.get("soil_alarm")
        core_values.update(online=True, node_last_seen=ts, soil_pct=reading["soil"],
                           anomaly_detected=extra.get("anomaly"))
        if soil_status is not None and entry.get("cloud_soil_alarm") is not soil_status:
            core_values.update(soil_alarm=soil_status, soil=reading["soil"])
        if self.sync(node, core_values, ts):
            if "soil_alarm" in core_values:
                entry["cloud_soil_alarm"] = soil_status

    def report_ota(self, node, state, source, ts=None, **details):
        with self.lock:
            previous_ts, previous = self.storage.last_ota(node)
            values = {"ota_state": state, "ota_source": source, **details}
            if source == "board" and values == previous and "ota_attempt" in values:
                return
            self.storage.record_operation(node, max(ts or timestamp(), previous_ts + 1), "ota",
                                          values, self.cloud_target)
            if self.core and self.core.is_connected() and self.storage.paired(node):
                if node in self.announced or self.sync(node, {}, timestamp()):
                    self.cloud_history.schedule(self.core, self.cloud_target, node)

    def record_board_ota(self, node, entry, values, ts):
        report = board_report(values, entry.get("state", {}).get("version"))
        if report is None:
            entry.pop("board_ota", None)
            return
        if report == entry.get("board_ota"):
            return
        entry["board_ota"] = report
        state, via_gateway, details = report
        if not via_gateway and node not in self.updating:
            self.report_ota(node, state, "board", ts, **details)

    def online(self, entry):
        return bool(self.local.is_connected() and "live" in entry and monotonic() - entry["live"] <= STALE_SECONDS)

    def gateway_address(self, node):
        with self.lock:
            entry = self.nodes.get(node, {})
            state = entry.get("state", {})
            if self.online(entry):
                return state.get("lanIp")
        return None

    def snapshot_state(self, node):
        with self.lock:
            return dict(self.nodes.get(node, {}).get("state", {}))

    def snapshot(self):
        with self.lock:
            self.expire_nodes()
            return [
                {"id": node, "online": self.online(entry), "state": entry.get("state"),
                 "reading": entry.get("reading"), "health": entry.get("health", {}),
                 "ai": entry.get("ai"),
                 "position": asdict(self.positions[node]) if node in self.positions else None}
                for node, entry in sorted(self.nodes.items()) if self.storage.paired(node)
            ]

    def expire_nodes(self):
        with self.lock:
            for node in tuple(self.announced):
                if not self.online(self.nodes.get(node, {})):
                    self.offline(node)

    def send(self, node, payload):
        payload = command_payload(payload)
        return self.send_signed(node, payload)

    def factory_reset(self, node, payload):
        if payload != {"confirm": True} or payload.get("confirm") is not True:
            raise ValueError("Cần xác nhận khôi phục cài đặt gốc.")
        return self.send_signed(node, {"factoryReset": True})

    def send_signed(self, node, payload, *, settings_request=None):
        pending = None
        try:
            with self.lock:
                if settings_request is not None:
                    current = self.storage.staged_settings(node)
                    if not current or current["request_id"] != settings_request or current["status"] != "pending":
                        return {"ok": False, "message": "Yêu cầu cấu hình đã được thay thế."}
                if node in self.updating and (payload.get("factoryReset") is True or payload.get("pump") is True):
                    return {"ok": False, "message": "Chậu đang cập nhật firmware."}
                entry = self.nodes.get(node, {})
                if not self.online(entry):
                    return {"ok": False, "message": "Node đang ngoại tuyến."}
                if node in self.pending:
                    return {"ok": False, "message": "Node đang xử lý lệnh trước."}
                if payload.get("pump") is True and entry.get("state", {}).get("pump") is True:
                    return {"ok": False, "message": "Bơm đang chạy. Hãy tắt bơm trước khi đặt cách tưới khác."}
                owner = self.storage.paired(node)
                if not owner or node in self.claims or not entry.get("boot"):
                    return {"ok": False, "message": "Node chưa hoàn tất ghép nối."}
                sequence = entry.get("command_seq", 0) + 1
                if sequence > MAX_SEQUENCE:
                    return {"ok": False, "message": "Cần kết nối lại node để mở phiên lệnh mới."}
                packet = signed_command(owner[0], node, entry["boot"], sequence, payload)
                pending = self.pending[node] = Command(sequence)
                entry["command_seq"] = sequence
                info = self.local.publish(f"smartplant/{node}/cmd", packet, qos=1, retain=False)
            if info.rc == mqtt.MQTT_ERR_SUCCESS and pending.done.wait(COMMAND_TIMEOUT):
                if pending.result == "applied":
                    return {"ok": True, "status": "applied"}
                if pending.result in {"conflict", "rejected"}:
                    message = "Board đã thay đổi cấu hình." if pending.result == "conflict" else "Board từ chối lệnh."
                    return {"ok": False, "status": pending.result, "message": message}
            return {"ok": False, "message": "Chưa nhận được xác nhận từ board."}
        finally:
            if pending is not None:
                with self.lock:
                    self.pending.pop(node, None)

    def stage_settings(self, node, payload, cloud_id=None):
        if not isinstance(payload, dict):
            raise ValueError("Thiếu thông tin cấu hình.")
        base = payload.get("base")
        changes = config_patch(payload.get("settings"))
        with self.lock:
            owner = self.storage.paired(node)
            if not owner or not owner[1] or not isinstance(base, str) or not REVISION.fullmatch(base):
                raise ValueError("Tải cấu hình mới nhất của chậu trước khi lưu.")
            next_config = owner[2] | changes
            dry, wet = next_config.get("dryThreshold"), next_config.get("wetThreshold")
            if type(dry) is not int or type(wet) is not int:
                raise ValueError("Chờ board gửi đủ cấu hình trước khi lưu.")
            if dry >= wet:
                raise ValueError("Ngưỡng khô phải thấp hơn ngưỡng ẩm.")
            status = "pending"
            if owner[1] != base:
                if not cloud_id:
                    raise ValueError("Tải cấu hình mới nhất của chậu trước khi lưu.")
                status = "conflict"
            request_id = cloud_id or uuid4().hex
            if not self.storage.stage_settings(node, request_id, base, changes,
                                               self.cloud_target if cloud_id else None, status):
                return {"ok": True, "status": "duplicate", "requestId": request_id}
            self.report_cloud_settings(node, {"configSync": {"id": request_id, "status": status}})
            self.schedule_settings(node)
            return {"ok": True, "status": status, "requestId": request_id}

    def schedule_settings(self, node):
        if node in self.settings_jobs or node in self.pending or not self.online(self.nodes.get(node, {})):
            return
        queued = self.storage.staged_settings(node)
        if queued and queued["status"] == "pending":
            self.settings_jobs.add(node)
            self.node_worker.submit(self.apply_settings, node, queued)

    def apply_settings(self, node, queued):
        try:
            active = self.storage.staged_settings(node)
            if not active or active["request_id"] != queued["request_id"]:
                return
            owner = self.storage.paired(node)
            if not owner:
                return
            changes = queued["changes"]
            current = owner[2]
            already_applied = all(
                all(current.get(field, {}).get(key) == value.upper() for key, value in wanted.items())
                if field == "colors" else current.get(field) == wanted
                for field, wanted in changes.items()
            )
            if already_applied:
                status = "applied"
            elif owner[1] != queued["base"]:
                status = "conflict"
            else:
                result = self.send_signed(node, {"settings": changes, "base": queued["base"]},
                                          settings_request=queued["request_id"])
                status = result.get("status")
            if status and self.storage.finish_settings(node, queued["request_id"], status):
                self.report_cloud_settings(node, {"configSync": {"id": queued["request_id"], "status": status}})
        finally:
            with self.lock:
                self.settings_jobs.discard(node)

    def evaluate_ai(self, node, entry, result):
        air_ok = entry.get("health", {}).get("dht_valid") is True
        if result:
            score = result.get("is_anomaly")
            if score is True:
                entry["ai_window"] = 0
                if entry.get("state", {}).get("mode") in {"auto", "ai"}:
                    entry["ai_action"] = True
                else:
                    entry.pop("ai_action", None)
            elif score is False and air_ok:
                window = entry["ai"]["ts"]
                previous_window = entry.get("ai_normal_at")
                contiguous = previous_window is not None and window - previous_window == BUCKET_MS
                entry["ai_window"] = (entry.get("ai_window", 0) if contiguous else 0) + 1
                entry["ai_normal_at"] = window
                if not contiguous and entry.get("ai_action") is False:
                    entry.pop("ai_action")
                if entry["ai_window"] >= AI_RECOVERY_WINDOWS:
                    entry["ai_action"] = False
            else:
                entry["ai_window"] = 0
                if entry.get("ai_action") is False:
                    entry.pop("ai_action")
        if not air_ok:
            entry["ai_window"] = 0
            if entry.get("ai_action") is False:
                entry.pop("ai_action")
        target = entry.get("ai_action")
        state = entry.get("state", {})
        if target is not None and state.get("aiPaused") == target:
            entry.pop("ai_action")
        elif (target is not None and node not in self.ai_jobs and node not in self.pending
              and (target is False or state.get("mode") in {"auto", "ai"})):
            self.ai_jobs.add(node)
            self.node_worker.submit(self.send_ai_pause, node, target)

    def send_ai_pause(self, node, target):
        try:
            with self.lock:
                entry = self.nodes.get(node, {})
                if entry.get("ai_action") is not target:
                    return
                if target is False and entry.get("health", {}).get("dht_valid") is not True:
                    return
            self.send_signed(node, {"aiPause": target})
        finally:
            with self.lock:
                self.ai_jobs.discard(node)

    def core_message(self, client, userdata, message):
        if client is not self.core or message.retain:
            return
        request = read_object(message.payload)
        if message.topic in {"v1/gateway/attributes", "v1/gateway/attributes/response"}:
            accept_settings(self, request)
            return
        if message.dup:
            return
        if message.topic.startswith(CORE_RPC_REQUEST):
            request_id = message.topic.removeprefix(CORE_RPC_REQUEST)
            if not request_id.isascii() or not request_id.isdecimal():
                return
            if self.rpc_slots.acquire(blocking=False):
                job = self.worker.submit(self.handle_management_rpc, client, request_id, request)
                job.add_done_callback(lambda _: self.rpc_slots.release())
            else:
                client.publish(CORE_RPC_RESPONSE + request_id,
                               json.dumps({"ok": False, "message": "Gateway đang xử lý nhiều lệnh."}), qos=1)
            return
        node, data = request.get("device"), request.get("data")
        if not isinstance(node, str) or not NODE.fullmatch(node) or not isinstance(data, dict):
            return
        if type(data.get("id")) is not int:
            return
        if self.rpc_slots.acquire(blocking=False):
            job = self.worker.submit(self.handle_rpc, client, node, data)
            job.add_done_callback(lambda _: self.rpc_slots.release())
        else:
            self.reply_rpc(client, node, data["id"], {"ok": False, "message": "Gateway đang xử lý nhiều lệnh."})

    def handle_rpc(self, client, node, data):
        if client is not self.core:
            return
        try:
            result = dispatch_rpc(self, client, node, data.get("method"), data.get("params"))
        except ValueError as error:
            result = {"ok": False, "message": str(error)}
        self.reply_rpc(client, node, data["id"], result)

    def handle_management_rpc(self, client, request_id, data):
        if client is not self.core:
            return
        try:
            result = dispatch_management(self, data.get("method"), data.get("params"))
        except ValueError as error:
            result = {"ok": False, "message": str(error)}
        client.publish(CORE_RPC_RESPONSE + request_id, json.dumps(result), qos=1)

    def reply_rpc(self, client, node, request_id, result):
        client.publish("v1/gateway/rpc", json.dumps({"device": node, "id": request_id, "data": result}), qos=1)
