#pragma once

#include <stdint.h>

struct SoilReading {
    bool sampled = false;
    uint16_t raw = 0;
    float percent = 0.0f;
    uint32_t measuredAt = 0;
    uint16_t adcSpread = 0;
};

void beginSoilSensor();
SoilReading readSoil();
