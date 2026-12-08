#include "web_server.h"

#include <LittleFS.h>
#include <WebServer.h>
#include <WiFi.h>
#include <esp_ota_ops.h>
#include <mbedtls/md.h>
#include "status_payload.h"
#include "watering_controller.h"

namespace {
constexpr uint16_t kHttpPort = 80;
constexpr size_t kMaxJsonBytes = 2304;
constexpr char kControlHeader[] = "X-SmartPlant";
constexpr char kGatewayHeader[] = "X-SmartPlant-Gateway";
constexpr char kGatewayContext[] = "SmartPlant Gateway v1:";
constexpr char kImageSizeHeader[] = "X-Firmware-Size";
constexpr char kImageVersionHeader[] = "X-Firmware-Version";
constexpr char kOriginHeader[] = "Origin";
WebServer server(kHttpPort);
WifiSetup* wifi;
const AppConfig* settings;
WriteStatus makeStatus;
SaveControls applyControls;
RefreshBoard refresh;
ResetBoard factoryReset;
bool mounted;
bool uploadStarted;
bool uploadOk;

void sendJson(int status, const JsonDocument& doc) {
    String body;
    body.reserve(measureJson(doc));
    serializeJson(doc, body);
    server.sendHeader("Cache-Control", "no-store");
    server.send(status, "application/json; charset=utf-8", body);
}

void reply(int status, const char* reason = nullptr, const char* field = nullptr) {
    StaticJsonDocument<256> doc;
    doc["ok"] = status < 400;
    if (reason) doc["error"] = reason;
    if (field) doc["field"] = field;
    sendJson(status, doc);
}

bool onStationSubnet() {
    const auto destination = server.client().localIP();
    if (!wifi->connected() || destination != WiFi.localIP()) return false;
    const auto mask = static_cast<uint32_t>(WiFi.subnetMask());
    return mask && (static_cast<uint32_t>(server.client().remoteIP()) & mask) ==
        (static_cast<uint32_t>(destination) & mask);
}

bool gatewayAuthenticated() {
    constexpr size_t kDigestBytes = 32;
    constexpr char kHex[] = "0123456789abcdef";
    const String proof = server.header(kGatewayHeader);
    const char* password = wifi->config().brokerPassword;
    if (proof.length() != kDigestBytes * 2 || !password[0] || !onStationSubnet()) return false;

    const String context = String(kGatewayContext) + wifi->nodeId();
    unsigned char digest[kDigestBytes];
    const auto* sha256 = mbedtls_md_info_from_type(MBEDTLS_MD_SHA256);
    if (!sha256 || mbedtls_md_hmac(sha256,
        reinterpret_cast<const unsigned char*>(password), strlen(password),
        reinterpret_cast<const unsigned char*>(context.c_str()), context.length(), digest) != 0) return false;

    unsigned int difference = 0;
    for (size_t i = 0; i < sizeof(digest); ++i) {
        difference |= proof[2 * i] ^ kHex[digest[i] >> 4];
        difference |= proof[2 * i + 1] ^ kHex[digest[i] & 0x0f];
    }
    return difference == 0;
}

bool onSetupNetwork() {
    return wifi->setupOpen() && server.client().localIP() == WiFi.softAPIP();
}

bool localWebRequest() {
    if (!onStationSubnet() && !onSetupNetwork()) return false;
    const String address = server.client().localIP().toString();
    const String host = server.hostHeader();
    if (host != address && host != address + ":" + kHttpPort) return false;
    const String origin = server.header(kOriginHeader);
    return origin.isEmpty() || origin == String("http://") + host;
}

bool requireAccess() {
    if (localWebRequest() || gatewayAuthenticated()) return true;
    reply(403, "local_network_required");
    return false;
}

bool allowedMutation() {
    return server.header(kControlHeader) == "1" && (localWebRequest() || gatewayAuthenticated());
}

bool readJsonBody(JsonDocument& doc) {
    if (!requireAccess()) return false;
    if (!allowedMutation()) {
        reply(403, "request_header");
        return false;
    }
    const String body = server.arg("plain");
    if (body.isEmpty() || body.length() > kMaxJsonBytes || deserializeJson(doc, body) || !doc.is<JsonObject>()) {
        reply(400, "invalid_json");
        return false;
    }
    return true;
}

void readState() {
    if (!requireAccess()) return;
    DynamicJsonDocument doc(kStatusJsonCapacity);
    JsonObject payload = doc.to<JsonObject>();
    makeStatus(payload);
    sendJson(200, doc);
}

size_t otaCapacity() {
    const esp_partition_t* slot = esp_ota_get_next_update_partition(nullptr);
    return slot ? slot->size : 0;
}

void readSettings() {
    if (!requireAccess()) return;
    DynamicJsonDocument doc(4400);
    JsonObject payload = doc.to<JsonObject>();
    writeAppConfig(payload.createNestedObject("config"), *settings);
    const NetworkConfig& saved = wifi->config();
    JsonObject connection = payload.createNestedObject("network");
    connection["ssid"] = saved.ssid;
    connection["brokerHost"] = saved.brokerHost;
    connection["brokerPort"] = saved.brokerPort;
    connection["brokerUser"] = saved.brokerUser;
    connection["openWifi"] = !saved.wifiPassword[0] && saved.ssid[0];
    connection["brokerPasswordSet"] = saved.brokerPassword[0] != '\0';
    JsonObject lengths = payload.createNestedObject("networkLengths");
    lengths["ssid"] = sizeof(saved.ssid) - 1;
    lengths["wifiPassword"] = sizeof(saved.wifiPassword) - 1;
    lengths["brokerHost"] = sizeof(saved.brokerHost) - 1;
    lengths["brokerUser"] = sizeof(saved.brokerUser) - 1;
    lengths["brokerPassword"] = sizeof(saved.brokerPassword) - 1;
    JsonObject ranges = payload.createNestedObject("limits");
    writeControlLimits(ranges);
    JsonArray port = ranges.createNestedArray("brokerPort");
    port.add(network::kMinPort);
    port.add(network::kMaxPort);
    payload["otaMaxBytes"] = otaCapacity();
    sendJson(200, doc);
}

void saveControls() {
    DynamicJsonDocument doc(2800);
    if (!readJsonBody(doc)) return;
    const char* field = nullptr;
    if (!applyControls(doc.as<JsonObjectConst>(), field)) {
        if (field) reply(422, "invalid_field", field);
        else reply(503, "save_failed");
        return;
    }
    refresh();
    reply(200);
}

void changePump() {
    StaticJsonDocument<384> doc;
    if (!readJsonBody(doc)) return;
    uint16_t seconds = 0;
    if (!doc["on"].is<bool>() || !readPumpDuration(doc.as<JsonObjectConst>(), seconds)) {
        reply(422, "invalid_pump");
        return;
    }
    if (!requestPump(doc["on"].as<bool>(), seconds)) {
        reply(409, "pump_unavailable");
        return;
    }
    refresh();
    reply(200);
}

template <size_t N>
bool copyField(JsonObjectConst object, const char* key, char (&target)[N]) {
    if (!object.containsKey(key)) return true;
    const char* text = object[key].as<const char*>();
    if (!text || strlen(text) >= N) return false;
    for (const unsigned char* p = reinterpret_cast<const unsigned char*>(text); *p; ++p) {
        if (*p < 0x20 || *p == 0x7f) return false;
    }
    strlcpy(target, text, N);
    return true;
}

bool readWifi(JsonObjectConst data, const NetworkConfig& previous, NetworkConfig& next) {
    if (!copyField(data, "ssid", next.ssid) || !next.ssid[0]) {
        reply(422, "invalid_field", "ssid");
        return false;
    }
    const bool open = data["openWifi"] | false;
    const char* wifiPassword = data["wifiPassword"] | "";
    if (open) next.wifiPassword[0] = '\0';
    else if (wifiPassword[0] && !copyField(data, "wifiPassword", next.wifiPassword)) {
        reply(422, "invalid_field", "wifiPassword");
        return false;
    } else if (!wifiPassword[0] && strcmp(next.ssid, previous.ssid) != 0) {
        reply(422, "wifi_password_required");
        return false;
    }
    if (!open && strlen(next.wifiPassword) < network::kMinPassphrase) {
        reply(422, "wifi_password_short");
        return false;
    }
    return true;
}

bool readBroker(JsonObjectConst data, const NetworkConfig& previous, NetworkConfig& next) {
    if (!copyField(data, "brokerHost", next.brokerHost) || !copyField(data, "brokerUser", next.brokerUser)) {
        reply(422, "invalid_network");
        return false;
    }
    if (data.containsKey("brokerPort")) {
        const int port = data["brokerPort"].as<int>();
        if (!data["brokerPort"].is<int>() || port < network::kMinPort || port > network::kMaxPort) {
            reply(422, "invalid_field", "brokerPort");
            return false;
        }
        next.brokerPort = port;
    }
    const char* mqttPassword = data["brokerPassword"] | "";
    const bool newBroker = strcmp(next.brokerHost, previous.brokerHost) != 0 ||
                           next.brokerPort != previous.brokerPort || strcmp(next.brokerUser, previous.brokerUser) != 0;
    if ((data["clearBrokerPassword"] | false) || (!mqttPassword[0] && newBroker)) next.brokerPassword[0] = '\0';
    else if (mqttPassword[0] && !copyField(data, "brokerPassword", next.brokerPassword)) {
        reply(422, "invalid_field", "brokerPassword");
        return false;
    }
    return true;
}

enum class NetworkFields { Wifi, Broker, Both };

void saveNetwork(NetworkFields fields) {
    StaticJsonDocument<1200> doc;
    if (!readJsonBody(doc)) return;
    const JsonObjectConst data = doc.as<JsonObjectConst>();
    if (otaBusy() || wifi->changingConfig()) {
        reply(409, "busy");
        return;
    }
    const NetworkConfig& previous = wifi->config();
    NetworkConfig next = previous;
    if (fields != NetworkFields::Broker && !readWifi(data, previous, next)) return;
    if (fields != NetworkFields::Wifi && !readBroker(data, previous, next)) return;
    if (fields == NetworkFields::Broker) {
        if (wifi->saveBroker(next)) reply(200);
        else reply(503, "save_failed");
    } else if (wifi->apply(next)) reply(202);
    else reply(409, "busy");
}

void restartBoard(bool restoreDefaults) {
    StaticJsonDocument<192> doc;
    if (!readJsonBody(doc)) return;
    if (otaBusy()) {
        reply(409, "busy");
        return;
    }
    if (restoreDefaults && (!doc["confirm"].is<bool>() || !doc["confirm"].as<bool>())) {
        reply(422, "confirmation_required");
        return;
    }
    if (restoreDefaults && !factoryReset()) {
        reply(503, "reset_failed");
        return;
    }
    if (!restoreDefaults) {
        setPumpMaintenance(true);
        wifi->requestRestart();
    }
    reply(202);
}

bool onUpdateInterface() {
    return onSetupNetwork() || onStationSubnet();
}

void receiveUpdate() {
    if (!allowedMutation() || !onUpdateInterface() || wifi->restarting()) return;
    HTTPUpload& upload = server.upload();
    switch (upload.status) {
        case UPLOAD_FILE_START: {
            if (uploadStarted) {
                if (otaState().stage != OtaStage::Rebooting) abortOta();
                uploadOk = false;
                break;
            }
            uploadStarted = true;
            uploadOk = false;
            const String rawSize = server.header(kImageSizeHeader);
            char* end;
            const unsigned long size = strtoul(rawSize.c_str(), &end, 10);
            if (!rawSize.isEmpty() && *end == '\0' && size > 0 && size <= otaCapacity()) {
                if (beginOta(size, server.header(kImageVersionHeader).c_str(), gatewayAuthenticated(), refresh)) {
                    wifi->suppressBootUntilRelease();
                }
                refresh();
            }
            break;
        }
        case UPLOAD_FILE_WRITE:
            writeOta(upload.buf, upload.currentSize);
            refresh();
            break;
        case UPLOAD_FILE_END:
            uploadOk = uploadStarted && otaState().stage == OtaStage::Receiving;
            break;
        case UPLOAD_FILE_ABORTED:
            if (otaBusy() && otaState().stage != OtaStage::Rebooting) abortOta();
            uploadStarted = false;
            uploadOk = false;
            refresh();
            break;
        default:
            break;
    }
}

void updateReply() {
    const bool ready = uploadStarted && uploadOk;
    uploadStarted = false;
    uploadOk = false;
    if (!allowedMutation() || !onUpdateInterface()) {
        if (otaState().stage == OtaStage::Receiving) abortOta();
        reply(403, "setup_required");
        return;
    }
    if (ready && finishOta(refresh)) reply(200);
    else {
        if (otaState().stage == OtaStage::Receiving) abortOta();
        reply(422, "update_failed");
    }
    refresh();
}

void serveFile(const char* path, const char* mime) {
    if (!requireAccess()) return;
    File file = mounted ? LittleFS.open(path, FILE_READ) : File();
    if (!file) {
        server.send(503, "text/plain", "Web files are missing. Upload the LittleFS image.");
        return;
    }
    server.sendHeader("Cache-Control", "no-cache");
    server.streamFile(file, mime);
    file.close();
}
}

void beginWeb(WifiSetup& setup, const AppConfig& config, WriteStatus writer, SaveControls save,
              RefreshBoard render, ResetBoard resetBoard) {
    wifi = &setup;
    settings = &config;
    makeStatus = writer;
    applyControls = save;
    refresh = render;
    factoryReset = resetBoard;
    mounted = LittleFS.begin(false);
    const char* headers[] = {kControlHeader, kGatewayHeader, kImageSizeHeader, kImageVersionHeader, kOriginHeader};
    server.collectHeaders(headers, sizeof(headers) / sizeof(headers[0]));
    server.on("/", HTTP_GET, [] { serveFile("/index.html", "text/html; charset=utf-8"); });
    server.on("/styles.css", HTTP_GET, [] { serveFile("/styles.css", "text/css; charset=utf-8"); });
    server.on("/script.js", HTTP_GET, [] { serveFile("/script.js", "application/javascript; charset=utf-8"); });
    server.on("/api/state", HTTP_GET, readState);
    server.on("/api/settings", HTTP_GET, readSettings);
    server.on("/api/settings", HTTP_POST, saveControls);
    server.on("/api/pump", HTTP_POST, changePump);
    server.on("/api/wifi", HTTP_POST, [] { saveNetwork(NetworkFields::Wifi); });
    server.on("/api/mqtt", HTTP_POST, [] { saveNetwork(NetworkFields::Broker); });
    server.on("/api/network", HTTP_POST, [] { saveNetwork(NetworkFields::Both); });
    server.on("/api/reboot", HTTP_POST, [] { restartBoard(false); });
    server.on("/api/factory-reset", HTTP_POST, [] { restartBoard(true); });
    server.on("/api/ota", HTTP_POST, updateReply, receiveUpdate);
    server.onNotFound([] { reply(404, "not_found"); });
    server.begin();
}

void tickWeb() {
    server.handleClient();
}

bool filesystemReady() {
    return mounted;
}
