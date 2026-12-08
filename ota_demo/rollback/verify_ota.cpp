#include <cstdlib>
#include <sdkconfig.h>

static_assert(CONFIG_BOOTLOADER_APP_ROLLBACK_ENABLE, "Bootloader rollback must be enabled");
static_assert(CONFIG_APP_ROLLBACK_ENABLE, "Application rollback must be enabled");

extern "C" bool verifyOta() {
    // Exercise a real startup panic while the OTA image is still pending verification.
    std::abort();
}
