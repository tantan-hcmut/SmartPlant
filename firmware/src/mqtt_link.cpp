#include "mqtt_link.h"

#include <atomic>
#include <esp_event.h>
#include <mqtt_client.h>
#include <freertos/queue.h>

namespace {
constexpr UBaseType_t kCommandQueueDepth = 3;
constexpr int kSocketTimeoutMs = 3000;
constexpr int kReconnectDelayMs = 5000;
constexpr int kKeepAliveSeconds = 20;
constexpr int kMqttBufferBytes = 1536;
esp_mqtt_client_handle_t client;
std::atomic_bool connected;
std::atomic_int errorCode;
std::atomic_uint32_t session;
int subscribeId = -1;
uint32_t activeRevision;
char commandTopic[44];
char stateTopic[44];
char telemetryTopic[44];
char pairingTopic[44];

struct Command {
    uint32_t session;
    char data[kMqttPayloadBytes];
};

QueueHandle_t commands;

void mqttEvent(void*, esp_event_base_t, int32_t id, void* payload) {
    auto* event = static_cast<esp_mqtt_event_handle_t>(payload);
    switch (id) {
        case MQTT_EVENT_CONNECTED:
            connected = false;
            xQueueReset(commands);
            subscribeId = esp_mqtt_client_subscribe(event->client, commandTopic, 1);
            if (subscribeId < 0) esp_mqtt_client_reconnect(event->client);
            break;
        case MQTT_EVENT_SUBSCRIBED:
            if (subscribeId < 0 || event->msg_id != subscribeId) break;
            subscribeId = -1;
            errorCode = 0;
            ++session;
            connected = true;
            break;
        case MQTT_EVENT_DISCONNECTED:
            connected = false;
            subscribeId = -1;
            xQueueReset(commands);
            break;
        case MQTT_EVENT_ERROR:
            if (event->error_handle) {
                errorCode = event->error_handle->error_type == MQTT_ERROR_TYPE_CONNECTION_REFUSED ?
                    static_cast<int>(event->error_handle->connect_return_code) : -1;
            }
            break;
        case MQTT_EVENT_DATA: {
            if (!connected || event->retain || event->current_data_offset != 0 ||
                event->data_len != event->total_data_len || event->data_len <= 0 ||
                event->data_len >= static_cast<int>(sizeof(Command::data)) ||
                event->topic_len != static_cast<int>(strlen(commandTopic)) ||
                strncmp(event->topic, commandTopic, event->topic_len) != 0) break;
            Command command{};
            command.session = session;
            memcpy(command.data, event->data, event->data_len);
            xQueueSend(commands, &command, 0);
            break;
        }
        default:
            break;
    }
}

void stopClient() {
    connected = false;
    if (!client) return;
    esp_mqtt_client_stop(client);
    esp_mqtt_client_destroy(client);
    client = nullptr;
    xQueueReset(commands);
}

void makeClient(const WifiSetup& wifi) {
    if (!commands) commands = xQueueCreate(kCommandQueueDepth, sizeof(Command));
    if (!commands) {
        errorCode = -2;
        return;
    }
    snprintf(commandTopic, sizeof(commandTopic), "smartplant/%s/cmd", wifi.nodeId());
    snprintf(stateTopic, sizeof(stateTopic), "smartplant/%s/state", wifi.nodeId());
    snprintf(telemetryTopic, sizeof(telemetryTopic), "smartplant/%s/telemetry", wifi.nodeId());
    snprintf(pairingTopic, sizeof(pairingTopic), "smartplant/%s/pair", wifi.nodeId());
    const NetworkConfig& network = wifi.config();
    esp_mqtt_client_config_t config{};
    config.broker.address.hostname = network.brokerHost;
    config.broker.address.port = network.brokerPort;
    config.broker.address.transport = MQTT_TRANSPORT_OVER_TCP;
    config.credentials.client_id = wifi.nodeId();
    config.credentials.username = network.brokerUser[0] ? network.brokerUser : nullptr;
    config.credentials.authentication.password = network.brokerPassword[0] ? network.brokerPassword : nullptr;
    config.session.keepalive = kKeepAliveSeconds;
    config.buffer.size = kMqttBufferBytes;
    config.session.last_will.topic = stateTopic;
    config.session.last_will.msg = "{\"online\":false}";
    config.session.last_will.retain = true;
    config.session.last_will.qos = 1;
    config.network.reconnect_timeout_ms = kReconnectDelayMs;
    config.network.timeout_ms = kSocketTimeoutMs;
    client = esp_mqtt_client_init(&config);
    if (!client) {
        errorCode = -2;
        return;
    }
    esp_mqtt_client_register_event(client, MQTT_EVENT_ANY, mqttEvent, nullptr);
    if (esp_mqtt_client_start(client) != ESP_OK) {
        stopClient();
        errorCode = -2;
    }
}
}

void updateMqtt(const WifiSetup& wifi) {
    const bool allowed = !wifi.setupOpen() && wifi.connected() && wifi.config().brokerHost[0];
    if (client && (!allowed || activeRevision != wifi.revision())) stopClient();
    if (!allowed) {
        errorCode = 0;
        return;
    }
    static uint32_t lastAttempt;
    if (!client && (!lastAttempt || millis() - lastAttempt >= kReconnectDelayMs)) {
        lastAttempt = millis();
        makeClient(wifi);
        activeRevision = wifi.revision();
    }
}

bool localMqttConnected() {
    return connected;
}

uint32_t mqttSession() { return session; }

int mqttError() {
    return errorCode;
}

bool nextMqttCommand(uint32_t activeSession, char (&message)[kMqttPayloadBytes]) {
    if (!commands || !connected || session != activeSession) return false;
    Command command{};
    if (xQueueReceive(commands, &command, 0) != pdPASS) return false;
    if (command.session != activeSession || !connected || session != activeSession) return false;
    memcpy(message, command.data, sizeof(command.data));
    return true;
}

bool publishMqtt(MqttStream stream, const char* message) {
    if (!client || !connected) return false;
    const bool retained = stream == MqttStream::State;
    const char* topic = retained ? stateTopic : stream == MqttStream::Pairing ? pairingTopic : telemetryTopic;
    return esp_mqtt_client_enqueue(client, topic, message,
                                   0, stream == MqttStream::Telemetry ? 0 : 1, retained, true) >= 0;
}
