#pragma once

#include <ArduinoJson.h>
#include "dht20_sensor.h"
#include "soil_sensor.h"
#include "tinyml_inference.h"
#include "watering_controller.h"
#include "wifi_setup.h"

inline constexpr size_t kStatusJsonCapacity = 4000;

void writeReadings(JsonObject out, const AirReading& air, const SoilReading& soil,
                   const ForecastState& forecast, uint32_t now);
void writeWater(JsonObject out, const WaterState& water);
void writeBoardStatus(JsonObject out, const WifiSetup& wifi, const AirReading& air,
                      const SoilReading& soil, const WaterState& water,
                      const ForecastState& forecast, uint32_t now);
