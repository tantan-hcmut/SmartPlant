#include "pump_driver.h"

#include <driver/gpio.h>
#include "board_pins.h"

namespace {
constexpr auto kPumpPin = static_cast<gpio_num_t>(pins::kPump);
}

void beginPump() {
    gpio_set_level(kPumpPin, 0);
    gpio_pulldown_en(kPumpPin);
    gpio_set_direction(kPumpPin, GPIO_MODE_INPUT_OUTPUT);
}

void drivePump(bool on) {
    gpio_set_level(kPumpPin, on ? 1 : 0);
}

bool readPumpPin() {
    return gpio_get_level(kPumpPin) == 1;
}
