#pragma once

#include <stdint.h>

namespace pins {
constexpr uint8_t kStatusLed = 48;
constexpr uint8_t kRgbLed = 45;
constexpr uint8_t kI2cSda = 11;
constexpr uint8_t kI2cScl = 12;
constexpr uint8_t kBoot = 0;
constexpr uint8_t kSoil = 1; // A0, signal pin of the Grove A0–A1 connector.
constexpr uint8_t kPump = 18;
constexpr uint8_t kAdcBits = 12;
constexpr uint16_t kAdcMax = (1U << kAdcBits) - 1;
constexpr uint8_t kLcdAddresses[] = {
    0x21, 0x27, 0x3f, 0x20, 0x22, 0x23, 0x24, 0x25, 0x26, 0x39, 0x3a, 0x3b, 0x3c, 0x3d, 0x3e
};

}
