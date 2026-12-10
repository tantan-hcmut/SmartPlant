import re


BOARD_STAGES = {
    "preparing": "UPDATING", "receiving": "UPDATING", "verifying": "VERIFYING",
    "rebooting": "RESTARTING", "success": "UPDATED", "failure": "FAILED", "rolled_back": "FAILED",
}
VERSION = re.compile(r"[0-9]+\.[0-9]+\.[0-9]+")
SLOT = re.compile(r"(?:factory|ota_[0-9]+|app[0-9]+)")


def board_report(values, running_version):
    report = values.get("ota")
    if not isinstance(report, dict):
        report = {"stage": values.get("otaStage")}
    stage = report.get("stage")
    if not isinstance(stage, str) or stage not in BOARD_STAGES:
        return None
    details = {"fw_error": ""}
    if stage == "rolled_back":
        details.update(ota_outcome="rolled_back", fw_error="Board đã quay lui phân vùng trước.")
    elif stage == "failure":
        details["fw_error"] = "Board báo cập nhật firmware thất bại."
    version = report.get("version") or running_version
    if isinstance(version, str) and len(version) < 12 and VERSION.fullmatch(version):
        details["current_fw_version"] = version
    slot = report.get("slot")
    if isinstance(slot, str) and len(slot) <= 16 and SLOT.fullmatch(slot):
        details["ota_slot"] = slot
    target = report.get("target")
    if isinstance(target, str) and len(target) < 12 and VERSION.fullmatch(target):
        details["ota_target_version"] = target
    attempt = report.get("attempt")
    if type(attempt) is int and 0 < attempt <= 0xFFFFFFFF:
        details["ota_attempt"] = attempt
    return BOARD_STAGES[stage], report.get("viaGateway") is True, details
