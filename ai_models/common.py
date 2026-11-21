"""Shared time splitting and artifact writing."""

import json
from pathlib import Path
from tempfile import NamedTemporaryFile

import pandas as pd


def chronological_split(
    frame: pd.DataFrame, *, history_minutes: int = 0, horizon_minutes: int = 0
) -> dict[str, pd.DataFrame]:
    """Split by time and purge windows that cross either boundary."""
    time = frame.index
    if not time.is_monotonic_increasing or not time.is_unique:
        raise ValueError("Training timestamps must be sorted and unique.")
    if len(time) < 10:
        raise ValueError("Not enough rows for a train/validation/test split.")

    validation_start = time[len(time) * 70 // 100]
    test_start = time[len(time) * 85 // 100]
    history_start = time - pd.Timedelta(minutes=history_minutes)
    label_time = time + pd.Timedelta(minutes=horizon_minutes)
    splits = {
        "train": frame.loc[label_time < validation_start],
        "validation": frame.loc[
            (history_start >= validation_start) & (label_time < test_start)
        ],
        "test": frame.loc[history_start >= test_start],
    }
    if any(part.empty for part in splits.values()):
        raise ValueError("The time split left an empty train, validation or test set.")
    return splits


def split_summary(splits: dict[str, pd.DataFrame]) -> dict:
    return {
        name: {
            "rows": len(part),
            "first_timestamp": part.index[0].isoformat(),
            "last_timestamp": part.index[-1].isoformat(),
        }
        for name, part in splits.items()
    }


def write_bytes(path: Path, content: bytes) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = None
    try:
        with NamedTemporaryFile(dir=path.parent, prefix=f".{path.name}.", delete=False) as file:
            temporary = Path(file.name)
            file.write(content)
        temporary.replace(path)
    finally:
        if temporary is not None:
            temporary.unlink(missing_ok=True)


def write_json(path: Path, data: dict) -> None:
    content = json.dumps(data, indent=2, ensure_ascii=False, allow_nan=False) + "\n"
    write_bytes(path, content.encode("utf-8"))
