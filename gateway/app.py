import argparse
from pathlib import Path
from threading import Lock, Thread
from time import sleep
import tomllib
from urllib.parse import urlsplit

from flask import Flask, abort, request
from waitress import serve

from anomaly import Detector
from connections import register_connections
from monitoring import register_monitoring
from maintenance import Maintenance, register_updates
from mqtt_service import Gateway
from node_routes import register_nodes
from storage import Storage

HERE = Path(__file__).resolve().parent
NODE_SWEEP_SECONDS = 5


def sweep_nodes(gateway):
    while True:
        sleep(NODE_SWEEP_SECONDS)
        gateway.expire_nodes()


def require_mutation():
    origin = request.headers.get("Origin")
    if request.headers.get("X-SmartPlant") != "1":
        abort(403)
    if origin is not None:
        try:
            source = urlsplit(origin)
        except ValueError:
            abort(403)
        if source.scheme != request.scheme or source.netloc != request.host:
            abort(403)


def create_app(config, data_path, config_path=None):
    config = dict(config)
    config_lock = Lock()
    store = Storage(data_path)
    gateway = Gateway(store, Detector(store), config["mqtt"], config.get("coreiot", {}))
    maintenance = Maintenance(gateway, config, config_lock)
    gateway.start_ota = maintenance.start_cloud_update

    app = Flask(__name__, static_folder="web", static_url_path="/web")
    app.config.update(TRUSTED_HOSTS=["127.0.0.1", "localhost"], MAX_CONTENT_LENGTH=2048)
    app.extensions["smartplant_gateway"] = gateway

    register_connections(app, gateway, config, config_path, config_lock, require_mutation)
    register_monitoring(app, store)
    register_nodes(app, gateway, maintenance, require_mutation)
    register_updates(app, maintenance, require_mutation)

    @app.after_request
    def no_cache(response):
        if request.path.startswith("/api/"):
            response.headers["Cache-Control"] = "no-store"
        return response

    @app.get("/")
    def dashboard():
        return app.send_static_file("index.html")

    return app


def main():
    parser = argparse.ArgumentParser(description="SmartPlant Gateway")
    parser.add_argument("--config", type=Path, default=HERE / "config.toml")
    parser.add_argument("--db", type=Path, default=HERE / "data/smartplant.sqlite3")
    args = parser.parse_args()
    config_path = args.config if args.config.exists() else HERE / "config.example.toml"
    with config_path.open("rb") as file:
        config = tomllib.load(file)
    port = config["web"]["port"]
    app = create_app(config, args.db, args.config)
    Thread(target=sweep_nodes, args=(app.extensions["smartplant_gateway"],), daemon=True, name="node-liveness").start()
    print(f"SmartPlant Gateway • http://127.0.0.1:{port}", flush=True)
    serve(app, host="127.0.0.1", port=port, threads=8)


if __name__ == "__main__":
    main()
