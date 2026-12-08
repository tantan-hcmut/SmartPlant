#pragma once

#include <Arduino.h>
#include <ArduinoJson.h>
#include <array>
#include "board_pins.h"

#ifndef SMARTPLANT_FIRMWARE_VERSION
#define SMARTPLANT_FIRMWARE_VERSION "1.0.0"
#endif
inline constexpr char kFirmwareVersion[] = SMARTPLANT_FIRMWARE_VERSION;
inline constexpr uint32_t kMsPerSecond = 1000;
constexpr uint32_t secondsToMs(uint32_t seconds) { return seconds * kMsPerSecond; }

namespace limits {
struct Range {
    int min;
    int max;
    constexpr bool accepts(int value) const { return value >= min && value <= max; }
};

inline constexpr int kFullPercent = 100;
inline constexpr Range kDryPercent{0, kFullPercent - 1};
inline constexpr Range kWetPercent{1, kFullPercent};
inline constexpr Range kPumpSeconds{1, 60};
inline constexpr Range kPumpCommandSeconds{0, kPumpSeconds.max};
inline constexpr Range kSoakSeconds{5, 3600};
inline constexpr Range kRgbPercent{0, kFullPercent};
}

enum class WaterMode : uint8_t { Manual, Auto, Ai };
enum class LightState : uint8_t {
    Healthy, NeedsWater, Pumping, Fault, OtaPreparing, OtaReceiving, OtaVerifying, OtaSuccess, OtaFailure,
    Count
};

inline constexpr std::array<const char*, static_cast<size_t>(LightState::Count)> kColorKeys = {
    "healthy", "needsWater", "pumping", "fault", "otaPreparing", "otaReceiving",
    "otaVerifying", "otaSuccess", "otaFailure"
};

struct WaterSettings {
    WaterMode mode = WaterMode::Manual;
    uint16_t dryThreshold = 35;
    uint16_t wetThreshold = 70;
    uint16_t waterSeconds = 8;
    uint16_t soakSeconds = 30;
    uint16_t manualSeconds = 5;
};

struct AppConfig {
    WaterSettings water;
    uint16_t sampleSeconds = 3;
    bool singleLed = true;
    bool rgbLed = true;
    uint8_t rgbBrightness = 25;
    std::array<uint32_t, kColorKeys.size()> colors = {
        0x30DE75, 0xFFC329, 0x208AFF, 0xFF303F, 0x9758FF, 0x24D9DB,
        0xFFFFFF, 0xA0EB10, 0xFF32B0
    };
    bool lcdBacklight = true;
    uint8_t reservedLcdAddress = 0; // Preserve the NVS layout used in version 1.1.
    uint8_t lcdPageSeconds = 4;
};

const char* modeName(WaterMode mode);
bool parseMode(const char* text, WaterMode& mode);
bool parseRgb(const char* text, uint32_t& rgb);
AppConfig loadAppConfig();
bool storeAppConfig(const AppConfig& config);
void writeAppConfig(JsonObject out, const AppConfig& config);
void writeControlLimits(JsonObject out);
bool updateAppConfig(JsonObjectConst in, AppConfig& config, const char*& field);
bool readPumpDuration(JsonObjectConst command, uint16_t& seconds);
