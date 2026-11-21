"""Download reproducible snapshots of the public SmartPlant training sources."""

from dataclasses import dataclass
from hashlib import sha256
from pathlib import Path
from time import sleep
from urllib.error import HTTPError
from urllib.request import Request, urlopen

from ..common import write_bytes

POT_FILE = "agc4_timeseries.zip"
FIELD_FILE = "cropwhisper_2026.csv"
GATEWAY_TEST_FILE = "eucalyptus_v3.xlsx"
AGC_URL = (
    "https://data.4tu.nl/file/fa102772-32db-4b30-bace-12f2016722ce/"
    "14a4a8cd-e081-4dbd-94e3-cd7b332ce120"
)
CROPWHISPER_COMMIT = "8239d590198a6964e0edd25878822c87ee8aaa7f"


@dataclass(frozen=True)
class DataFile:
    name: str
    source: str
    download_url: str
    sha256_hex: str
    size: int


POT = DataFile(
    POT_FILE,
    "https://doi.org/10.4121/fa102772-32db-4b30-bace-12f2016722ce.v1",
    AGC_URL,
    "19bfddf994ffeeb6eff8c20da14af8ae09956d23d7c6d85d7e5aa017cff3f7b1",
    6014133,
)
FIELD = DataFile(
    FIELD_FILE,
    "https://doi.org/10.3390/agriengineering8110493",
    "https://raw.githubusercontent.com/Rithikkaa-17/CropWhisperAI-heat-warning/"
    f"{CROPWHISPER_COMMIT}/data.csv",
    "8589cb13a7ea52eb4a07d8025bc9aec35430cc0ee986efb7b2dc1ea14046027a",
    2065988,
)
EUCALYPTUS = DataFile(
    GATEWAY_TEST_FILE,
    "https://data.mendeley.com/datasets/2m9rcy3dr9/3",
    "https://data.mendeley.com/public-files/datasets/2m9rcy3dr9/files/"
    "e66ba148-f175-42dd-a2dc-c663f411ee01/file_downloaded",
    "dfda72c82e64ed7c18125575ced1522a971bad0e4a7d15aa82a2ace5ca39974f",
    11788978,
)
DATASETS = {"tinyml": (POT,), "gateway_ai": (FIELD, EUCALYPTUS)}
DEFAULT_DATA_DIR = Path(__file__).resolve().parent / "raw"


def provenance(name: str) -> list[dict]:
    return [
        {"file": file.name, "source": file.source, "download_url": file.download_url, "sha256": file.sha256_hex}
        for file in DATASETS[name]
    ]


def _get(url: str, limit: int) -> bytes:
    request = Request(url, headers={"User-Agent": "Mozilla/5.0 (SmartPlant dataset client)"})
    for attempt in range(3):
        try:
            with urlopen(request, timeout=30) as response:
                return response.read(limit + 1)
        except OSError as error:
            retryable = not isinstance(error, HTTPError) or error.code in {429, 500, 502, 503, 504}
            if not retryable or attempt == 2:
                raise
            sleep(2**attempt)
    raise AssertionError("All download attempts failed.")


def prepare_datasets(data_dir: Path, models: tuple[str, ...]) -> None:
    files = [file for model in models for file in DATASETS[model]]
    for file in files:
        path = data_dir / file.name
        cached = path.is_file()
        try:
            content = path.read_bytes() if cached else _get(file.download_url, file.size)
        except OSError as error:
            raise RuntimeError(f"Could not obtain {file.name} from {file.source}.") from error
        if len(content) != file.size or sha256(content).hexdigest() != file.sha256_hex:
            raise ValueError(f"{path} does not match the pinned snapshot from {file.source}.")
        if not cached:
            write_bytes(path, content)
        print(f"Verified {file.name}", flush=True)
