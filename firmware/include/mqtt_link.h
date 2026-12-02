#pragma once

#include "wifi_setup.h"

constexpr size_t kMqttPayloadBytes = 1152;
enum class MqttStream { State, Telemetry, Pairing };

void updateMqtt(const WifiSetup& wifi);
bool localMqttConnected();
uint32_t mqttSession();
int mqttError();
bool nextMqttCommand(uint32_t session, char (&message)[kMqttPayloadBytes]);
bool publishMqtt(MqttStream stream, const char* message);
