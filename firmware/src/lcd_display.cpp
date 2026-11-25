#include "lcd_display.h"

#include <Wire.h>
#include <LiquidCrystal_I2C.h>
#include <optional>
#include "board_pins.h"
#include "dht20_sensor.h"
#include "mqtt_link.h"
#include "ota_manager.h"
#include "pairing.h"
#include "soil_model_config.h"
#include "tinyml_inference.h"
#include "watering_controller.h"

namespace {
constexpr uint8_t kColumns = 16;
constexpr uint8_t kRows = 2;
constexpr uint8_t kDegreeGlyph = 1;
constexpr uint8_t kGlyphRows = 8;
enum class Page : uint8_t { Readings, Status, Network, Forecast };
#ifdef SMARTPLANT_LCD_FORECAST_PAGE
constexpr uint8_t kLanPageCount = 4;
#else
constexpr uint8_t kLanPageCount = 3;
#endif
constexpr uint8_t kOfflinePageCount = 2;
std::optional<LiquidCrystal_I2C> lcd;
char previous[kRows][kColumns + 1];
uint8_t address;
bool lightOn;

bool responds(uint8_t candidate) {
    Wire.beginTransmission(candidate);
    return Wire.endTransmission() == 0;
}

uint8_t findLcd() {
    for (uint8_t candidate : pins::kLcdAddresses) {
        if (responds(candidate)) return candidate;
    }
    return 0;
}

void showRow(uint8_t row, const char* text) {
    char padded[kColumns + 1];
    snprintf(padded, sizeof(padded), "%-*.*s", kColumns, kColumns, text);
    if (strcmp(previous[row], padded) == 0) return;
    lcd->setCursor(0, row);
    for (uint8_t i = 0; i < kColumns; ++i) lcd->write(static_cast<uint8_t>(padded[i]));
    memcpy(previous[row], padded, sizeof(padded));
}
}

void beginLcd() {
    if (lcd) lcd->noBacklight();
    lcd.reset();
    address = findLcd();
    memset(previous, 0, sizeof(previous));
    lightOn = false;
    if (!address) return;
    lcd.emplace(address, kColumns, kRows);
    lcd->begin();
    uint8_t degree[kGlyphRows] = {0x06, 0x09, 0x09, 0x06};
    lcd->createChar(kDegreeGlyph, degree);
    lcd->backlight();
    lightOn = true;
}

void showLcd(const char* first, const char* second, bool backlight) {
    if (!lcd) return;
    if (backlight != lightOn) {
        lcd->setBacklight(backlight);
        lightOn = backlight;
    }
    showRow(0, first);
    showRow(1, second);
}

uint8_t detectedLcdAddress() {
    return address;
}

bool lcdBacklightOn() {
    return lightOn;
}

String lcdText(uint8_t row) {
    String result;
    if (row >= kRows) return result;
    for (const char* next = previous[row]; *next; ++next) {
        if (*next == kDegreeGlyph) result += "\xC2\xB0";
        else result += *next;
    }
    return result;
}

void renderLcd(const AppConfig& config, const AirReading& air, const SoilReading& soil,
               const WaterState& water, const WifiSetup& wifi, uint32_t now) {
    if (!lcd) return;
    const bool backlight = config.lcdBacklight;
    const OtaState& ota = otaState();
    char version[kColumns + 1], progress[kColumns + 1];
    char transition[2 * kOtaVersionCapacity + sizeof(" -> ")];
    snprintf(version, sizeof(version), "FW %s", kFirmwareVersion);
    const size_t versionPairLength = strlen(kFirmwareVersion) + strlen(ota.targetVersion);
    if (ota.targetVersion[0] && versionPairLength + 4 <= kColumns) {
        snprintf(transition, sizeof(transition), "%s -> %s", kFirmwareVersion, ota.targetVersion);
    } else if (ota.targetVersion[0] && versionPairLength + 1 <= kColumns) {
        snprintf(transition, sizeof(transition), "%s>%s", kFirmwareVersion, ota.targetVersion);
    } else if (ota.targetVersion[0] && (now / secondsToMs(2)) % 2 != 0) {
        snprintf(transition, sizeof(transition), "TO %s", ota.targetVersion);
    } else {
        snprintf(transition, sizeof(transition), "FROM %s", kFirmwareVersion);
    }
    switch (ota.stage) {
        case OtaStage::Preparing: return showLcd("OTA PREPARING", transition, backlight);
        case OtaStage::Receiving:
            snprintf(progress, sizeof(progress), "OTA UPLOAD %u%%", ota.percent);
            return showLcd(progress, transition, backlight);
        case OtaStage::Verifying: return showLcd("OTA VERIFY", transition, backlight);
        case OtaStage::Rebooting: return showLcd("IMAGE RECEIVED", transition, backlight);
        case OtaStage::Success: return showLcd("UPDATE OK", version, backlight);
        case OtaStage::RolledBack: return showLcd("OTA ROLLBACK", version, backlight);
        case OtaStage::Failure: return showLcd("UPDATE FAILED", "RETRY IN BROWSER", backlight);
        default: break;
    }
    if (wifi.resetPrompt()) return showLcd("FACTORY RESET", "RELEASE BOOT", true);
    switch (pairingNotice()) {
        case PairingNotice::AlreadyPaired: return showLcd("ALREADY PAIRED", "USE GATEWAY", true);
        case PairingNotice::NetworkUnavailable:
            if (wifi.connected() && wifi.setupOpen()) return showLcd("MQTT WAIT", "SETUP AP ACTIVE", true);
            if (wifi.connected()) return showLcd("MQTT OFFLINE", "CHECK BROKER", true);
            if (wifi.connecting()) return showLcd("WIFI CONNECTING", "PLEASE WAIT", true);
            return showLcd("WIFI SETUP", wifi.setupIp().c_str(), true);
        default: break;
    }
    if (const char* code = pairingCode()) return showLcd("PAIR GATEWAY", code, true);
    constexpr uint32_t kStartupBannerMs = secondsToMs(3);
    if (now < kStartupBannerMs && !water.output) return showLcd("SmartPlant Node", version, backlight);
    const bool onLan = wifi.connected();
    static bool wasOnLan = false;
    static uint32_t joinedAt;
    if (onLan && !wasOnLan) joinedAt = now;
    wasOnLan = onLan;
    const uint32_t pageMs = secondsToMs(config.lcdPageSeconds);
    const auto page = static_cast<Page>((now / pageMs) % (onLan ? kLanPageCount : kOfflinePageCount));
    const bool airFault = air.sampled && !air.valid;
    if (!water.healthy || water.pump != water.output) {
        return showLcd("PUMP CONTROL ERR", water.output ? "PUMP: ON" : "PUMP: OFF", backlight);
    }
    if (airFault) {
        const char* airMessage = air.address ? "DHT20 ERROR" : "DHT20 MISSING";
        return showLcd(airMessage, page == Page::Network ? wifi.ip().c_str() : water.output ? "PUMP: ON" : "PUMP: OFF", backlight);
    }
    if (water.aiPaused && !water.output && water.mode != WaterMode::Manual) {
        return showLcd("AI PAUSED", "PUMP: OFF", backlight);
    }
    if (onLan && (now - joinedAt < pageMs || page == Page::Network)) {
        return showLcd("LAN IP", wifi.ip().c_str(), backlight);
    }
    const bool alternate = page == Page::Status;
    if (wifi.setupOpen() && !onLan && !alternate && water.phase == WaterPhase::Idle && !water.output) {
        char ap[kColumns + 1];
        snprintf(ap, sizeof(ap), "AP: %s", wifi.nodeId() + strlen("SP-"));
        return showLcd(ap, wifi.setupIp().c_str(), backlight);
    }

    const auto& forecast = forecastState();
#ifdef SMARTPLANT_LCD_FORECAST_PAGE
    if (page == Page::Forecast && water.phase == WaterPhase::Idle && !water.output) {
        if (!forecast.healthy) return showLcd("AI MODEL ERROR", version, backlight);
        if (!forecast.valid) return showLcd("FORECAST WAIT", version, backlight);
        char prediction[kColumns + 1];
        snprintf(prediction, sizeof(prediction), "SOIL +%luM:%ld%%",
                 static_cast<unsigned long>(soil_model::kForecastMinutes), lroundf(forecast.percent));
        return showLcd(prediction, version, backlight);
    }
#endif
    const char* mode = water.mode == WaterMode::Auto ? "AUTO" : (water.mode == WaterMode::Ai ? "AI" : "MAN");
    char temperature[10], humidity[8] = "--%", moisture[6] = "--%";
    snprintf(temperature, sizeof(temperature), "--%cC", kDegreeGlyph);
    if (air.valid) {
        snprintf(temperature, sizeof(temperature), "%ld%cC", lroundf(air.temperature), kDegreeGlyph);
        snprintf(humidity, sizeof(humidity), "%ld%%", lroundf(air.humidity));
    }
    if (soil.sampled) snprintf(moisture, sizeof(moisture), "%ld%%", lroundf(soil.percent));
    char readings[kColumns + 1], irrigation[kColumns + 1];
    snprintf(readings, sizeof(readings), "%.6s %.4s %.4s", temperature, humidity, mode);
    const char* pump = water.output ? "P:ON" : (water.phase == WaterPhase::Soaking ? "SOAK" : "P:OFF");
    snprintf(irrigation, sizeof(irrigation), "SOIL:%s %s", moisture, pump);
    const char* top = readings;
    if (!wifi.setupOpen() && alternate && !water.output && water.phase != WaterPhase::Soaking) {
        if (water.mode == WaterMode::Ai && !forecast.healthy) top = "AI MODEL ERROR";
        else if (!wifi.connected()) top = "WIFI OFFLINE";
        else if (!localMqttConnected()) top = "MQTT OFFLINE";
        else if (water.mode == WaterMode::Ai && forecast.valid) {
            top = water.needsWater ? "AI: NEED WATER" : "AI: SOIL OK";
            snprintf(irrigation, sizeof(irrigation), "SOIL +%luM:%ld%%",
                     static_cast<unsigned long>(soil_model::kForecastMinutes), lroundf(forecast.percent));
        } else if (water.mode == WaterMode::Ai) top = "AI: WAIT DATA";
    }
    showLcd(top, irrigation, backlight);
}
