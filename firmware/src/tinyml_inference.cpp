#include "tinyml_inference.h"

#include <algorithm>
#include <limits>
#include <math.h>
#include "settings.h"
#include "soil_model_config.h"
#include "soil_model_data.h"
#include <tensorflow/lite/micro/micro_interpreter.h>
#include <tensorflow/lite/micro/micro_mutable_op_resolver.h>
#include <tensorflow/lite/schema/schema_generated.h>

namespace {
using namespace soil_model;
constexpr uint32_t kSecondsPerMinute = 60;
constexpr uint32_t kHalfStepMs = secondsToMs(kStepMinutes * kSecondsPerMinute / 2);
constexpr uint32_t kModelSoakMs = secondsToMs(kSoakMinutes * kSecondsPerMinute);
constexpr uint32_t kSampleSlipMs = secondsToMs(kSecondsPerMinute);
constexpr size_t kTensorArenaBytes = 12 * 1024;
constexpr size_t kModelOperations = 3;

alignas(16) uint8_t arena[kTensorArenaBytes];
tflite::MicroInterpreter* interpreter;
ForecastState state;
float history[kHistoryCount];
uint32_t lastHalfStep;
uint32_t lastWatering;
bool hadWatering;
bool takingSamples;
bool hasHalf;
float half;

template <size_t N>
float weighted(const float (&weights)[N]) {
    float result = 0;
    for (size_t i = 0; i < N; ++i) result += weights[i] * history[kHistoryCount - N + i];
    return result;
}

bool invoke(const float (&features)[kFeatureCount], float& result) {
    TfLiteTensor* input = interpreter->input(0);
    for (size_t i = 0; i < kFeatureCount; ++i) {
        const int quantized = lroundf(features[i] / input->params.scale) + input->params.zero_point;
        input->data.int8[i] = static_cast<int8_t>(std::clamp(quantized,
            static_cast<int>(std::numeric_limits<int8_t>::min()), static_cast<int>(std::numeric_limits<int8_t>::max())));
    }
    if (interpreter->Invoke() != kTfLiteOk) return false;
    const TfLiteTensor* output = interpreter->output(0);
    result = (output->data.int8[0] - output->params.zero_point) * output->params.scale;
    return isfinite(result);
}

void resetTinyMl() {
    state.valid = false;
    state.provisional = false;
    state.outsideRange = false;
    state.samples = 0;
    std::fill_n(history, kHistoryCount, 0.0f);
    hasHalf = false;
    takingSamples = false;
}

void recordFrame(uint32_t now, float current) {
    std::move(history + 1, history + kHistoryCount, history);
    history[kHistoryCount - 1] = current;
    if (state.samples < kHistoryCount) ++state.samples;
    state.provisional = state.samples < kHistoryCount;
    state.valid = false;
    state.outsideRange = false;

    const float features[kFeatureCount] = {weighted(kTrend30), weighted(kTrend90), weighted(kCorrection)};
    if (!state.provisional) {
        for (size_t i = 0; i < kFeatureCount; ++i) {
            if (features[i] < kMinimum[i] || features[i] > kMaximum[i]) {
                state.outsideRange = true;
                return;
            }
        }
    }

    float delta;
    if (!invoke(features, delta)) {
        state.healthy = false;
        return;
    }
    state.percent = std::clamp(current + delta, 0.0f, static_cast<float>(limits::kFullPercent));
    state.soilAtStart = current;
    state.predictedAt = now;
    state.valid = true;
}
}

void beginTinyMl() {
    const auto* model = tflite::GetModel(g_soil_model_data);
    if (model->version() != TFLITE_SCHEMA_VERSION) return;
    static tflite::MicroMutableOpResolver<kModelOperations> resolver;
    if (resolver.AddFullyConnected() != kTfLiteOk || resolver.AddReshape() != kTfLiteOk ||
        resolver.AddQuantize() != kTfLiteOk) return;
    static tflite::MicroInterpreter engine(model, resolver, arena, sizeof(arena));
    interpreter = &engine;
    if (interpreter->AllocateTensors() != kTfLiteOk) return;
    const TfLiteTensor* input = interpreter->input(0);
    const TfLiteTensor* output = interpreter->output(0);
    if (input->type != kTfLiteInt8 || input->bytes != kFeatureCount || input->params.scale <= 0 ||
        output->type != kTfLiteInt8 || output->bytes != 1 || output->params.scale <= 0) return;

    state.healthy = invoke(kReferenceFeatures, state.reference) &&
                    fabsf(state.reference - kReferenceDelta) <= output->params.scale;
}

void updateTinyMl(uint32_t now, const SoilReading& soil, bool watering) {
    if (!state.healthy) return;
    if (watering) {
        hadWatering = true;
        lastWatering = now;
    }
    if (!soil.sampled || watering || (hadWatering && now - lastWatering < kModelSoakMs)) {
        resetTinyMl();
        return;
    }
    if (!takingSamples || now - lastHalfStep > kHalfStepMs + kSampleSlipMs) {
        resetTinyMl();
        takingSamples = true;
        lastHalfStep = now;
        recordFrame(now, soil.percent);
        return;
    }
    if (now - lastHalfStep < kHalfStepMs) return;
    lastHalfStep += kHalfStepMs;
    if (!hasHalf) {
        hasHalf = true;
        half = soil.percent;
        return;
    }
    hasHalf = false;
    recordFrame(now, (half + soil.percent) * 0.5f);
}

const ForecastState& forecastState() {
    return state;
}
