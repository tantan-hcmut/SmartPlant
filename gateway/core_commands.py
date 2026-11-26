from uuid import UUID

from garden import GARDEN_LIMITS, Position
from mqtt_protocol import NODE, read_object


def desired_settings(request):
    node = request.get("device")
    if not isinstance(node, str) or not NODE.fullmatch(node):
        return None
    data = request.get("data") or request.get("values") or request.get("value")
    if isinstance(data, str):
        data = read_object(data)
    if not isinstance(data, dict):
        return None
    if isinstance(data.get("shared"), dict):
        data = data["shared"]
    data = data.get("desiredConfig", data)
    if isinstance(data, str):
        data = read_object(data)
    if not isinstance(data, dict) or not isinstance(data.get("id"), str):
        return None
    return node, data


def accept_settings(gateway, request):
    desired = desired_settings(request)
    if desired is None:
        return
    node, data = desired
    try:
        gateway.stage_settings(node, data, UUID(data["id"]).hex)
    except (ValueError, KeyError):
        gateway.report_cloud_settings(node, {"configSync": {"id": data["id"], "status": "rejected"}})


def dispatch_management(gateway, method, params):
    if method == "getPairingOffers" and params == {}:
        return {"ok": True, "nodes": gateway.pairing_offers(), "limits": GARDEN_LIMITS}
    if not isinstance(params, dict) or not isinstance(params.get("node"), str) or not NODE.fullmatch(params["node"]):
        raise ValueError("Chọn một chậu SmartPlant hợp lệ.")
    node = params["node"]
    if method == "getPlantPosition" and set(params) == {"node"}:
        return {"ok": True, "position": gateway.plant_position(node), "limits": GARDEN_LIMITS}
    if method == "pairPlant" and set(params) == {"node", "code", "position"}:
        gateway.pair(node, params["code"], Position.parse(params["position"]))
    elif method == "setPlantPosition" and set(params) == {"node", "position"}:
        gateway.set_position(node, Position.parse(params["position"]))
    elif method == "detachPlant" and set(params) == {"node", "confirm"}:
        gateway.detach_plant(node, params["confirm"])
    else:
        raise ValueError("Thao tác quản lý chậu không hợp lệ.")
    return {"ok": True}


def dispatch_rpc(gateway, client, node, method, params):
    if method == "setPump" and isinstance(params, dict):
        return gateway.send(node, params)
    if method == "setMode" and isinstance(params, str):
        owner = gateway.storage.paired(node)
        return gateway.stage_settings(node, {"base": owner[1] if owner else None, "settings": {"mode": params}})
    if method == "setSettings":
        return gateway.stage_settings(node, params)
    if method == "getSettings" and params == {}:
        owner = gateway.storage.paired(node)
        if not owner:
            return {"ok": False}
        return {"ok": True, "revision": owner[1], "settings": owner[2], "pending": gateway.storage.staged_settings(node)}
    if method == "resumeWatering" and params == {}:
        return gateway.send_signed(node, {"aiPause": False, "manualResume": True})
    if method == "factoryReset":
        return gateway.factory_reset(node, params)
    if method == "startOta" and gateway.start_ota and params == {}:
        return gateway.start_ota(node, client)
    if method == "startFleetOta" and gateway.start_ota and isinstance(params, dict) and set(params) == {"nodes", "checksum"}:
        return gateway.start_ota(node, client, params)
    raise ValueError("RPC không hỗ trợ.")
