#include "mqtt_indicator.h"

#include <Arduino.h>
#include "board_pins.h"

namespace {
bool lit;
}

void beginSingleLed() {
    pinMode(pins::kStatusLed, OUTPUT);
    digitalWrite(pins::kStatusLed, LOW);
}

void setSingleLed(bool on) {
    if (on == lit) return;
    digitalWrite(pins::kStatusLed, on ? HIGH : LOW);
    lit = on;
}

bool singleLedOn() {
    return lit;
}
