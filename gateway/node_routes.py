from flask import abort, jsonify, request

from garden import GARDEN_LIMITS, Position
from mqtt_protocol import LOCAL_MAX_SECONDS, NODE
from node_admin import NodeError


def register_nodes(app, gateway, maintenance, require_mutation):
    @app.get("/api/pairing")
    def pairing_offers():
        return jsonify(nodes=gateway.pairing_offers())

    @app.post("/api/pairing/<node>")
    def pair_node(node):
        require_mutation()
        if not NODE.fullmatch(node):
            abort(404)
        body = request.get_json()
        try:
            position = Position.parse(body.get("position") if isinstance(body, dict) else None)
            gateway.pair(node, body.get("code"), position)
        except ValueError as error:
            return jsonify(ok=False, message=str(error)), 422
        return jsonify(ok=True)

    @app.post("/api/nodes/<node>/position")
    def node_position(node):
        require_mutation()
        if not NODE.fullmatch(node):
            abort(404)
        try:
            gateway.set_position(node, Position.parse(request.get_json()))
        except ValueError as error:
            return jsonify(ok=False, message=str(error)), 422
        return jsonify(ok=True)

    @app.post("/api/nodes/<node>/detach")
    def detach_node(node):
        require_mutation()
        if not NODE.fullmatch(node):
            abort(404)
        body = request.get_json()
        try:
            gateway.detach_plant(node, body.get("confirm") if isinstance(body, dict) else None)
        except ValueError as error:
            return jsonify(ok=False, message=str(error)), 409
        return jsonify(ok=True)

    @app.route("/api/nodes/<node>/settings", methods=["GET", "POST"])
    def node_settings(node):
        if not NODE.fullmatch(node):
            abort(404)
        owner = gateway.storage.paired(node)
        if not owner:
            abort(404)
        if request.method == "GET":
            return jsonify(revision=owner[1], settings=owner[2], pending=gateway.storage.staged_settings(node))
        require_mutation()
        try:
            return jsonify(gateway.stage_settings(node, request.get_json())), 202
        except ValueError as error:
            return jsonify(ok=False, message=str(error)), 422

    @app.post("/api/nodes/<node>/resume")
    def resume(node):
        require_mutation()
        if not NODE.fullmatch(node):
            abort(404)
        result = gateway.send_signed(node, {"aiPause": False, "manualResume": True})
        return jsonify(result), 200 if result["ok"] else 409

    @app.post("/api/nodes/<node>/reset")
    def factory_reset(node):
        require_mutation()
        if not NODE.fullmatch(node):
            abort(404)
        try:
            result = gateway.factory_reset(node, request.get_json())
        except ValueError as error:
            return jsonify(ok=False, message=str(error)), 422
        return jsonify(result), 202 if result["ok"] else 409

    @app.get("/api/nodes")
    def nodes():
        return jsonify(
            nodes=gateway.snapshot(), mqtt=gateway.local.is_connected(),
            coreiot=gateway.core.is_connected() if gateway.core else None,
            timedPumpMaxSeconds=LOCAL_MAX_SECONDS,
            gardenLimits=GARDEN_LIMITS,
        )

    @app.post("/api/nodes/<node>/command")
    def command(node):
        if not NODE.fullmatch(node):
            abort(404)
        require_mutation()
        try:
            result = gateway.send(node, request.get_json())
        except ValueError as error:
            return jsonify(ok=False, message=str(error)), 400
        return jsonify(result), 200 if result["ok"] else 409

    @app.post("/api/nodes/<node>/manage")
    def manage(node):
        if not NODE.fullmatch(node):
            abort(404)
        require_mutation()
        payload = request.get_json()
        if not isinstance(payload, dict):
            abort(400)
        if not maintenance.update_lock.acquire(blocking=False):
            return jsonify(message="Gateway đang thực hiện một thao tác bảo trì."), 409
        try:
            target = maintenance.connect_node(node, payload.get("address"), payload.get("password"))
            op = payload.get("operation")
            result = target.read() if op == "read" else target.change(op, payload.get("values"))
            return jsonify(result)
        except NodeError as error:
            return jsonify(message=str(error)), 422
        finally:
            maintenance.update_lock.release()

