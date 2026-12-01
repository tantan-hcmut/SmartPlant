from dataclasses import asdict
import json
import re
from threading import Lock
from time import sleep

from flask import abort, jsonify, request

from core_ota import CoreOta
from mqtt_protocol import NODE
from node_admin import Device, MAX_IMAGE, NodeError

MAX_CLOUD_BATCH = 64
ASSIGNMENT_ATTEMPTS = 5


class Maintenance:
    def __init__(self, gateway, config, config_lock):
        self.gateway = gateway
        self.config = config
        self.config_lock = config_lock
        self.update_lock = Lock()

    def package_source(self):
        with self.config_lock:
            return CoreOta(self.config.get("coreiot", {}))

    def start_cloud_update(self, node, client, request=None):
        request = request or {}
        targets = request.get("nodes", [node])
        checksum = request.get("checksum")
        if (not isinstance(targets, list) or not 1 <= len(targets) <= MAX_CLOUD_BATCH
                or any(not isinstance(target, str) or not NODE.fullmatch(target) for target in targets)
                or len(set(targets)) != len(targets) or node not in targets):
            raise ValueError("Danh sách chậu cần cập nhật không hợp lệ.")
        if request and (not isinstance(checksum, str) or not re.fullmatch(r"[a-f0-9]{64}", checksum)):
            raise ValueError("Chọn gói firmware có SHA-256 hợp lệ.")
        if client is not self.gateway.core or not self.gateway.gateway_address(node):
            return {"ok": False, "message": "Gateway chưa liên lạc được với chậu nhận lệnh."}
        if any(not self.gateway.storage.paired(target) for target in targets):
            raise ValueError("Đợt cập nhật chỉ nhận chậu đã ghép với Gateway.")
        if not self.update_lock.acquire(blocking=False):
            return {"ok": False, "message": "Gateway đang cập nhật thiết bị."}
        try:
            source = self.package_source()
            self.gateway.worker.submit(self.run_cloud_batch, client, source, targets, checksum)
        except NodeError as error:
            self.update_lock.release()
            return {"ok": False, "message": str(error)}
        except Exception:
            self.update_lock.release()
            raise
        return {"ok": True, "message": "Gateway đã nhận lệnh cập nhật.", "total": len(targets)}

    def assigned_package(self, source, checksum):
        for attempt in range(ASSIGNMENT_ATTEMPTS):
            package = source.package()
            if checksum is None or checksum == package.checksum:
                return package
            if attempt + 1 < ASSIGNMENT_ATTEMPTS:
                sleep(1)
        raise NodeError("Gói gán cho Gateway đã thay đổi. Chọn lại gói trên dashboard.")

    def run_cloud_batch(self, client, source, targets, checksum):
        try:
            for node in targets:
                self.gateway.report_ota(node, "QUEUED", "coreiot", fw_error="")
            try:
                package = self.assigned_package(source, checksum)
                for node in targets:
                    self.gateway.report_ota(node, "DOWNLOADING", "coreiot", fw_error="")
                image = source.download(package)
            except NodeError as error:
                for node in targets:
                    self.gateway.report_ota(node, "REJECTED", "coreiot", fw_error=str(error))
                return
            for node in targets:
                address = self.gateway.gateway_address(node)
                if not address or self.gateway.snapshot_state(node).get("pump") is True:
                    self.gateway.report_ota(node, "SKIPPED", "coreiot", fw_error="Chậu ngoại tuyến hoặc đang tưới.")
                    continue
                try:
                    device = self.connect_node(node, address, None)
                    result = self.install_image(device, image, package.version, client=client, origin="coreiot")
                except NodeError as error:
                    self.gateway.report_ota(node, "REJECTED", "coreiot", fw_error=str(error))
                    continue
                self.report_install_result(client, device, result, package, origin="coreiot")
        finally:
            self.update_lock.release()

    def connect_node(self, node, address, password):
        broker_password = None
        if password in (None, "") and address and self.gateway.gateway_address(node) == address:
            with self.config_lock:
                broker_password = self.config["mqtt"].get("password")
        return Device(node, address, password, broker_password=broker_password)

    def report_ota(self, client, device, state, *, origin="gateway", **details):
        if client and client is self.gateway.core and client.is_connected():
            values = {"fw_state": state, "ota_node_id": device.node, **details}
            client.publish("v1/devices/me/telemetry", json.dumps(values), qos=1)
        self.gateway.report_ota(device.node, state, origin, **details)

    def install_image(self, device, image, expected_version=None, *, client=None, origin="gateway"):
        self.gateway.set_updating(device.node, True)
        try:
            details = {"ota_target_version": expected_version or "", "fw_error": ""}
            self.report_ota(client, device, "UPDATING", origin=origin, **details)

            def verify_after_upload():
                self.report_ota(client, device, "RESTARTING", origin=origin, **details)

            return device.install(image, expected_version, on_verifying=verify_after_upload)
        finally:
            self.gateway.set_updating(device.node, False)

    def install_core_package(self, device, checksum=None, *, source=None, client=None):
        client = client or self.gateway.core
        try:
            source = source or self.package_source()
            if device.state().get("water", {}).get("pump"):
                raise NodeError("Hãy dừng bơm trước khi cập nhật.")
            package = source.package()
            if checksum is not None and package.checksum != checksum:
                raise NodeError("Gói trên Core IoT đã thay đổi. Tải lại thông tin gói trước khi cập nhật.")
            self.report_ota(client, device, "DOWNLOADING")
            image = source.download(package)
            self.report_ota(client, device, "VERIFIED")
        except NodeError as error:
            self.report_ota(client, device, "REJECTED", fw_error=str(error))
            raise
        try:
            result = self.install_image(device, image, package.version, client=client)
        except NodeError as error:
            self.report_ota(client, device, "REJECTED", fw_error=str(error))
            raise
        self.report_install_result(client, device, result, package)
        return result | {"source": "coreiot", "package": asdict(package)}

    def report_install_result(self, client, device, result, package=None, *, origin="gateway"):
        details = {"ota_slot": result.get("slot") or ""}
        if result.get("version"):
            details["current_fw_version"] = result["version"]
        if result["verified"]:
            details["fw_error"] = ""
            if package:
                details.update(current_fw_title=package.title, current_fw_version=package.version,
                               ota_checksum=package.checksum)
            self.report_ota(client, device, "UPDATED", origin=origin, **details)
        else:
            state = "UNCONFIRMED" if result.get("unconfirmed") else "FAILED"
            details["fw_error"] = result["message"]
            if result.get("rolled_back"):
                details["ota_outcome"] = "rolled_back"
            self.report_ota(client, device, state, origin=origin, **details)


def register_updates(app, maintenance, require_mutation):
    @app.post("/api/nodes/<node>/update")
    def update(node):
        if not NODE.fullmatch(node):
            abort(404)
        require_mutation()
        request.max_content_length = MAX_IMAGE + 8192
        if not maintenance.update_lock.acquire(blocking=False):
            return jsonify(message="Gateway đang thực hiện một thao tác bảo trì."), 409
        try:
            device = maintenance.connect_node(node, request.form.get("address"), request.form.get("password"))
            if request.form.get("source") == "coreiot":
                checksum = request.form.get("checksum")
                if not checksum:
                    raise NodeError("Tải thông tin gói Core IoT trước khi cập nhật.")
                return jsonify(maintenance.install_core_package(device, checksum))
            file = request.files.get("firmware")
            if file is None or not (file.filename or "").lower().endswith(".bin"):
                raise NodeError("Chọn tệp firmware.bin.")
            client = maintenance.gateway.core
            try:
                result = maintenance.install_image(device, file.read(MAX_IMAGE + 1), client=client)
            except NodeError as error:
                maintenance.gateway.report_ota(device.node, "REJECTED", "gateway", fw_error=str(error))
                raise
            maintenance.report_install_result(client, device, result)
            return jsonify(result)
        except NodeError as error:
            return jsonify(message=str(error)), 422
        finally:
            maintenance.update_lock.release()

    @app.get("/api/ota/coreiot")
    def core_package():
        try:
            return jsonify(asdict(maintenance.package_source().package()))
        except NodeError as error:
            return jsonify(message=str(error)), 422

