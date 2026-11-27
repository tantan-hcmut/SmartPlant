#include "factory_reset.h"

#include <Preferences.h>

namespace {
constexpr char kResetNamespace[] = "sp-reset";
constexpr char kPending[] = "pending";
constexpr const char* kConfigNamespaces[] = {
    "sp-controls", "sp-control", "sp-net", "sp-access", "sp-owner", "sp-ota"
};
}

bool markFactoryReset() {
    Preferences reset;
    return reset.begin(kResetNamespace, false) && reset.putBool(kPending, true) != 0;
}

bool applyFactoryReset() {
    Preferences reset;
    if (!reset.begin(kResetNamespace, false)) return false;
    if (!reset.getBool(kPending, false)) return true;
    for (const auto* name : kConfigNamespaces) {
        Preferences config;
        if (!config.begin(name, false) || !config.clear()) return false;
    }
    return reset.remove(kPending);
}
