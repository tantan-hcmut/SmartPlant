#pragma once

#include <stdint.h>
#include "soil_sensor.h"

struct ForecastState {
    bool healthy = false;
    bool valid = false;
    bool provisional = false;
    bool outsideRange = false;
    uint8_t samples = 0;
    float percent = 0.0f;
    float reference = 0.0f;
    float soilAtStart = 0.0f;
    uint32_t predictedAt = 0;
    bool usableForWatering() const { return valid; }
};

void beginTinyMl();
void updateTinyMl(uint32_t now, const SoilReading& soil, bool watering);
const ForecastState& forecastState();
