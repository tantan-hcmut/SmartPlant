import base64
import hmac
from http.client import HTTPConnection, HTTPException
from ipaddress import IPv4Address, IPv4Network
import json
import re
from secrets import token_hex
from time import monotonic, sleep

LAN_RANGES = tuple(map(IPv4Network, ("10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16")))
AP_ADDRESS = "192.168.4.1"
GATEWAY_CONTEXT = "SmartPlant Gateway v1:"
MAX_IMAGE = 6_553_600
MAX_RESPONSE = 24_576
NODE_HTTP_TIMEOUT = 5
OTA_UPLOAD_TIMEOUT = 180
OTA_RECONNECT_TIMEOUT = 90
OTA_POLL_INTERVAL = 2
OTA_ACTIVE_STAGES = {"preparing", "receiving", "verifying", "rebooting"}
OPERATIONS = {"settings", "pump", "wifi", "mqtt", "reboot"}


class NodeError(Exception):
    pass


class NodeTransportError(NodeError):
    pass


def set_remaining_timeout(connection, deadline):
    remaining = deadline - monotonic()
    if remaining <= 0:
        raise TimeoutError("OTA upload deadline exceeded")
    connection.settimeout(remaining)


class Device:
    def __init__(self, node, address, password=None, *, broker_password=None):
        try:
            ip = IPv4Address(address)
        except (ValueError, TypeError) as error:
            raise NodeError("Nhập địa chỉ IPv4 LAN hoặc IP Wi-Fi cài đặt của node.") from error
        if not any(ip in network for network in LAN_RANGES):
            raise NodeError("Địa chỉ node phải nằm trong mạng nội bộ.")
        self.address = str(ip)
        self.node = node
        self.headers = {"X-SmartPlant": "1"}
        if isinstance(password, str) and 1 <= len(password) <= 64:
            encoded = base64.b64encode(("admin:" + password).encode()).decode("ascii")
            self.headers["Authorization"] = "Basic " + encoded
        elif password in (None, "") and isinstance(broker_password, str) and broker_password and self.address != AP_ADDRESS:
            self.headers["X-SmartPlant-Gateway"] = hmac.digest(
                broker_password.encode("utf-8"), (GATEWAY_CONTEXT + node).encode("ascii"), "sha256"
            ).hex()
        elif password not in (None, ""):
            raise NodeError("Mật khẩu không hợp lệ.")

    def request(self, name, data=None, headers=None, timeout=NODE_HTTP_TIMEOUT):
        deadline = monotonic() + timeout if name == "ota" else None
        conn = HTTPConnection(self.address, timeout=min(timeout, NODE_HTTP_TIMEOUT) if deadline is not None else timeout)
        try:
            if deadline is not None:
                conn.connect()
                set_remaining_timeout(conn.sock, deadline)
            conn.request("GET" if data is None else "POST", "/api/" + name, data, self.headers | (headers or {}))
            if deadline is not None:
                set_remaining_timeout(conn.sock, deadline)
            response = conn.getresponse()
            raw = response.read(MAX_RESPONSE + 1)
            if response.status == 401:
                if "X-SmartPlant-Gateway" in self.headers:
                    raise NodeError("Kiểm tra mật khẩu broker của Gateway và node, hoặc dùng mật khẩu Wi-Fi cài đặt.")
                raise NodeError("Mật khẩu Wi-Fi cài đặt của node không khớp.")
            if len(raw) > MAX_RESPONSE:
                raise NodeError("Phản hồi từ node vượt giới hạn.")
            result = json.loads(raw)
            if not isinstance(result, dict):
                raise ValueError()
            if not 200 <= response.status < 300:
                field = result.get("field") or result.get("error")
                raise NodeError("Node từ chối thao tác." + (" " + str(field) if field else ""))
            return result
        except (HTTPException, OSError) as error:
            raise NodeTransportError("Không đọc được phản hồi của node. Kiểm tra mạng và IP.") from error
        except ValueError as error:
            raise NodeError("Không đọc được phản hồi của node. Kiểm tra mạng và IP.") from error
        finally:
            conn.close()

    def state(self, *, timeout=NODE_HTTP_TIMEOUT):
        state = self.request("state", timeout=timeout)
        if state.get("nodeId") != self.node:
            raise NodeError("Địa chỉ IP này không thuộc node đã chọn.")
        return state

    def read(self):
        return {"state": self.state(), "settings": self.request("settings")}

    def change(self, operation, body):
        if operation not in OPERATIONS or not isinstance(body, dict):
            raise NodeError("Thao tác không hợp lệ.")
        self.state()
        return self.request(operation, json.dumps(body).encode(), {"Content-Type": "application/json"})

    def install(self, image, expected_version=None, *, on_verifying=None):
        state = self.state()
        network = state.get("network", {})
        on_ap = self.address == AP_ADDRESS and network.get("setup")
        on_lan = network.get("wifi") and network.get("lanIp") == self.address
        if not (on_ap or on_lan):
            raise NodeError("Kết nối đến địa chỉ LAN hoặc Wi-Fi cài đặt của đúng node.")
        if state.get("water", {}).get("pump"):
            raise NodeError("Tắt bơm của node trước khi cập nhật.")
        initial_stage = state.get("ota", {}).get("stage")
        if initial_stage in OTA_ACTIVE_STAGES:
            raise NodeError("Node đang cập nhật firmware. Chờ lượt hiện tại kết thúc.")
        limit = min(MAX_IMAGE, self.request("settings").get("otaMaxBytes", 0))
        if len(image) < 24 or len(image) > limit or image[0] != 0xE9 or image[12:14] != b"\x09\x00":
            raise NodeError("Chọn tệp firmware.bin dành cho ESP32-S3, vừa phân vùng OTA.")
        old_slot = state.get("hardware", {}).get("appSlot")
        boundary = token_hex(16)
        start = (f"--{boundary}\r\nContent-Disposition: form-data; name=\"firmware\"; "
                 "filename=\"firmware.bin\"\r\nContent-Type: application/octet-stream\r\n\r\n").encode()
        end = f"\r\n--{boundary}--\r\n".encode()
        upload_confirmed = True
        headers = {"Content-Type": f"multipart/form-data; boundary={boundary}", "X-Firmware-Size": str(len(image))}
        if expected_version and re.fullmatch(r"[0-9]+\.[0-9]+\.[0-9]+", expected_version) and len(expected_version) < 12:
            headers["X-Firmware-Version"] = expected_version
        try:
            self.request("ota", start + image + end, headers, timeout=OTA_UPLOAD_TIMEOUT)
        except NodeTransportError:
            upload_confirmed = False
        if on_verifying is not None:
            on_verifying()
        return self.verify_update(old_slot, expected_version, initial_stage, upload_confirmed)

    def verify_update(self, old_slot, expected_version, initial_stage, upload_confirmed):
        last_slot = None
        deadline = monotonic() + OTA_RECONNECT_TIMEOUT
        while (remaining := deadline - monotonic()) > OTA_POLL_INTERVAL:
            sleep(OTA_POLL_INTERVAL)
            try:
                current = self.state(timeout=min(NODE_HTTP_TIMEOUT, remaining - OTA_POLL_INTERVAL))
            except NodeError:
                continue
            hardware = current.get("hardware", {})
            slot, version = hardware.get("appSlot"), current.get("version")
            stage = current.get("ota", {}).get("stage")
            last_slot = slot or last_slot
            if stage != initial_stage and stage in {"rolled_back", "failure"} and slot == old_slot and slot:
                rolled_back = stage == "rolled_back"
                message = (f"Board đã quay lui và đang chạy từ {slot}." if rolled_back else
                           "Board báo lỗi khi nạp ảnh firmware.")
                return {"verified": False, "slot": slot, "version": version, "rolled_back": rolled_back,
                        "message": message}
            if slot and old_slot and slot != old_slot and hardware.get("appConfirmed") is True:
                verified = expected_version is None or version == expected_version
                return {"verified": verified, "slot": slot, "version": version,
                        "message": ("Board đã khởi động từ phân vùng firmware mới." if verified else
                                    "Board đã khởi động nhưng phiên bản khác gói Core IoT.")}
        if last_slot and last_slot == old_slot:
            message = f"Lần phản hồi gần nhất, board vẫn chạy từ {last_slot}. Chưa xác minh được bản mới."
        elif upload_confirmed:
            message = "Board đã nhận tệp. Hết thời gian chờ xác nhận sau khởi động."
        else:
            message = "Mất phản hồi trong lúc nạp. Hết thời gian chờ xác nhận từ board."
        return {"verified": False, "unconfirmed": True, "slot": last_slot, "message": message}
