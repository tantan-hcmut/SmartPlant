#pragma once
#include <stdint.h>

struct AirReading {
    bool valid = false;
    bool sampled = false;
    float temperature = 0.0f;
    float humidity = 0.0f;
    int error = 0;
    uint8_t address = 0;
};

AirReading readAir();
