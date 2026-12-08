#include <Arduino.h>
#include <Wire.h>
#include <esp_ota_ops.h>
#include <mbedtls/sha256.h>

#include "settings.h"
#include "board_pins.h"
#include "dht20_sensor.h"
#include "factory_reset.h"
#include "lcd_display.h"
#include "mqtt_indicator.h"
#include "mqtt_link.h"
#include "rgb_indicator.h"
#include "ota_manager.h"
#include "pairing.h"
#include "pump_driver.h"
#include "soil_sensor.h"
#include "status_payload.h"
#include "tinyml_inference.h"
#include "watering_controller.h"
#include "web_server.h"
#include "wifi_setup.h"

namespace {
constexpr uint32_t kBoardRefreshMs = 200;
constexpr uint32_t kStateHeartbeatMs = secondsToMs(30);
constexpr uint32_t kFactoryResetGraceMs = secondsToMs(2);
constexpr uint32_t kSerialBaud = 115200;
constexpr uint16_t kI2cTimeoutMs = 50;

AppConfig config;
WifiSetup wifi;
AirReading air;
SoilReading soil;
uint32_t sampledAt;
uint32_t publishedAt;
uint32_t statePublishedAt;
WaterState lastState;
bool wasOnline;
bool stateDirty = true;
bool factoryResetPending = false;
bool startupReady = false;
char configRevision[17];
const char* commandResult = "";


bool hasFault(const WaterState& water, const ForecastState& forecast) {
    return !water.healthy || water.pump != water.output ||
           (air.sampled && !air.valid) ||
           (water.mode == WaterMode::Ai && !forecast.healthy);
}

void updateIndicators(const WaterState& water, const ForecastState& forecast, uint32_t now) {
    const bool connected = wifi.connected() && localMqttConnected();
    const bool blinkOn = (now / kBoardRefreshMs) % 2 == 0;
    setSingleLed(config.singleLed && (connected || blinkOn));
    renderRgb(config, water, soil.sampled, hasFault(water, forecast));
}

void refreshBoard() {
    const uint32_t now = millis();
    const WaterState water = waterState();
    const ForecastState& forecast = forecastState();
    updateIndicators(water, forecast, now);
    if (factoryResetPending) {
        showLcd("FACTORY RESET", "RESTARTING...", true);
        return;
    }
    renderLcd(config, air, soil, water, wifi, now);
}

bool requestFactoryReset() {
    if (otaBusy() || wifi.restarting() || !markFactoryReset()) return false;
    factoryResetPending = true;
    setPumpMaintenance(true);
    stateDirty = true;
    wifi.requestRestart(kFactoryResetGraceMs);
    return true;
}


void writeStatus(JsonObject out) {
    writeBoardStatus(out, wifi, air, soil, waterState(), forecastState(), millis());
}

void updateConfigRevision() {
    StaticJsonDocument<640> settings;
    writeAppConfig(settings.to<JsonObject>(), config);
    String encoded;
    serializeJson(settings, encoded);
    uint8_t digest[32];
    mbedtls_sha256(reinterpret_cast<const uint8_t*>(encoded.c_str()), encoded.length(), digest, 0);
    for (size_t i = 0; i < (sizeof(configRevision) - 1) / 2; ++i) {
        snprintf(configRevision + i * 2, 3, "%02x", digest[i]);
    }
    stateDirty = true;
}

bool saveConfig(JsonObjectConst in, const char*& field) {
    AppConfig candidate = config;
    if (!updateAppConfig(in, candidate, field) || !storeAppConfig(candidate)) return false;
    config = candidate;
    updateConfigRevision();
    setWateringConfig(config);
    setWateringReadings(soil, forecastState().usableForWatering(), forecastState().percent);
    return true;
}

void publishState() {
    const WaterState now = waterState();
    const uint32_t time = millis();
    const bool connected = localMqttConnected() && pairingConfirmed();
    if (connected && (stateDirty || !wasOnline || now.phase != lastState.phase || now.output != lastState.output ||
                       now.mode != lastState.mode || now.manual != lastState.manual || now.aiPaused != lastState.aiPaused ||
                       time - statePublishedAt >= kStateHeartbeatMs)) {
        DynamicJsonDocument doc(kMqttPayloadBytes);
        JsonObject state = doc.to<JsonObject>();
        writeWater(state, now);
        state["online"] = true;
        state["nodeId"] = wifi.nodeId();
        state["version"] = kFirmwareVersion;
        state["lanIp"] = wifi.ip();
        state["untimedPump"] = true;
        state["ownerRelease"] = true;
        state["gatewayAccess"] = wifi.config().brokerPassword[0] != '\0';
        state["configRevision"] = configRevision;
        state["commandSeq"] = lastCommandSequence();
        state["commandResult"] = commandResult;
        if (factoryResetPending) state["factoryReset"] = true;
        else writeAppConfig(state.createNestedObject("settings"), config);
        if (!doc.overflowed() && publishSigned(MqttStream::State, doc)) {
            lastState = now;
            statePublishedAt = time;
            stateDirty = false;
        }
    }
    static OtaStage reportedOtaStage = OtaStage::Idle;
    static uint32_t reportedOtaAttempt = 0;
    const OtaState& ota = otaReport();
    const bool otaChanged = reportedOtaStage != ota.stage || reportedOtaAttempt != ota.attempt;
    const bool readingDue = !wasOnline || time - publishedAt >= secondsToMs(config.sampleSeconds);
    if (connected && !factoryResetPending && (readingDue || otaChanged)) {
        StaticJsonDocument<768> doc;
        JsonObject data = doc.to<JsonObject>();
        if (readingDue) writeReadings(data, air, soil, forecastState(), time);
        data["nodeId"] = wifi.nodeId();
        data["pump"] = now.output;
        data["phase"] = phaseName(now.phase);
        data["mode"] = modeName(now.mode);
        data["dryThreshold"] = config.water.dryThreshold;
        data["wetThreshold"] = config.water.wetThreshold;
        data["otaStage"] = otaStageName(ota.stage);
        if (ota.stage != OtaStage::Idle) {
            JsonObject update = data.createNestedObject("ota");
            update["stage"] = otaStageName(ota.stage);
            update["version"] = kFirmwareVersion;
            update["attempt"] = ota.attempt;
            update["viaGateway"] = ota.viaGateway;
            if (const auto* partition = esp_ota_get_running_partition()) update["slot"] = partition->label;
            if (ota.targetVersion[0]) update["target"] = ota.targetVersion;
        }
        if (!doc.overflowed() && publishSigned(MqttStream::Telemetry, doc)) {
            if (readingDue) publishedAt = time;
            reportedOtaStage = ota.stage;
            reportedOtaAttempt = ota.attempt;
        }
    }
    wasOnline = connected;
}

void handleMqttCommands(uint32_t session) {
    char message[kMqttPayloadBytes];
    while (nextMqttCommand(session, message)) {
        if (wifi.restarting()) return;
        DynamicJsonDocument envelope(kMqttPayloadBytes);
        if (deserializeJson(envelope, message) || !envelope.is<JsonObject>()) continue;
        if (envelope.containsKey("pair") && !otaBusy()) {
            acceptPairing(envelope.as<JsonObjectConst>());
            stateDirty = true;
            continue;
        }
        DynamicJsonDocument command(kMqttPayloadBytes);
        if (!unwrapCommand(envelope.as<JsonObjectConst>(), command)) continue;
        if (command.size() == 1 && command["releaseOwner"].is<bool>() && command["releaseOwner"].as<bool>()) {
            if (!otaBusy() && !waterState().output) releasePairing();
            continue;
        }
        commandResult = "rejected";
        stateDirty = true;
        if (command.size() == 1 && command["factoryReset"].is<bool>() && command["factoryReset"].as<bool>()) {
            if (requestFactoryReset()) commandResult = "applied";
        } else if (command.containsKey("pump")) {
            uint16_t seconds = config.water.manualSeconds;
            if (command["pump"].is<bool>() && readPumpDuration(command.as<JsonObjectConst>(), seconds)) {
                if (requestPump(command["pump"].as<bool>(), seconds)) commandResult = "applied";
            }
        } else if (command.size() == 1 && command.containsKey("mode")) {
            const char* field = nullptr;
            if (saveConfig(command.as<JsonObjectConst>(), field)) commandResult = "applied";
        } else if (command["aiPause"].is<bool>()) {
            const bool pause = command["aiPause"].as<bool>();
            const bool manualResume = command["manualResume"] | false;
            if ((pause || manualResume || (air.valid && soil.sampled)) && setAiPause(pause)) {
                commandResult = "applied";
            }
        } else if (command["settings"].is<JsonObjectConst>()) {
            const char* base = command["base"] | "";
            const char* field = nullptr;
            if (strcmp(base, configRevision) != 0) commandResult = "conflict";
            else if (saveConfig(command["settings"].as<JsonObjectConst>(), field)) commandResult = "applied";
        }
    }
}

void sampleAndForecast(uint32_t now) {
    if (!soil.sampled || now - sampledAt >= secondsToMs(config.sampleSeconds)) {
        sampledAt = now;
        air = readAir();
        soil = readSoil();
    }
    const WaterState water = waterState();
    updateTinyMl(millis(), soil, water.output || water.phase == WaterPhase::Soaking);
    setWateringReadings(soil, forecastState().usableForWatering(), forecastState().percent);
}

template<size_t N>
bool readUsbField(JsonVariantConst value, char (&target)[N]) {
    const char* text = value.as<const char*>();
    if (!text || strlen(text) >= N) return false;
    strlcpy(target, text, N);
    return true;
}

bool provisionUsb(const String& line) {
    if (!wifi.setupOpen() || wifi.changingConfig()) return false;
    StaticJsonDocument<768> doc;
    if (deserializeJson(doc, line)) return false;
    NetworkConfig next;
    if (!readUsbField(doc["ssid"], next.ssid) || !next.ssid[0] ||
        !readUsbField(doc["wifiPassword"], next.wifiPassword) ||
        !readUsbField(doc["brokerHost"], next.brokerHost) || !next.brokerHost[0] ||
        !readUsbField(doc["brokerUser"], next.brokerUser) ||
        !readUsbField(doc["brokerPassword"], next.brokerPassword) ||
        !doc["brokerPort"].is<uint16_t>()) return false;
    next.brokerPort = doc["brokerPort"].as<uint16_t>();
    return next.brokerPort && wifi.apply(next);
}

void serialStatus() {
    static String command;
    static bool overflow = false;
    while (Serial.available()) {
        const char ch = Serial.read();
        if (ch == '?' && command.isEmpty() && !overflow) {
            DynamicJsonDocument doc(kStatusJsonCapacity);
            writeStatus(doc.to<JsonObject>());
            Serial.print("SmartPlant ");
            serializeJson(doc, Serial);
            Serial.println();
        } else if (ch == '\n' || ch == '\r') {
            if (!overflow && command.startsWith("{")) {
                Serial.println(provisionUsb(command) ? "Network pending" : "Network rejected");
            } else if (command == "setup" && wifi.setupOpen()) {
                Serial.printf("Setup SSID=%s IP=%s\n", wifi.apName(), wifi.setupIp().c_str());
            } else if (command == "pair" && !otaBusy()) {
                if (openPairing()) Serial.printf("Pair %s\n", pairingCode());
                else Serial.println(pairingConfirmed() ? "Already paired" : "MQTT not connected");
            }
            command = "";
            overflow = false;
        } else if (command.length() < 768) {
            command += ch;
        } else overflow = true;
    }
}
}

void setup() {
    Serial.begin(kSerialBaud);
    startupReady = applyFactoryReset();
    if (!startupReady) {
        beginPump();
        confirmOtaStartup(false);
        Wire.begin(pins::kI2cSda, pins::kI2cScl);
        Wire.setTimeOut(kI2cTimeoutMs);
        beginLcd();
        showLcd("STORAGE ERROR", "RESET TO RETRY", true);
        Serial.println("SmartPlant: unable to open or restore configuration storage");
        return;
    }
    config = loadAppConfig();
    updateConfigRevision();
    const bool wateringReady = beginWatering(config);
    beginSingleLed();
    beginRgb();
    beginSoilSensor();
    Wire.begin(pins::kI2cSda, pins::kI2cScl);
    Wire.setTimeOut(kI2cTimeoutMs);
    beginLcd();
    showLcd("SMARTPLANT", "STARTING...", config.lcdBacklight);
    beginTinyMl();
    wifi.begin();
    beginPairing(wifi.nodeId());
    beginWeb(wifi, config, writeStatus, saveConfig, refreshBoard, requestFactoryReset);
    startupReady = confirmOtaStartup(wateringReady && filesystemReady() && forecastState().healthy && !waterState().output);
    if (!startupReady) {
        setPumpMaintenance(true);
        showLcd("OTA VERIFY ERR", "PUMP: OFF", true);
        return;
    }
    restoreOtaResult();
    if (otaState().stage != OtaStage::Idle) refreshBoard();
    Serial.printf("SmartPlant %s %s\n", kFirmwareVersion, wifi.nodeId());
}

void loop() {
    if (!startupReady) {
        delay(kBoardRefreshMs);
        return;
    }
    static uint32_t displayAt;
    static uint32_t commandSession;
    const uint32_t now = millis();
    wifi.tick(now, otaBusy());
    if (wifi.takeResetRequest() && !requestFactoryReset()) {
        showLcd("RESET FAILED", "TRY AGAIN", true);
    }
    if (wifi.restartRequested()) {
        setPumpMaintenance(true);
        ESP.restart();
    }
    updateMqtt(wifi);
    const uint32_t session = mqttSession();
    if (session != commandSession) {
        renewCommandSession();
        commandResult = "";
        commandSession = session;
        stateDirty = true;
        wasOnline = false;
    }
    if (wifi.takeBootTap() && !otaBusy() && !wifi.restarting()) openPairing();
    publishPairingOffer();
    handleMqttCommands(commandSession);
    if (factoryResetPending) {
        publishState();
        refreshBoard();
        delay(kBoardRefreshMs);
        return;
    }
    if (now - displayAt >= kBoardRefreshMs) {
        displayAt = now;
        if (!otaBusy()) sampleAndForecast(now);
        refreshBoard();
    }
    publishState();
    serialStatus();
    tickWeb();
    tickOta();
    delay(5);
}
