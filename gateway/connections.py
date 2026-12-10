import os

from flask import abort, jsonify, request
import tomli_w


def connection_config(kind, payload, previous):
    if not isinstance(payload, dict):
        raise ValueError("Cấu hình không hợp lệ.")
    secret_key = "password" if kind == "mqtt" else "token"
    text_keys = ("host", "username", secret_key) if kind == "mqtt" else ("host", secret_key)
    result = {}
    for key in text_keys:
        value = payload.get(key, "")
        if not isinstance(value, str) or len(value) > 512 or any(ord(c) < 32 for c in value):
            raise ValueError("Kiểm tra các trường văn bản.")
        result[key] = value if key == secret_key else value.strip()
    if not result["host"] or any(c.isspace() or c in "/?#@\\" for c in result["host"]):
        raise ValueError("Nhập host hoặc IP, không kèm giao thức.")
    port = payload.get("port")
    if type(port) is not int or not 1 <= port <= 65535:
        raise ValueError("Cổng phải từ 1 đến 65535.")
    result["port"] = port
    if kind == "coreiot":
        if type(payload.get("tls")) is not bool:
            raise ValueError("Chọn chế độ TLS.")
        result["tls"] = payload["tls"]
    identity = ("host", "port", "username") if kind == "mqtt" else ("host", "port", "tls")
    if not result[secret_key] and all(result[key] == previous.get(key) for key in identity):
        result[secret_key] = previous.get(secret_key, "")
    if kind == "coreiot" and not result["token"]:
        raise ValueError("Nhập access token của thiết bị Gateway trên Core IoT.")
    return result


def register_connections(app, gateway, config, config_path, config_lock, require_mutation):
    @app.get("/api/connections")
    def connections():
        with config_lock:
            values = {}
            for kind, secret in (("mqtt", "password"), ("coreiot", "token")):
                service = config.get(kind, {})
                public = ("host", "port", "username") if kind == "mqtt" else ("host", "port", "tls")
                values[kind] = {key: service[key] for key in public if key in service}
                values[kind]["secretSet"] = bool(service.get(secret))
            return jsonify(values)

    @app.post("/api/connections/<kind>/<action>")
    def save_connection(kind, action):
        if kind not in {"mqtt", "coreiot"} or action not in {"test", "save"}:
            abort(404)
        require_mutation()
        if action == "save" and config_path is None:
            abort(503)
        if not config_lock.acquire(blocking=False):
            return jsonify(message="Đang kiểm tra một kết nối khác."), 409
        try:
            candidate = connection_config(kind, request.get_json(), config.get(kind, {}))
            active = gateway.local if kind == "mqtt" else gateway.core
            if candidate == config.get(kind) and active and active.is_connected():
                if action == "test":
                    return jsonify(message="Máy chủ đang kết nối MQTT.")
                return jsonify(message="Đang dùng cấu hình này.",
                               secretSet=bool(candidate.get("password") or candidate.get("token")))
            gateway.check_connection(candidate)
            if action == "test":
                return jsonify(message="Máy chủ đã chấp nhận kết nối MQTT.")

            def persist():
                updated = config | {kind: candidate}
                temporary = config_path.with_suffix(".toml.tmp")
                try:
                    temporary.write_bytes(tomli_w.dumps(updated).encode("utf-8"))
                    os.replace(temporary, config_path)
                finally:
                    temporary.unlink(missing_ok=True)
                config[kind] = candidate

            gateway.replace_connection(kind, candidate, persist)
            return jsonify(message="Đã lưu. Gateway đang kết nối lại.",
                           secretSet=bool(candidate["password" if kind == "mqtt" else "token"]))
        except ValueError as error:
            return jsonify(message=str(error)), 422
        except OSError:
            return jsonify(message="Không ghi được cấu hình trên máy Gateway."), 503
        finally:
            config_lock.release()
