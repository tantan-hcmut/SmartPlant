#include "rgb_indicator.h"

#include <Adafruit_NeoPixel.h>
#include "board_pins.h"
#include "ota_manager.h"
#include "watering_controller.h"

namespace {
Adafruit_NeoPixel pixel(1, pins::kRgbLed, NEO_GRB + NEO_KHZ800);
uint32_t currentColor;
uint8_t currentBrightness;

LightState chooseColor(const WaterState& water, bool fault) {
    switch (otaState().stage) {
        case OtaStage::Preparing: return LightState::OtaPreparing;
        case OtaStage::Receiving: return LightState::OtaReceiving;
        case OtaStage::Verifying:
        case OtaStage::Rebooting: return LightState::OtaVerifying;
        case OtaStage::Success: return LightState::OtaSuccess;
        case OtaStage::RolledBack:
        case OtaStage::Failure: return LightState::OtaFailure;
        default: break;
    }
    if (fault) return LightState::Fault;
    if (water.output) return LightState::Pumping;
    return water.needsWater ? LightState::NeedsWater : LightState::Healthy;
}
}

void beginRgb() {
    pixel.begin();
    pixel.clear();
    pixel.show();
}

void setRgb(uint32_t color, uint8_t brightness) {
    if (brightness == 0) color = 0;
    if (color == currentColor && brightness == currentBrightness) return;
    currentColor = color;
    currentBrightness = brightness;
    pixel.setBrightness((UINT8_MAX * brightness + limits::kFullPercent / 2) / limits::kFullPercent);
    pixel.setPixelColor(0, color);
    pixel.show();
}

void renderRgb(const AppConfig& config, const WaterState& water, bool soilSampled, bool fault) {
    const bool show = config.rgbLed && (soilSampled || otaState().stage != OtaStage::Idle || fault);
    const size_t color = static_cast<size_t>(chooseColor(water, fault));
    setRgb(show ? config.colors[color] : 0, config.rgbBrightness);
}

uint32_t rgbColor() {
    return currentColor;
}
