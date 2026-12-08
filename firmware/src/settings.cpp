#include "settings.h"

#include <Preferences.h>

namespace {
constexpr uint16_t kConfigVersion = 3;
constexpr uint16_t kLegacyConfigVersion = 1;
constexpr char kNamespace[] = "sp-controls";
constexpr char kConfigKey[] = "config";
constexpr size_t kHexDigits = 6;
constexpr int kHexBase = 16;

struct StoredConfig {
    uint16_t version;
    AppConfig config;
};

// Preserve the binary layout used by firmware 1.0 for existing NVS settings.
struct LegacyConfig {
    uint16_t version;
    struct {
        WaterSettings water;
        uint16_t retiredAdcRange[2];
        uint16_t sampleSeconds;
        float retiredAirOffsets[2];
        bool singleLed;
        bool rgbLed;
        uint8_t rgbBrightness;
        std::array<uint32_t, kColorKeys.size()> colors;
        bool lcdBacklight;
        uint8_t lcdAddress;
        uint8_t lcdPageSeconds;
    } config;
};

void migrateOtaColors(AppConfig& config) {
    const AppConfig defaults;
    for (const auto state : {LightState::OtaSuccess, LightState::OtaFailure}) {
        const size_t index = static_cast<size_t>(state);
        const uint32_t previous = state == LightState::OtaSuccess ? 0x30DE75 : 0xFF303F;
        if (config.colors[index] == previous) config.colors[index] = defaults.colors[index];
    }
}

template <typename T>
bool readInteger(JsonObjectConst object, const char* key, T& value, limits::Range range, const char*& field) {
    if (!object.containsKey(key)) return true;
    JsonVariantConst input = object[key];
    if (!input.is<int>() || !range.accepts(input.as<int>())) {
        field = key;
        return false;
    }
    value = static_cast<T>(input.as<int>());
    return true;
}

bool readBoolean(JsonObjectConst object, const char* key, bool& value, const char*& field) {
    if (!object.containsKey(key)) return true;
    if (!object[key].is<bool>()) {
        field = key;
        return false;
    }
    value = object[key].as<bool>();
    return true;
}

}

const char* modeName(WaterMode mode) {
    switch (mode) {
        case WaterMode::Auto: return "auto";
        case WaterMode::Ai: return "ai";
        default: return "manual";
    }
}

bool parseMode(const char* text, WaterMode& mode) {
    if (!text) return false;
    if (strcmp(text, "manual") == 0) mode = WaterMode::Manual;
    else if (strcmp(text, "auto") == 0) mode = WaterMode::Auto;
    else if (strcmp(text, "ai") == 0) mode = WaterMode::Ai;
    else return false;
    return true;
}

bool parseRgb(const char* text, uint32_t& rgb) {
    if (!text || text[0] != '#' || strlen(text) != kHexDigits + 1) return false;
    for (size_t i = 1; i <= kHexDigits; ++i) {
        if (!isxdigit(static_cast<unsigned char>(text[i]))) return false;
    }
    rgb = strtoul(text + 1, nullptr, kHexBase);
    return true;
}

AppConfig loadAppConfig() {
    Preferences prefs;
    if (!prefs.begin(kNamespace, true)) return AppConfig{};
    const size_t size = prefs.getBytesLength(kConfigKey);
    StoredConfig stored{};
    if (size == sizeof(stored) &&
        prefs.getBytes(kConfigKey, &stored, sizeof(stored)) == sizeof(stored) &&
        (stored.version == 2 || stored.version == kConfigVersion)) {
        if (stored.version == 2) migrateOtaColors(stored.config);
        const AppConfig defaults;
        stored.config.sampleSeconds = defaults.sampleSeconds;
        stored.config.lcdBacklight = defaults.lcdBacklight;
        stored.config.lcdPageSeconds = defaults.lcdPageSeconds;
        return stored.config;
    }
    LegacyConfig legacy{};
    if (size == sizeof(legacy) &&
        prefs.getBytes(kConfigKey, &legacy, sizeof(legacy)) == sizeof(legacy) &&
        legacy.version == kLegacyConfigVersion) {
        const auto& old = legacy.config;
        AppConfig config;
        config.water = old.water;
        config.singleLed = old.singleLed;
        config.rgbLed = old.rgbLed;
        config.rgbBrightness = old.rgbBrightness;
        config.colors = old.colors;
        migrateOtaColors(config);
        return config;
    }
    return AppConfig{};
}

bool storeAppConfig(const AppConfig& config) {
    Preferences prefs;
    StoredConfig stored{kConfigVersion, config};
    return prefs.begin(kNamespace, false) &&
           prefs.putBytes(kConfigKey, &stored, sizeof(stored)) == sizeof(stored);
}

void writeAppConfig(JsonObject out, const AppConfig& config) {
    out["mode"] = modeName(config.water.mode);
    out["dryThreshold"] = config.water.dryThreshold;
    out["wetThreshold"] = config.water.wetThreshold;
    out["waterSeconds"] = config.water.waterSeconds;
    out["soakSeconds"] = config.water.soakSeconds;
    out["manualSeconds"] = config.water.manualSeconds;
    out["sampleSeconds"] = config.sampleSeconds;
    out["singleLed"] = config.singleLed;
    out["rgbLed"] = config.rgbLed;
    out["rgbBrightness"] = config.rgbBrightness;
    out["lcdBacklight"] = config.lcdBacklight;
    out["lcdPageSeconds"] = config.lcdPageSeconds;
    JsonObject colors = out.createNestedObject("colors");
    for (size_t i = 0; i < config.colors.size(); ++i) {
        char hex[8];
        snprintf(hex, sizeof(hex), "#%06lX", static_cast<unsigned long>(config.colors[i]));
        colors[kColorKeys[i]] = hex;
    }
}

void writeControlLimits(JsonObject out) {
    auto write = [out](const char* key, limits::Range range) {
        JsonArray values = out.createNestedArray(key);
        values.add(range.min);
        values.add(range.max);
    };
    write("dryThreshold", limits::kDryPercent);
    write("wetThreshold", limits::kWetPercent);
    write("waterSeconds", limits::kPumpSeconds);
    write("manualSeconds", limits::kPumpSeconds);
    write("soakSeconds", limits::kSoakSeconds);
    write("rgbBrightness", limits::kRgbPercent);
}

bool readPumpDuration(JsonObjectConst command, uint16_t& seconds) {
    const char* field = nullptr;
    return readInteger(command, "seconds", seconds, limits::kPumpCommandSeconds, field);
}

bool updateAppConfig(JsonObjectConst in, AppConfig& config, const char*& field) {
    if (in.containsKey("mode") && !parseMode(in["mode"].as<const char*>(), config.water.mode)) {
        field = "mode";
        return false;
    }
    using namespace limits;
    if (!readInteger(in, "dryThreshold", config.water.dryThreshold, kDryPercent, field) ||
        !readInteger(in, "wetThreshold", config.water.wetThreshold, kWetPercent, field) ||
        !readInteger(in, "waterSeconds", config.water.waterSeconds, kPumpSeconds, field) ||
        !readInteger(in, "soakSeconds", config.water.soakSeconds, kSoakSeconds, field) ||
        !readInteger(in, "manualSeconds", config.water.manualSeconds, kPumpSeconds, field) ||
        !readInteger(in, "rgbBrightness", config.rgbBrightness, kRgbPercent, field) ||
        !readBoolean(in, "singleLed", config.singleLed, field) ||
        !readBoolean(in, "rgbLed", config.rgbLed, field)) return false;

    if (config.water.dryThreshold >= config.water.wetThreshold) {
        field = "wetThreshold";
        return false;
    }
    if (in.containsKey("colors")) {
        if (!in["colors"].is<JsonObjectConst>()) {
            field = "colors";
            return false;
        }
        JsonObjectConst colors = in["colors"].as<JsonObjectConst>();
        for (size_t i = 0; i < config.colors.size(); ++i) {
            const char* key = kColorKeys[i];
            if (colors.containsKey(key) && !parseRgb(colors[key].as<const char*>(), config.colors[i])) {
                field = key;
                return false;
            }
        }
    }
    return true;
}
