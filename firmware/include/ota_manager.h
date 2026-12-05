#pragma once

#include <stddef.h>
#include <stdint.h>

enum class OtaStage { Idle, Preparing, Receiving, Verifying, Rebooting, Success, RolledBack, Failure };

inline constexpr size_t kOtaVersionCapacity = 12;

struct OtaState {
    OtaStage stage = OtaStage::Idle;
    uint8_t percent = 0;
    char targetVersion[kOtaVersionCapacity] = {};
    uint32_t attempt = 0;
    bool viaGateway = false;
};

using RefreshBoard = void (*)();

bool confirmOtaStartup(bool healthy);
void restoreOtaResult();
bool beginOta(size_t size, const char* packageVersion, bool viaGateway, RefreshBoard refresh);
void writeOta(uint8_t* data, size_t size);
bool finishOta(RefreshBoard refresh);
void abortOta();
bool otaBusy();
const OtaState& otaState();
const char* otaName();
const OtaState& otaReport();
const char* otaStageName(OtaStage stage);
void tickOta();
