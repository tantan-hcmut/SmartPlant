"""Positions assigned by the operator when a chậu joins the garden."""

from dataclasses import dataclass
from unicodedata import normalize

GARDEN_LIMITS = {"zone": 40, "bed": 24, "slot": 24}


@dataclass(frozen=True)
class Position:
    zone: str
    bed: int
    slot: int

    @classmethod
    def parse(cls, data):
        if not isinstance(data, dict) or not isinstance(data.get("zone"), str):
            raise ValueError("Chọn khu, luống và ô trồng.")
        zone = " ".join(normalize("NFC", data["zone"]).split())
        if not zone or len(zone) > GARDEN_LIMITS["zone"] or not all(
            ch.isalnum() or ch in " _-." for ch in zone
        ):
            raise ValueError("Tên khu chỉ dùng chữ, số, khoảng trắng, dấu chấm hoặc gạch.")
        bed, slot = data.get("bed"), data.get("slot")
        if type(bed) is not int or not 1 <= bed <= GARDEN_LIMITS["bed"]:
            raise ValueError(f"Chọn luống từ 1 đến {GARDEN_LIMITS['bed']}.")
        if type(slot) is not int or not 1 <= slot <= GARDEN_LIMITS["slot"]:
            raise ValueError(f"Chọn ô trồng từ 1 đến {GARDEN_LIMITS['slot']}.")
        return cls(zone, bed, slot)

    @property
    def coordinate(self):
        return self.zone.casefold(), self.bed, self.slot
