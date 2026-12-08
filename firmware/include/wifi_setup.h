#pragma once

#include <Arduino.h>

namespace network {
inline constexpr char kSetupPassword[] = "12345678";
inline constexpr uint16_t kMqttPort = 1883;
inline constexpr size_t kMinPassphrase = 8;
inline constexpr size_t kMaxPassphrase = 63;
inline constexpr int kMinPort = 1;
inline constexpr int kMaxPort = UINT16_MAX;
inline constexpr uint32_t kHttpReplyGraceMs = 400;
}

struct NetworkConfig {
    char ssid[33] = {};
    char wifiPassword[65] = {};
    char brokerHost[96] = {};
    uint16_t brokerPort = network::kMqttPort;
    char brokerUser[49] = "smartplant";
    char brokerPassword[65] = {};
};

class WifiSetup {
public:
    void begin();
    void tick(uint32_t now, bool updating);
    bool apply(const NetworkConfig& config);
    bool saveBroker(const NetworkConfig& config);
    bool changingConfig() const { return requested_ || trial_ || restart_; }

    const NetworkConfig& config() const { return saved_; }
    const char* nodeId() const { return nodeId_; }
    const char* apName() const { return apName_; }
    uint32_t revision() const { return revision_; }
    bool setupOpen() const { return ap_; }
    bool connecting() const { return joining_ || requested_; }
    bool connected() const;
    void suppressBootUntilRelease() { ignoreBootUntilRelease_ = true; resetPrompt_ = false; }
    bool resetPrompt() const { return resetPrompt_; }
    bool takeResetRequest() { const bool requested = resetRequested_; resetRequested_ = false; return requested; }
    bool takeBootTap() { const bool tapped = bootTapped_; bootTapped_ = false; return tapped; }
    void requestRestart(uint32_t graceMs = network::kHttpReplyGraceMs);
    bool restarting() const { return restart_; }
    bool restartRequested() const;
    const char* error() const { return error_; }
    String ip() const;
    String setupIp() const;
    static bool validAccessPassword(const char* password);

private:
    void openSetup();
    void beginStation(const NetworkConfig& config, uint32_t now);
    void handleBoot(uint32_t now, bool suppressed);
    void finishTrial(uint32_t now);

    NetworkConfig saved_;
    NetworkConfig pending_;
    char nodeId_[10] = {};
    char apName_[18] = {};
    char access_[network::kMaxPassphrase + 1] = {};
    bool ap_ = false;
    bool joining_ = false;
    bool trial_ = false;
    bool requested_ = false;
    bool closingAp_ = false;
    bool restart_ = false;
    bool resetPrompt_ = false;
    bool resetRequested_ = false;
    bool bootTapped_ = false;
    bool ignoreBootUntilRelease_ = false;
    bool previousButton_ = false;
    bool stableButton_ = false;
    const char* error_ = "";
    uint32_t buttonChanged_ = 0;
    uint32_t pressedAt_ = 0;
    uint32_t stationStarted_ = 0;
    uint32_t closeStarted_ = 0;
    uint32_t restartAt_ = 0;
    uint32_t restartGraceMs_ = 0;
    uint32_t revision_ = 1;
};
