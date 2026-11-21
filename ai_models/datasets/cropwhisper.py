"""Load the original 5-minute CropWhisperAI sensor log."""

from pathlib import Path

import pandas as pd

from .download import FIELD_FILE

VALID_STATUS = {"OK", "WIFI_RETRY"}


def read_log(data_dir: Path) -> pd.DataFrame:
    raw = pd.read_csv(data_dir / FIELD_FILE)
    if raw["Location_ID"].nunique() != 1:
        raise ValueError("Expected one sensor node in the CropWhisperAI log.")
    raw["Timestamp"] = pd.to_datetime(raw["Timestamp"], format="%Y-%m-%d %H:%M:%S")
    frame = raw.set_index("Timestamp").sort_index()
    if not frame.index.is_unique:
        raise ValueError("CropWhisperAI contains duplicated timestamps.")
    return frame
