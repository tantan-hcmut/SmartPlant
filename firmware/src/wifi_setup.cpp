#include "wifi_setup.h"

#include <Preferences.h>
#include <WiFi.h>
#include <esp_mac.h>
#include "board_pins.h"
#include "settings.h"

namespace {
constexpr uint32_t kConnectTimeoutMs = secondsToMs(16);
constexpr uint32_t kPortalGraceMs = secondsToMs(60);
constexpr uint32_t kBootHoldMs = secondsToMs(3);
constexpr uint32_t kDebounceMs = 35;
constexpr char kNetworkNamespace[] = "sp-net";
constexpr char kNetworkKey[] = "config";
constexpr char kAccessNamespace[] = "sp-access";
constexpr char kPasswordKey[] = "apPassword";

bool saveNetwork(const NetworkConfig& config) {
    Preferences prefs;
    return prefs.begin(kNetworkNamespace, false) &&
           prefs.putBytes(kNetworkKey, &config, sizeof(config)) == sizeof(config);
}

String readAccessPassword() {
    Preferences prefs;
    const String password = prefs.begin(kAccessNamespace, true)
        ? prefs.getString(kPasswordKey, network::kSetupPassword)
        : String(network::kSetupPassword);
    return WifiSetup::validAccessPassword(password.c_str()) ? password : String(network::kSetupPassword);
}

}

bool WifiSetup::validAccessPassword(const char* password) {
    if (!password) return false;
    const size_t length = strlen(password);
    if (length < network::kMinPassphrase || length > network::kMaxPassphrase) return false;
    for (const char* next = password; *next; ++next) {
        if (*next < ' ' || *next > '~') return false;
    }
    return true;
}


void WifiSetup::begin() {
    pinMode(pins::kBoot, INPUT_PULLUP);
    previousButton_ = digitalRead(pins::kBoot) == LOW;
    ignoreBootUntilRelease_ = previousButton_;
    buttonChanged_ = millis();
    WiFi.persistent(false);
    WiFi.setAutoReconnect(false);

    uint8_t mac[6]{};
    esp_read_mac(mac, ESP_MAC_WIFI_STA);
    snprintf(nodeId_, sizeof(nodeId_), "SP-%02X%02X%02X", mac[3], mac[4], mac[5]);
    snprintf(apName_, sizeof(apName_), "SmartPlant-%s", nodeId_ + 3);

    strlcpy(access_, readAccessPassword().c_str(), sizeof(access_));
    Preferences prefs;
    if (prefs.begin(kNetworkNamespace, true) && prefs.getBytesLength(kNetworkKey) == sizeof(saved_)) {
        prefs.getBytes(kNetworkKey, &saved_, sizeof(saved_));
    }
    prefs.end();
    if (saved_.ssid[0]) beginStation(saved_, millis());
    else openSetup();
}

bool WifiSetup::connected() const {
    return WiFi.status() == WL_CONNECTED && WiFi.localIP() != IPAddress();
}

String WifiSetup::ip() const {
    if (connected()) return WiFi.localIP().toString();
    return setupIp();
}

String WifiSetup::setupIp() const {
    return ap_ ? WiFi.softAPIP().toString() : String();
}

void WifiSetup::openSetup() {
    const String password = readAccessPassword();
    if (ap_ && !joining_ && !connected() && password == access_) return;
    joining_ = false;
    trial_ = false;
    closingAp_ = false;
    WiFi.mode(WIFI_AP);
    ap_ = WiFi.softAP(apName_, password.c_str());
    if (ap_) strlcpy(access_, password.c_str(), sizeof(access_));
    else error_ = "ap_failed";
}

void WifiSetup::beginStation(const NetworkConfig& config, uint32_t now) {
    WiFi.mode(ap_ ? WIFI_AP_STA : WIFI_STA);
    WiFi.disconnect(false, false);
    WiFi.begin(config.ssid, config.wifiPassword);
    stationStarted_ = now;
    joining_ = true;
}

bool WifiSetup::apply(const NetworkConfig& config) {
    if (changingConfig()) return false;
    pending_ = config;
    requested_ = true;
    closingAp_ = false;
    error_ = "";
    return true;
}

bool WifiSetup::saveBroker(const NetworkConfig& config) {
    if (changingConfig() || !saveNetwork(config)) return false;
    saved_ = config;
    ++revision_;
    return true;
}

void WifiSetup::finishTrial(uint32_t now) {
    trial_ = false;
    joining_ = false;
    if (!saveNetwork(pending_)) {
        openSetup();
        error_ = "save_failed";
        return;
    }
    saved_ = pending_;
    ++revision_;
    if (ap_) {
        closingAp_ = true;
        closeStarted_ = now;
    }
}

void WifiSetup::handleBoot(uint32_t now, bool suppressed) {
    const bool down = digitalRead(pins::kBoot) == LOW;
    if (down != previousButton_) {
        previousButton_ = down;
        buttonChanged_ = now;
    }
    if (suppressed) ignoreBootUntilRelease_ = true;
    if (ignoreBootUntilRelease_) {
        if (!suppressed && !down && now - buttonChanged_ >= kDebounceMs) {
            stableButton_ = false;
            ignoreBootUntilRelease_ = false;
        }
        resetPrompt_ = false;
        return;
    }
    if (down != stableButton_ && now - buttonChanged_ >= kDebounceMs) {
        stableButton_ = down;
        if (down) {
            pressedAt_ = buttonChanged_;
        } else if (buttonChanged_ - pressedAt_ >= kBootHoldMs) {
            resetRequested_ = true;
        } else {
            bootTapped_ = true;
        }
    }
    resetPrompt_ = down && stableButton_ && now - pressedAt_ >= kBootHoldMs;
}

void WifiSetup::requestRestart(uint32_t graceMs) {
    if (restart_) return;
    restartAt_ = millis();
    restartGraceMs_ = graceMs;
    restart_ = true;
}

bool WifiSetup::restartRequested() const {
    return restart_ && millis() - restartAt_ >= restartGraceMs_;
}

void WifiSetup::tick(uint32_t now, bool updating) {
    handleBoot(now, updating || restart_);
    if (updating || restart_) return;
    if (requested_) {
        requested_ = false;
        if (connected() && strcmp(saved_.ssid, pending_.ssid) == 0 &&
            strcmp(saved_.wifiPassword, pending_.wifiPassword) == 0) {
            finishTrial(now);
        } else {
            trial_ = true;
            beginStation(pending_, now);
        }
        return;
    }
    if (joining_) {
        if (connected()) {
            joining_ = false;
            if (trial_) finishTrial(now);
        } else if (now - stationStarted_ >= kConnectTimeoutMs) {
            openSetup();
            error_ = "wifi_failed";
        }
        return;
    }
    if (closingAp_ && now - closeStarted_ >= kPortalGraceMs) {
        closingAp_ = false;
        if (connected()) {
            WiFi.softAPdisconnect(true);
            WiFi.mode(WIFI_STA);
            ap_ = false;
        } else {
            openSetup();
            error_ = "wifi_failed";
        }
    } else if (!ap_ && !connected() && saved_.ssid[0]) {
        beginStation(saved_, now);
    }
}
