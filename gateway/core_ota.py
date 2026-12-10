from dataclasses import dataclass
from hashlib import sha256
from http.client import HTTPSConnection, HTTPException
import json
import re
from urllib.parse import quote, urlencode

from node_admin import MAX_IMAGE, NodeError


SHARED_KEYS = ("fw_title", "fw_version", "fw_checksum", "fw_checksum_algorithm", "fw_size")


@dataclass(frozen=True)
class Package:
    title: str
    version: str
    checksum: str
    size: int


class CoreOta:
    def __init__(self, settings):
        self.host = settings.get("host", "")
        token = settings.get("token", "")
        if not token or not re.fullmatch(r"[A-Za-z0-9.-]+", self.host):
            raise NodeError("Lưu host Core IoT và token Gateway trước khi tải gói.")
        self.base_path = "/api/v1/" + quote(token, safe="")

    def get(self, resource, params, limit, purpose, timeout):
        conn = HTTPSConnection(self.host, timeout=timeout)
        try:
            conn.request("GET", f"{self.base_path}/{resource}?{urlencode(params)}")
            response = conn.getresponse()
            if response.status == 401 or response.status == 403:
                raise NodeError("Core IoT từ chối token của Gateway.")
            if response.status != 200:
                raise NodeError(f"Core IoT không trả về {purpose} (HTTP {response.status}).")
            data = response.read(limit + 1)
            if len(data) > limit:
                raise NodeError(f"{purpose.capitalize()} vượt kích thước cho phép.")
            return data
        except (HTTPException, OSError, ValueError):
            raise NodeError(f"Không lấy được {purpose} từ Core IoT qua HTTPS.") from None
        finally:
            conn.close()

    def package(self):
        data = self.get("attributes", {"sharedKeys": ",".join(SHARED_KEYS)}, 8192, "thông tin gói", 8)
        try:
            values = json.loads(data)
            shared = values.get("shared") if isinstance(values, dict) else None
        except ValueError:
            shared = None
        if not isinstance(shared, dict):
            raise NodeError("Thiết bị Gateway chưa được gán firmware trên Core IoT.")
        title, version, checksum, algorithm, size = (shared.get(key) for key in SHARED_KEYS)
        if not all(isinstance(value, str) and value for value in (title, version, checksum, algorithm)):
            raise NodeError("Gán gói firmware có checksum cho thiết bị Gateway trên Core IoT.")
        if algorithm.upper().replace("-", "") != "SHA256" or not re.fullmatch(r"[a-fA-F0-9]{64}", checksum):
            raise NodeError("Gói firmware Core IoT cần checksum SHA-256.")
        if type(size) is not int or not 24 <= size <= MAX_IMAGE:
            raise NodeError("Kích thước gói Core IoT không phù hợp với phân vùng OTA.")
        return Package(title, version, checksum.lower(), size)

    def download(self, package):
        image = self.get("firmware", {"title": package.title, "version": package.version},
                         package.size, "firmware", 15)
        if len(image) != package.size or sha256(image).hexdigest() != package.checksum:
            raise NodeError("Checksum hoặc kích thước gói tải từ Core IoT không khớp.")
        return image
