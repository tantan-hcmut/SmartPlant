#include "watering_controller.h"

#include <freertos/FreeRTOS.h>
#include <freertos/semphr.h>
#include <freertos/task.h>
#include <Preferences.h>
#include "pump_driver.h"

namespace {
constexpr uint32_t kControlPeriodMs = 20;
constexpr uint32_t kMissedSamples = 3;
constexpr uint32_t kControlStackBytes = 3072;
constexpr UBaseType_t kControlPriority = 2;
constexpr char kControlNamespace[] = "sp-control";
constexpr char kAiPauseKey[] = "ai-pause";
StaticSemaphore_t mutexStorage;
SemaphoreHandle_t controlMutex;
WaterSettings settings;
SoilReading soil;
WaterState state;
bool forecastValid = false;
float forecast = 0;
uint32_t freshnessMs;
uint32_t phaseStarted = 0;
uint32_t phaseDuration = 0;

bool soilIsFresh(uint32_t now) {
    return soil.sampled && now - soil.measuredAt <= freshnessMs;
}

void stopPump(uint32_t now, bool soak) {
    soak = soak && settings.mode != WaterMode::Manual;
    drivePump(false);
    state.pump = false;
    state.manual = false;
    state.timed = false;
    state.phase = soak ? WaterPhase::Soaking : WaterPhase::Idle;
    phaseStarted = now;
    phaseDuration = soak ? secondsToMs(settings.soakSeconds) : 0;
}

void startPump(uint32_t now, uint16_t seconds, WaterTrigger trigger) {
    phaseStarted = now;
    phaseDuration = secondsToMs(seconds);
    state.phase = WaterPhase::Watering;
    state.pump = true;
    state.trigger = trigger;
    state.manual = trigger == WaterTrigger::Manual;
    state.timed = seconds > 0;
    drivePump(true);
}

void updateControl(uint32_t now) {
    const bool fresh = soilIsFresh(now);
    const bool predictedDry = settings.mode == WaterMode::Ai && forecastValid &&
        soil.percent < settings.wetThreshold && forecast < settings.dryThreshold;
    const bool dry = soil.percent <= settings.dryThreshold;
    state.needsWater = fresh && (dry || predictedDry);
    if (state.maintenance) return;
    if (state.pump) {
        if ((now - phaseStarted >= phaseDuration) ||
            (!state.manual && (!fresh || soil.percent >= settings.wetThreshold))) {
            stopPump(now, true);
        }
        return;
    }
    if (state.phase == WaterPhase::Soaking) {
        if (now - phaseStarted < phaseDuration) return;
        state.phase = WaterPhase::Idle;
        phaseDuration = 0;
    }
    if (settings.mode != WaterMode::Manual && !state.aiPaused && state.needsWater) {
        startPump(now, settings.waterSeconds, dry ? WaterTrigger::DrySoil : WaterTrigger::Forecast);
    }
}

void controlLoop(void*) {
    for (;;) {
        xSemaphoreTake(controlMutex, portMAX_DELAY);
        updateControl(millis());
        xSemaphoreGive(controlMutex);
        vTaskDelay(pdMS_TO_TICKS(kControlPeriodMs));
    }
}
}

bool beginWatering(const AppConfig& config) {
    beginPump();
    controlMutex = xSemaphoreCreateMutexStatic(&mutexStorage);
    if (!controlMutex) return false;
    settings = config.water;
    Preferences prefs;
    if (prefs.begin(kControlNamespace, true)) state.aiPaused = prefs.getBool(kAiPauseKey, false);
    state.mode = settings.mode;
    freshnessMs = secondsToMs(config.sampleSeconds * kMissedSamples);
    state.healthy = xTaskCreate(controlLoop, "watering", kControlStackBytes, nullptr, kControlPriority, nullptr) == pdPASS;
    return state.healthy;
}

void setWateringConfig(const AppConfig& config) {
    if (!controlMutex) return;
    xSemaphoreTake(controlMutex, portMAX_DELAY);
    const bool modeChanged = settings.mode != config.water.mode;
    settings = config.water;
    if (modeChanged && (state.pump || (settings.mode == WaterMode::Manual && state.phase == WaterPhase::Soaking))) {
        stopPump(millis(), state.pump);
    }
    state.mode = settings.mode;
    freshnessMs = secondsToMs(config.sampleSeconds * kMissedSamples);
    xSemaphoreGive(controlMutex);
}

void setWateringReadings(const SoilReading& reading, bool predictedValid, float predicted) {
    if (!controlMutex) return;
    xSemaphoreTake(controlMutex, portMAX_DELAY);
    soil = reading;
    forecastValid = predictedValid;
    forecast = predicted;
    xSemaphoreGive(controlMutex);
}

bool requestPump(bool on, uint16_t seconds) {
    if (!controlMutex) return false;
    xSemaphoreTake(controlMutex, portMAX_DELAY);
    const uint32_t now = millis();
    const bool accepted = !on || (state.healthy && !state.maintenance && seconds <= limits::kPumpSeconds.max);
    if (accepted) {
        if (!on) stopPump(now, !state.maintenance);
        else if (!state.pump) {
            startPump(now, seconds ? seconds : limits::kPumpSeconds.max, WaterTrigger::Manual);
            state.timed = seconds > 0;
        }
    }
    xSemaphoreGive(controlMutex);
    return accepted;
}

bool setAiPause(bool active) {
    if (!controlMutex) return false;
    xSemaphoreTake(controlMutex, portMAX_DELAY);
    bool saved = true;
    if (state.aiPaused != active) {
        Preferences prefs;
        saved = prefs.begin(kControlNamespace, false) && prefs.putBool(kAiPauseKey, active) != 0;
        if (saved) {
            state.aiPaused = active;
            if (active && state.pump && !state.manual) stopPump(millis(), true);
        }
    }
    xSemaphoreGive(controlMutex);
    return saved;
}

void setPumpMaintenance(bool active) {
    if (!controlMutex) return;
    xSemaphoreTake(controlMutex, portMAX_DELAY);
    state.maintenance = active;
    if (active) stopPump(millis(), false);
    else if (settings.mode != WaterMode::Manual) stopPump(millis(), true);
    xSemaphoreGive(controlMutex);
}

WaterState waterState() {
    if (!controlMutex) return state;
    xSemaphoreTake(controlMutex, portMAX_DELAY);
    WaterState snapshot = state;
    snapshot.output = readPumpPin();
    const uint32_t elapsed = millis() - phaseStarted;
    snapshot.remainingSeconds = elapsed < phaseDuration ? (phaseDuration - elapsed + kMsPerSecond - 1) / kMsPerSecond : 0;
    xSemaphoreGive(controlMutex);
    return snapshot;
}

const char* phaseName(WaterPhase phase) {
    switch (phase) {
        case WaterPhase::Watering: return "watering";
        case WaterPhase::Soaking: return "soaking";
        default: return "idle";
    }
}

const char* triggerName(WaterTrigger trigger) {
    switch (trigger) {
        case WaterTrigger::Manual: return "manual";
        case WaterTrigger::DrySoil: return "dry";
        case WaterTrigger::Forecast: return "forecast";
        default: return "none";
    }
}
