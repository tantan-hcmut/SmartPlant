#include "dht20_sensor.h"

#include <DHT20.h>
#include <math.h>
#include "settings.h"

namespace {
constexpr float kMinTemperature = -40.0f;
constexpr float kMaxTemperature = 85.0f;
constexpr float kMaxHumidity = limits::kFullPercent;
}

AirReading readAir() {
    static DHT20 dht(&Wire);
    AirReading reading{};
    reading.sampled = true;
    reading.error = dht.read();
    if (reading.error != DHT20_ERROR_CONNECT) reading.address = dht.getAddress();
    if (reading.error != DHT20_OK) return reading;
    const float temperature = dht.getTemperature();
    const float humidity = dht.getHumidity();
    reading.valid = isfinite(temperature) && temperature >= kMinTemperature && temperature <= kMaxTemperature &&
                    isfinite(humidity) && humidity >= 0 && humidity <= kMaxHumidity;
    if (!reading.valid) return reading;
    reading.temperature = temperature;
    reading.humidity = humidity;
    return reading;
}
