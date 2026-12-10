import json
import re
from time import time_ns


NODE = re.compile(r"SP-[0-9A-F]{6}")
MODES = {"manual", "auto", "ai"}
LOCAL_MAX_SECONDS = 60
COMMAND_TIMEOUT = 5
MAX_MESSAGE_BYTES = 8192


def timestamp():
    return time_ns() // 1_000_000


def read_object(payload):
    if len(payload) > MAX_MESSAGE_BYTES:
        return {}
    try:
        data = json.loads(payload)
    except (ValueError, RecursionError):
        return {}
    return data if isinstance(data, dict) else {}


def command_payload(data):
    if not isinstance(data, dict):
        raise ValueError("Lệnh không hợp lệ.")
    if set(data) == {"mode"} and isinstance(data["mode"], str) and data["mode"] in MODES:
        return data
    if data == {"pump": False} and data["pump"] is False:
        return data
    seconds = data.get("seconds")
    if (set(data) == {"pump", "seconds"} and data["pump"] is True and
            type(seconds) is int and 0 <= seconds <= LOCAL_MAX_SECONDS):
        return data
    raise ValueError("Chọn chế độ, tưới tự bật/tắt hoặc thời lượng từ 1 đến 60 giây.")


