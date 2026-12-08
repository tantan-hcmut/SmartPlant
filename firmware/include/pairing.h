#pragma once

#include <ArduinoJson.h>
#include "mqtt_link.h"

enum class PairingNotice { None, AlreadyPaired, NetworkUnavailable };

void beginPairing(const char* node);
void renewCommandSession();
bool openPairing();
const char* pairingCode();
bool pairingConfirmed();
PairingNotice pairingNotice();
void releasePairing();
uint32_t lastCommandSequence();
void publishPairingOffer();
void acceptPairing(JsonObjectConst request);
bool unwrapCommand(JsonObjectConst envelope, JsonDocument& command);
bool publishSigned(MqttStream stream, const JsonDocument& doc);
