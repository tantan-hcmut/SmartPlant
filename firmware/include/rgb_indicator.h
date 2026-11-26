#pragma once

#include <stdint.h>

struct AppConfig;
struct WaterState;

void beginRgb();
void setRgb(uint32_t color, uint8_t brightness);
void renderRgb(const AppConfig& config, const WaterState& water, bool soilSampled, bool fault);
uint32_t rgbColor();
