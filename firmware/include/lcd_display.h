#pragma once

#include <Arduino.h>

struct AppConfig;
struct AirReading;
struct SoilReading;
struct WaterState;
class WifiSetup;

void beginLcd();
void showLcd(const char* first, const char* second, bool backlight);
void renderLcd(const AppConfig& config, const AirReading& air, const SoilReading& soil,
               const WaterState& water, const WifiSetup& wifi, uint32_t now);
uint8_t detectedLcdAddress();
bool lcdBacklightOn();
String lcdText(uint8_t row);
