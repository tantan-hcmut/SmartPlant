"""Run one or both SmartPlant training pipelines."""

import argparse
import os
import sys
from pathlib import Path
from tempfile import TemporaryDirectory

from .common import write_bytes
from .datasets.download import DATASETS, DEFAULT_DATA_DIR, prepare_datasets

DEFAULT_OUTPUT_DIR = Path(__file__).resolve().parent / "artifacts"


def _train(name: str, data_dir: Path, destination: Path) -> dict:
    if name == "tinyml":
        os.environ.setdefault("TF_CPP_MIN_LOG_LEVEL", "2")
        os.environ.setdefault("TF_NUM_INTRAOP_THREADS", "2")
        os.environ.setdefault("TF_NUM_INTEROP_THREADS", "2")
        os.environ.setdefault("TF_ENABLE_ONEDNN_OPTS", "0")
        os.environ.setdefault("KERAS_HOME", str(destination.parent / "keras"))
        os.environ["KERAS_BACKEND"] = "tensorflow"
        os.environ["CUDA_VISIBLE_DEVICES"] = "-1"
        from .tinyml.train import train
    else:
        from .gateway_ai.train import train
    return train(data_dir, destination)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--model", choices=("all", *DATASETS), default="all", help="Train both models by default.")
    args = parser.parse_args()
    selected = tuple(DATASETS) if args.model == "all" else (args.model,)
    prepare_datasets(DEFAULT_DATA_DIR, selected)

    environment = Path(sys.prefix) if sys.prefix != sys.base_prefix else None
    with TemporaryDirectory(prefix="smartplant-ai-export-", dir=environment) as temp:
        staging = Path(temp)
        failed = []
        for name in selected:
            print(f"Training {name} on CPU.", flush=True)
            quality = _train(name, DEFAULT_DATA_DIR, staging / name)["bench_quality"]
            failures = [check for check, passed in quality["checks"].items() if not passed]
            if failures:
                failed.append(f"{name}: {', '.join(failures)}")
        if failed:
            raise SystemExit("Bench criteria failed. Existing artifacts preserved.\n" + "\n".join(failed))

        for name in selected:
            destination = DEFAULT_OUTPUT_DIR / name
            # Metadata is published last to detect mixed exports.
            artifacts = sorted((staging / name).iterdir(), key=lambda path: path.name == "metadata.json")
            for artifact in artifacts:
                write_bytes(destination / artifact.name, artifact.read_bytes())
            print(f"{name}: bench criteria passed. Exported to {destination}.", flush=True)


if __name__ == "__main__":
    main()
