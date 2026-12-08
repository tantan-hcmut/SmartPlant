#pragma once

#include "settings.h"
#include "soil_sensor.h"

enum class WaterPhase : uint8_t { Idle, Watering, Soaking };
enum class WaterTrigger : uint8_t { None, Manual, DrySoil, Forecast };

struct WaterState {
    WaterMode mode = WaterMode::Manual;
    WaterPhase phase = WaterPhase::Idle;
    WaterTrigger trigger = WaterTrigger::None;
    bool pump = false;
    bool output = false;
    bool manual = false;
    bool timed = false;
    bool maintenance = false;
    bool aiPaused = false;
    bool needsWater = false;
    bool healthy = false;
    uint16_t remainingSeconds = 0;
};

bool beginWatering(const AppConfig& config);
void setWateringConfig(const AppConfig& config);
void setWateringReadings(const SoilReading& soil, bool forecastValid, float forecast);
bool requestPump(bool on, uint16_t seconds = 0);
void setPumpMaintenance(bool active);
bool setAiPause(bool active);
WaterState waterState();
const char* phaseName(WaterPhase phase);
const char* triggerName(WaterTrigger trigger);
