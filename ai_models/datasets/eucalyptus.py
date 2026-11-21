"""Read the separate DHT22/capacitive-probe evaluation nodes."""

from datetime import datetime, time
from pathlib import Path

import pandas as pd
from openpyxl import load_workbook

from .download import GATEWAY_TEST_FILE

TEST_NODES = ("GWD1", "GWD2", "GWD3")
_SOURCE_FIELDS = ("Date", "Time", "Air Temp", "Air Hum", "Soil Moisture")
_FIELDS = ("temp_c", "air_rh_pct", "soil_pct")


def read_test_nodes(data_dir: Path) -> dict[str, pd.DataFrame]:
    workbook = load_workbook(data_dir / GATEWAY_TEST_FILE, read_only=True, data_only=True)
    result = {}
    try:
        for node in TEST_NODES:
            rows = workbook[node].iter_rows(values_only=True)
            header = next(rows)
            positions = tuple(header.index(field) for field in _SOURCE_FIELDS)
            records = []
            for row in rows:
                day, at, temp, humidity, soil = (row[position] for position in positions)
                if isinstance(day, datetime) and isinstance(at, time):
                    records.append((datetime.combine(day.date(), at), temp, humidity, soil))
            frame = pd.DataFrame(records, columns=("timestamp", *_FIELDS)).set_index("timestamp")
            result[node] = frame.apply(pd.to_numeric, errors="coerce").sort_index()
    finally:
        workbook.close()
    return result
