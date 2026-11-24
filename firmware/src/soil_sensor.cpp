#include "soil_sensor.h"

#include <Arduino.h>
#include <algorithm>
#include "board_pins.h"
#include "settings.h"

namespace {
constexpr size_t kMedianSamples = 25;
constexpr uint32_t kSampleSpacingMs = 2;
constexpr uint16_t kWetReferenceAdc = 1445;
static_assert(kWetReferenceAdc > 0 && kWetReferenceAdc <= pins::kAdcMax);
}

void beginSoilSensor() {
    pinMode(pins::kSoil, INPUT);
    analogReadResolution(pins::kAdcBits);
    analogSetPinAttenuation(pins::kSoil, ADC_11db);
}

SoilReading readSoil() {
    int samples[kMedianSamples];
    samples[0] = analogRead(pins::kSoil);
    for (size_t i = 1; i < kMedianSamples; ++i) {
        delay(kSampleSpacingMs);
        samples[i] = analogRead(pins::kSoil);
    }
    std::sort(samples, samples + kMedianSamples);
    SoilReading reading{};
    reading.sampled = true;
    reading.measuredAt = millis();
    reading.raw = samples[kMedianSamples / 2];
    reading.adcSpread = samples[kMedianSamples * 3 / 4] - samples[kMedianSamples / 4];
    const uint16_t calibratedAdc = std::min(reading.raw, kWetReferenceAdc);
    reading.percent = static_cast<float>(calibratedAdc) * limits::kFullPercent / kWetReferenceAdc;
    return reading;
}

