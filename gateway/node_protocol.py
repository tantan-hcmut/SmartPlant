import hmac
import json
import re


PAIR_CODE = re.compile(r"[2-9A-HJ-NP-Z]{16}")
NONCE = re.compile(r"[0-9a-f]{32}")
REVISION = re.compile(r"[0-9a-f]{16}")
MAX_BOARD_PAYLOAD = 1152
MAX_SEQUENCE = (1 << 32) - 1

CONFIG_FIELDS = {
    "mode", "dryThreshold", "wetThreshold", "waterSeconds", "soakSeconds",
    "manualSeconds", "singleLed", "rgbLed", "rgbBrightness", "colors",
}


def signature(key, text):
    return hmac.digest(key, text.encode(), "sha256").hex()


def claim_key(node, offer, code):
    normalized = code.upper().replace(" ", "") if isinstance(code, str) else ""
    if not PAIR_CODE.fullmatch(normalized):
        raise ValueError("Nhập đủ 16 ký tự trên LCD.")
    return hmac.digest(normalized.encode(), f"smartplant-pair\n{node}\n{offer}".encode(), "sha256")


def signed_command(key, node, boot, sequence, payload):
    raw = json.dumps(payload, ensure_ascii=True, separators=(",", ":"))
    mac = signature(key, f"cmd\n{node}\n{boot}\n{sequence}\n{raw}")
    packet = json.dumps(dict(boot=boot, seq=sequence, body=raw, mac=mac), separators=(",", ":"))
    if len(packet) >= MAX_BOARD_PAYLOAD:
        raise ValueError("Cấu hình vượt kích thước hỗ trợ của board.")
    return packet


def verify(key, node, stream, packet):
    boot, seq, body, mac = (packet.get(field) for field in ("boot", "seq", "body", "mac"))
    if (not isinstance(boot, str) or not NONCE.fullmatch(boot) or type(seq) is not int or not 0 < seq <= MAX_SEQUENCE
            or not isinstance(body, str) or not isinstance(mac, str) or not mac.isascii()):
        return None
    try:
        if not hmac.compare_digest(mac, signature(key, f"{stream}\n{node}\n{boot}\n{seq}\n{body}")):
            return None
        values = json.loads(body)
    except ValueError:
        return None
    if isinstance(values, dict) and values.get("nodeId") == node:
        return values
    return None


def config_patch(values):
    if not isinstance(values, dict) or not values or values.keys() - CONFIG_FIELDS:
        raise ValueError("Chọn các thông số tưới hoặc đèn cần lưu.")
    for field, val in values.items():
        if field == "mode":
            valid = isinstance(val, str) and val in {"manual", "auto", "ai"}
        elif field in {"singleLed", "rgbLed"}:
            valid = type(val) is bool
        elif field == "colors":
            valid = (isinstance(val, dict) and bool(val)
                     and all(k in {"healthy", "needsWater", "pumping", "fault", "otaPreparing", "otaReceiving",
                                   "otaVerifying", "otaSuccess", "otaFailure"}
                             and isinstance(v, str) and re.fullmatch(r"#[0-9a-fA-F]{6}", v) for k, v in val.items()))
        else:
            bounds = {"dryThreshold": (0, 99), "wetThreshold": (1, 100), "rgbBrightness": (0, 100),
                      "waterSeconds": (1, 60), "manualSeconds": (1, 60), "soakSeconds": (5, 3600)}
            low, high = bounds[field]
            valid = type(val) is int and low <= val <= high
        if not valid:
            raise ValueError(f"Giá trị không hợp lệ: {field}.")
    return values
