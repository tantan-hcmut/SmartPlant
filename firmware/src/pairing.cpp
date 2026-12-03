#include "pairing.h"

#include <Preferences.h>
#include <esp_random.h>
#include <mbedtls/md.h>
#include "settings.h"

namespace {
constexpr size_t kKeyBytes = 32;
constexpr size_t kNonceBytes = 16;
constexpr size_t kCodeLength = 16;
constexpr uint32_t kOfferLifetimeMs = secondsToMs(120);
constexpr uint32_t kOfferIntervalMs = secondsToMs(2);
constexpr uint32_t kNoticeDurationMs = secondsToMs(3);
constexpr char kNamespace[] = "sp-owner";
constexpr char kAlphabet[] = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
constexpr char kHex[] = "0123456789abcdef";

const char* nodeId;
uint8_t owner[kKeyBytes];
bool paired;
PairingNotice notice;
char boot[kNonceBytes * 2 + 1];
char offer[kNonceBytes * 2 + 1];
char code[kCodeLength + 1];
uint32_t offerAt, lastOfferAt, sentSequence, commandSequence;
uint32_t noticeAt;

void hex(const uint8_t* data, size_t length, char* output) {
    for (size_t i = 0; i < length; ++i) {
        output[i * 2] = kHex[data[i] >> 4];
        output[i * 2 + 1] = kHex[data[i] & 15];
    }
    output[length * 2] = '\0';
}

void randomNonce(char* output) {
    uint8_t entropy[kNonceBytes];
    esp_fill_random(entropy, sizeof(entropy));
    hex(entropy, sizeof(entropy), output);
}

bool digest(const uint8_t* key, size_t length, const String& body, uint8_t* mac) {
    return mbedtls_md_hmac(mbedtls_md_info_from_type(MBEDTLS_MD_SHA256), key, length,
                          reinterpret_cast<const uint8_t*>(body.c_str()), body.length(), mac) == 0;
}

String frame(const char* kind, uint32_t sequence, const char* body) {
    return String(kind) + "\n" + nodeId + "\n" + boot + "\n" + sequence + "\n" + body;
}

bool matches(const char* supplied, const uint8_t* expected) {
    if (!supplied || strlen(supplied) != kKeyBytes * 2) return false;
    char text[kKeyBytes * 2 + 1];
    hex(expected, kKeyBytes, text);
    uint8_t difference = 0;
    for (size_t i = 0; i < kKeyBytes * 2; ++i) difference |= supplied[i] ^ text[i];
    return difference == 0;
}
}

void beginPairing(const char* node) {
    nodeId = node;
    randomNonce(boot);
    Preferences prefs;
    paired = prefs.begin(kNamespace, true) && prefs.getBytesLength("owner") == sizeof(owner) &&
             prefs.getBytes("owner", owner, sizeof(owner)) == sizeof(owner);
}

void renewCommandSession() {
    randomNonce(boot);
    sentSequence = 0;
    commandSequence = 0;
}

bool openPairing() {
    if (paired || !localMqttConnected()) {
        notice = paired ? PairingNotice::AlreadyPaired : PairingNotice::NetworkUnavailable;
        noticeAt = millis();
        return false;
    }
    notice = PairingNotice::None;
    randomNonce(offer);
    uint8_t entropy[kCodeLength];
    esp_fill_random(entropy, sizeof(entropy));
    static_assert(sizeof(kAlphabet) == 33);
    for (size_t i = 0; i < sizeof(entropy); ++i) code[i] = kAlphabet[entropy[i] & 31];
    offerAt = millis();
    lastOfferAt = offerAt - kOfferIntervalMs;
    return true;
}

const char* pairingCode() {
    if (code[0] && millis() - offerAt >= kOfferLifetimeMs) code[0] = '\0';
    return !paired && localMqttConnected() && code[0] ? code : nullptr;
}

bool pairingConfirmed() { return paired; }
PairingNotice pairingNotice() {
    if (notice != PairingNotice::None && millis() - noticeAt >= kNoticeDurationMs) notice = PairingNotice::None;
    return notice;
}
uint32_t lastCommandSequence() { return commandSequence; }

void publishPairingOffer() {
    if (!pairingCode() || millis() - lastOfferAt < kOfferIntervalMs) return;
    StaticJsonDocument<160> doc;
    doc["nodeId"] = nodeId;
    doc["offer"] = offer;
    char body[160];
    serializeJson(doc, body);
    if (publishMqtt(MqttStream::Pairing, body)) lastOfferAt = millis();
}

void acceptPairing(JsonObjectConst request) {
    const char* secret = pairingCode();
    const char* requestOffer = request["offer"].as<const char*>();
    if (!secret || !requestOffer || strcmp(requestOffer, offer) != 0) return;
    uint8_t key[kKeyBytes], proof[kKeyBytes];
    if (!digest(reinterpret_cast<const uint8_t*>(secret), kCodeLength,
                String("smartplant-pair\n") + nodeId + "\n" + offer, key) ||
        !digest(key, sizeof(key), "claim", proof) || !matches(request["pair"].as<const char*>(), proof)) return;
    Preferences prefs;
    if (!prefs.begin(kNamespace, false) || prefs.putBytes("owner", key, sizeof(key)) != sizeof(key)) return;
    memcpy(owner, key, sizeof(owner));
    memset(code, 0, sizeof(code));
    renewCommandSession();
    paired = true;
    notice = PairingNotice::None;
}

void releasePairing() {
    Preferences prefs;
    if (!paired || !prefs.begin(kNamespace, false) || !prefs.remove("owner")) return;
    StaticJsonDocument<128> receipt;
    receipt["nodeId"] = nodeId;
    receipt["online"] = false;
    receipt["ownerReleased"] = true;
    publishSigned(MqttStream::State, receipt);
    paired = false;
    notice = PairingNotice::None;
    memset(owner, 0, sizeof(owner));
}

bool unwrapCommand(JsonObjectConst envelope, JsonDocument& command) {
    const char* target = envelope["boot"].as<const char*>();
    const char* raw = envelope["body"].as<const char*>();
    const uint32_t sequence = envelope["seq"] | 0UL;
    uint8_t mac[kKeyBytes];
    if (!paired || !raw || !target || strcmp(target, boot) || sequence <= commandSequence ||
        !digest(owner, sizeof(owner), frame("cmd", sequence, raw), mac) ||
        !matches(envelope["mac"].as<const char*>(), mac)) return false;
    if (deserializeJson(command, raw) || !command.is<JsonObject>()) return false;
    commandSequence = sequence;
    return true;
}

bool publishSigned(MqttStream stream, const JsonDocument& doc) {
    String raw;
    serializeJson(doc, raw);
    uint8_t mac[kKeyBytes];
    const char* kind = stream == MqttStream::State ? "state" : "telemetry";
    const uint32_t sequence = ++sentSequence;
    if (!paired || !digest(owner, sizeof(owner), frame(kind, sequence, raw.c_str()), mac)) return false;
    char macText[kKeyBytes * 2 + 1];
    hex(mac, sizeof(mac), macText);
    DynamicJsonDocument packet(kMqttPayloadBytes);
    packet["boot"] = boot;
    packet["seq"] = sequence;
    packet["body"] = raw;
    packet["mac"] = macText;
    char buffer[kMqttPayloadBytes];
    if (packet.overflowed() || measureJson(packet) >= sizeof(buffer)) return false;
    serializeJson(packet, buffer);
    return publishMqtt(stream, buffer);
}
