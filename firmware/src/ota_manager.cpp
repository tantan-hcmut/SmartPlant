#include "ota_manager.h"

#include <Arduino.h>
#include <Preferences.h>
#include <Update.h>
#include <esp_app_desc.h>
#include <esp_app_format.h>
#include <esp_ota_ops.h>
#include <esp_random.h>
#include "settings.h"
#include "watering_controller.h"

namespace {
struct ImageVersion {
    char marker[8];
    char version[kOtaVersionCapacity];
};
constexpr char kImageMarker[] = "SPVER01";
constexpr size_t kVersionOffset = sizeof(esp_image_header_t) + sizeof(esp_image_segment_header_t)
                                  + sizeof(esp_app_desc_t);
static_assert(sizeof(kFirmwareVersion) <= kOtaVersionCapacity);
constexpr uint32_t kUpdateRebootDelayMs = 1600;
constexpr uint32_t kResultDisplayMs = 8000;
constexpr uint32_t kRollbackDisplayMs = 15000;
constexpr uint32_t kUploadIdleTimeoutMs = 15000;
constexpr char kOtaNamespace[] = "sp-ota";
constexpr char kPendingAddress[] = "target";
constexpr char kAttemptKey[] = "attempt";
constexpr char kManagedKey[] = "managed";
constexpr char kVersionKey[] = "version";
OtaState state;
OtaState lastResult;
size_t expected;
size_t received;
uint32_t finishedAt;
uint32_t lastChunkAt;
ImageVersion receivedVersion;

bool validVersion(const char* version) {
    unsigned components = 1;
    bool hasDigit = false;
    for (size_t i = 0; i < kOtaVersionCapacity; ++i) {
        const char next = version[i];
        if (!next) return hasDigit && components == 3;
        if (next >= '0' && next <= '9') hasDigit = true;
        else if (next == '.' && hasDigit && components < 3) {
            hasDigit = false;
            ++components;
        } else return false;
    }
    return false;
}

bool readTargetVersion(const uint8_t* data, size_t size) {
    const size_t end = kVersionOffset + sizeof(receivedVersion);
    if (received >= end || received + size <= kVersionOffset) return true;
    const size_t begin = received > kVersionOffset ? received : kVersionOffset;
    const size_t through = received + size < end ? received + size : end;
    memcpy(reinterpret_cast<uint8_t*>(&receivedVersion) + begin - kVersionOffset,
           data + begin - received, through - begin);
    if (through != end || memcmp(receivedVersion.marker, kImageMarker, sizeof(kImageMarker))) return true;
    if (!validVersion(receivedVersion.version)) return false;
    if (state.targetVersion[0] && strcmp(state.targetVersion, receivedVersion.version)) return false;
    strlcpy(state.targetVersion, receivedVersion.version, sizeof(state.targetVersion));
    return true;
}

bool activateImage() {
    const auto* target = esp_ota_get_next_update_partition(nullptr);
    if (!target) return false;
    Preferences ota;
    if (!ota.begin(kOtaNamespace, false)) return false;
    if (!state.targetVersion[0]) ota.remove(kVersionKey);
    if (!ota.putUInt(kAttemptKey, state.attempt) ||
        !ota.putBool(kManagedKey, state.viaGateway) ||
        (state.targetVersion[0] && !ota.putString(kVersionKey, state.targetVersion)) ||
        ota.putUInt(kPendingAddress, target->address) != sizeof(uint32_t)) {
        return false;
    }
    if (Update.end()) return true;
    ota.remove(kPendingAddress);
    return false;
}
}

extern "C" const __attribute__((used, section(".rodata_custom_desc"))) ImageVersion smartplant_image_version{
    "SPVER01", SMARTPLANT_FIRMWARE_VERSION
};

extern "C" bool verifyRollbackLater() { return true; }
extern "C" bool verifyOta();

bool confirmOtaStartup(bool healthy) {
    const auto* running = esp_ota_get_running_partition();
    esp_ota_img_states_t imageState;
    if (!running) return false;
    if (esp_ota_get_state_partition(running, &imageState) != ESP_OK || imageState != ESP_OTA_IMG_PENDING_VERIFY) {
        return true;
    }
    if (healthy && verifyOta() && esp_ota_mark_app_valid_cancel_rollback() == ESP_OK) return true;
    esp_ota_mark_app_invalid_rollback_and_reboot();
    return false;
}

void restoreOtaResult() {
    Preferences ota;
    if (!ota.begin(kOtaNamespace, false)) return;
    const uint32_t target = ota.getUInt(kPendingAddress, 0);
    if (!target || !ota.remove(kPendingAddress)) return;
    const uint32_t attempt = ota.getUInt(kAttemptKey, 0);
    const bool managed = ota.getBool(kManagedKey, false);
    const String version = ota.getString(kVersionKey, "");
    ota.remove(kAttemptKey);
    ota.remove(kManagedKey);
    ota.remove(kVersionKey);
    const auto* running = esp_ota_get_running_partition();
    if (!running) return;
    if (running->address != target) {
        state = {OtaStage::RolledBack, 0};
    } else {
        esp_ota_img_states_t imageState;
        const bool confirmed = esp_ota_get_state_partition(running, &imageState) == ESP_OK &&
                               imageState == ESP_OTA_IMG_VALID;
        state = confirmed ? OtaState{OtaStage::Success, limits::kFullPercent} : OtaState{OtaStage::Failure, 0};
    }
    state.attempt = attempt ? attempt : (esp_random() | 1U);
    state.viaGateway = managed;
    strlcpy(state.targetVersion, version.c_str(), sizeof(state.targetVersion));
    lastResult = state;
    finishedAt = millis();
}

bool beginOta(size_t size, const char* packageVersion, bool viaGateway, RefreshBoard refresh) {
    if (otaBusy() || !size) return false;
    expected = size;
    received = 0;
    state = {OtaStage::Preparing, 0};
    state.attempt = esp_random() | 1U;
    state.viaGateway = viaGateway;
    receivedVersion = {};
    if (validVersion(packageVersion)) strlcpy(state.targetVersion, packageVersion, sizeof(state.targetVersion));
    setPumpMaintenance(true);
    refresh();
    if (!Update.begin(size, U_FLASH)) {
        abortOta();
        return false;
    }
    state.stage = OtaStage::Receiving;
    lastChunkAt = millis();
    return true;
}

void writeOta(uint8_t* data, size_t size) {
    if (state.stage != OtaStage::Receiving) return;
    if (size > expected - received || !readTargetVersion(data, size) || Update.write(data, size) != size) {
        abortOta();
        return;
    }
    received += size;
    lastChunkAt = millis();
    state.percent = (received * limits::kFullPercent) / expected;
}

bool finishOta(RefreshBoard refresh) {
    if (state.stage != OtaStage::Receiving) return false;
    if (received != expected) {
        abortOta();
        return false;
    }
    state.stage = OtaStage::Verifying;
    refresh();
    if (!activateImage()) {
        abortOta();
        return false;
    }
    state.stage = OtaStage::Rebooting;
    finishedAt = millis();
    return true;
}

void abortOta() {
    if (Update.isRunning()) Update.abort();
    state.stage = OtaStage::Failure;
    lastResult = state;
    finishedAt = millis();
    setPumpMaintenance(false);
}

bool otaBusy() {
    return state.stage == OtaStage::Preparing || state.stage == OtaStage::Receiving ||
           state.stage == OtaStage::Verifying || state.stage == OtaStage::Rebooting;
}

const OtaState& otaState() {
    return state;
}

const OtaState& otaReport() {
    return state.stage == OtaStage::Idle ? lastResult : state;
}

const char* otaName() { return otaStageName(state.stage); }

const char* otaStageName(OtaStage stage) {
    switch (stage) {
        case OtaStage::Preparing: return "preparing";
        case OtaStage::Receiving: return "receiving";
        case OtaStage::Verifying: return "verifying";
        case OtaStage::Rebooting: return "rebooting";
        case OtaStage::Success: return "success";
        case OtaStage::RolledBack: return "rolled_back";
        case OtaStage::Failure: return "failure";
        default: return "idle";
    }
}

void tickOta() {
    if (state.stage == OtaStage::Receiving && millis() - lastChunkAt >= kUploadIdleTimeoutMs) abortOta();
    const uint32_t elapsed = millis() - finishedAt;
    if (state.stage == OtaStage::Rebooting && elapsed >= kUpdateRebootDelayMs) ESP.restart();
    if ((state.stage == OtaStage::Success || state.stage == OtaStage::Failure) && elapsed >= kResultDisplayMs) state = {};
    if (state.stage == OtaStage::RolledBack && elapsed >= kRollbackDisplayMs) state = {};
}
