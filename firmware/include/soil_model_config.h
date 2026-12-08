#pragma once

#include <stddef.h>
#include <stdint.h>

// Inference contract shipped with soil_forecast_v5.
namespace soil_model {
inline constexpr uint32_t kStepMinutes = 10;
inline constexpr uint32_t kQuietHistoryMinutes = 120;
inline constexpr uint32_t kSoakMinutes = 30;
inline constexpr uint32_t kForecastMinutes = 60;
inline constexpr size_t kHistoryCount = kQuietHistoryMinutes / kStepMinutes + 1;

inline constexpr float kTrend30[] = {-1.8f, -0.6f, 0.6f, 1.8f};
inline constexpr float kTrend90[] = {
    -0.32727273f, -0.25454545f, -0.18181818f, -0.10909091f, -0.03636364f,
     0.03636364f,  0.10909091f,  0.18181818f,  0.25454545f,  0.32727273f
};
inline constexpr float kCorrection[] = {-0.2f, 0.0f, 0.2f, 0.4f, -0.4f};
inline constexpr float kMinimum[] = {-25.639772f, -26.394701f, -3.069307f};
inline constexpr float kMaximum[] = {34.788334f, 21.250069f, 3.145724f};
inline constexpr float kReferenceFeatures[] = {-6.3157897f, -4.3660288f, -0.5263158f};
inline constexpr float kReferenceDelta = -3.06771755f;
inline constexpr size_t kFeatureCount = sizeof(kReferenceFeatures) / sizeof(float);
inline constexpr float kWarningBand = 45.0f - 35.0f;
inline constexpr float kWarningMargin = 0.35f;
}
