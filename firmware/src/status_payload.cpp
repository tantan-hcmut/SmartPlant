#include "status_payload.h"

#include <WiFi.h>
#include <esp_ota_ops.h>
#include "board_pins.h"
#include "lcd_display.h"
#include "mqtt_indicator.h"
#include "mqtt_link.h"
#include "ota_manager.h"
#include "pairing.h"
#include "rgb_indicator.h"
#include "soil_model_config.h"
#include "web_server.h"

namespace {
void writeNetwork(JsonObject network, const WifiSetup& wifi) {
    const bool connected = wifi.connected();
    network["wifi"] = connected;
    network["mqtt"] = localMqttConnected();
    network["paired"] = pairingConfirmed();
    network["mqttError"] = mqttError();
    network["setup"] = wifi.setupOpen();
    network["joining"] = wifi.connecting();
    network["ssid"] = connected ? WiFi.SSID() : String();
    network["ip"] = wifi.ip();
    network["lanIp"] = connected ? wifi.ip() : String();
    network["apName"] = wifi.apName();
    network["apIp"] = wifi.setupIp();
    network["error"] = wifi.error();
}

void writeHardware(JsonObject hardware, uint8_t dhtAddress) {
    hardware["lcdAddress"] = detectedLcdAddress();
    hardware["dhtAddress"] = dhtAddress;
    const String line = lcdText(0);
    hardware["lcdLine1"] = line;
    hardware["lcdLine2"] = line.startsWith("PAIR GATEWAY") ? "" : lcdText(1);
    hardware["lcdBacklight"] = lcdBacklightOn();
    const auto* running = esp_ota_get_running_partition();
    if (running) hardware["appSlot"] = running->label;
    esp_ota_img_states_t imageState;
    if (running && esp_ota_get_state_partition(running, &imageState) == ESP_OK) {
        hardware["appConfirmed"] = imageState == ESP_OTA_IMG_VALID || imageState == ESP_OTA_IMG_UNDEFINED;
    }
    hardware["soilPin"] = pins::kSoil;
    hardware["pumpPin"] = pins::kPump;
    hardware["singleLed"] = singleLedOn();
    char hex[8];
    snprintf(hex, sizeof(hex), "#%06lX", static_cast<unsigned long>(rgbColor()));
    hardware["rgb"] = String(hex);
    hardware["littleFs"] = filesystemReady();
    hardware["flashBytes"] = ESP.getFlashChipSize();
    hardware["psramBytes"] = ESP.getPsramSize();
}

void writeModel(JsonObject model, const ForecastState& forecast, uint32_t now) {
    model["healthy"] = forecast.healthy;
    model["samples"] = forecast.samples;
    model["outsideRange"] = forecast.outsideRange;
    model["reference"] = forecast.reference;
    model["samplesRequired"] = soil_model::kHistoryCount;
    model["stepMinutes"] = soil_model::kStepMinutes;
    model["horizonMinutes"] = soil_model::kForecastMinutes;
    if (forecast.valid) {
        model["startSoil"] = forecast.soilAtStart;
        model["ageSeconds"] = (now - forecast.predictedAt) / kMsPerSecond;
    }
}

void writeOtaStatus(JsonObject ota) {
    if (otaBusy()) {
        ota["fromVersion"] = kFirmwareVersion;
        if (otaState().targetVersion[0]) ota["targetVersion"] = otaState().targetVersion;
    }
    ota["stage"] = otaName();
    ota["percent"] = otaState().percent;
}
}

void writeReadings(JsonObject readings, const AirReading& air, const SoilReading& soil,
                   const ForecastState& forecast, uint32_t now) {
    if (air.valid) {
        readings["temperature"] = air.temperature;
        readings["humidity"] = air.humidity;
    } else {
        readings["temperature"] = nullptr;
        readings["humidity"] = nullptr;
    }
    if (soil.sampled) {
        readings["soil"] = soil.percent;
        readings["rawSoil"] = soil.raw;
    } else {
        readings["soil"] = nullptr;
        readings["rawSoil"] = nullptr;
    }
    readings["dhtOk"] = air.valid;
    if (soil.sampled) {
        readings["soilOk"] = true;
        readings["soilAdc"] = soil.raw;
        readings["soilSpread"] = soil.adcSpread;
    }
    readings["soilStatus"] = soil.sampled ? "valid" : "settling";
    readings["dhtError"] = air.error;
    if (forecast.valid) {
        readings["forecast"] = forecast.percent;
        readings["forecastAgeMs"] = now - forecast.predictedAt;
    } else {
        readings["forecast"] = nullptr;
    }
}

void writeWater(JsonObject out, const WaterState& water) {
    out["mode"] = modeName(water.mode);
    out["phase"] = phaseName(water.phase);
    out["waterTrigger"] = triggerName(water.trigger);
    out["pump"] = water.output;
    out["manual"] = water.manual;
    out["timed"] = water.timed;
    out["remaining"] = water.remainingSeconds;
    out["needsWater"] = water.needsWater;
    out["aiPaused"] = water.aiPaused;
    out["available"] = water.healthy && !water.maintenance;
}

void writeBoardStatus(JsonObject out, const WifiSetup& wifi, const AirReading& air,
                      const SoilReading& soil, const WaterState& water,
                      const ForecastState& forecast, uint32_t now) {
    out["nodeId"] = wifi.nodeId();
    out["version"] = kFirmwareVersion;
    JsonObject readings = out.createNestedObject("readings");
    writeReadings(readings, air, soil, forecast, now);
    if (soil.sampled) {
        readings["sampleId"] = soil.measuredAt;
        readings["ageSeconds"] = (now - soil.measuredAt) / kMsPerSecond;
    } else {
        readings["sampleId"] = nullptr;
        readings["ageSeconds"] = nullptr;
    }
    writeWater(out.createNestedObject("water"), water);
    writeNetwork(out.createNestedObject("network"), wifi);
    writeHardware(out.createNestedObject("hardware"), air.address);
    writeModel(out.createNestedObject("model"), forecast, now);
    writeOtaStatus(out.createNestedObject("ota"));
}
