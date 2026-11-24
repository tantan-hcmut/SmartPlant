"""Export the fitted forecast for TensorFlow Lite Micro and run its INT8 graph."""

from pathlib import Path
from tempfile import TemporaryDirectory

import numpy as np
import tensorflow as tf

from .dataset import FEATURES, FEATURE_WEIGHTS, LOOKBACK_MINUTES, QUIET_HISTORY_MINUTES, STEP_MINUTES

MODEL_FILE = "soil_forecast_int8.tflite"
HEADER_FILE = "soil_model_data.h"
CALIBRATION_TAIL = 0.005


def calibration_bounds(train_features: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    lower, upper = np.quantile(train_features, (CALIBRATION_TAIL, 1 - CALIBRATION_TAIL), axis=0)
    return lower.astype(np.float32), upper.astype(np.float32)


def convert_int8(model: tf.keras.Model, train_features: np.ndarray) -> bytes:
    # Freeze Keras variables for the TFLite calibrator.
    weights = [tf.constant(variable.numpy()) for variable in model.trainable_variables]
    state = [tf.constant(variable.numpy()) for variable in model.non_trainable_variables]

    @tf.function(
        input_signature=[tf.TensorSpec((1, len(FEATURES)), tf.float32, name="features")],
        autograph=False,
    )
    def serve(features):
        output, _ = model.stateless_call(weights, state, features, training=False)
        return {"delta_60_pp": output}

    def representative_data():
        features = np.clip(train_features, *calibration_bounds(train_features))
        positions = np.linspace(0, len(train_features) - 1, num=min(512, len(train_features)), dtype=int)
        extrema = np.r_[features.argmin(axis=0), features.argmax(axis=0)]
        for position in np.union1d(positions, extrema):
            yield [features[position : position + 1]]

    with TemporaryDirectory(prefix="smartplant-tflite-") as directory:
        saved_model = str(Path(directory) / "saved")
        tf.saved_model.save(tf.Module(), saved_model, signatures={"serving_default": serve})
        converter = tf.lite.TFLiteConverter.from_saved_model(saved_model)
        converter.optimizations = [tf.lite.Optimize.DEFAULT]
        converter.representative_dataset = representative_data
        converter.target_spec.supported_ops = [tf.lite.OpsSet.TFLITE_BUILTINS_INT8]
        # Use per-tensor weights for the firmware's Dense kernel.
        converter._experimental_disable_per_channel_quantization_for_dense_layers = True
        converter.inference_input_type = tf.int8
        converter.inference_output_type = tf.int8
        return converter.convert()


def open_interpreter(content: bytes) -> tf.lite.Interpreter:
    interpreter = tf.lite.Interpreter(
        model_content=content,
        num_threads=1,
        experimental_op_resolver_type=tf.lite.experimental.OpResolverType.BUILTIN_WITHOUT_DEFAULT_DELEGATES,
    )
    interpreter.allocate_tensors()
    inputs = interpreter.get_input_details()
    outputs = interpreter.get_output_details()
    if (
        len(inputs) != 1
        or len(outputs) != 1
        or list(inputs[0]["shape"]) != [1, len(FEATURES)]
        or list(outputs[0]["shape"]) != [1, 1]
        or inputs[0]["dtype"] != np.int8
        or outputs[0]["dtype"] != np.int8
        or any(np.issubdtype(tensor["dtype"], np.floating) for tensor in interpreter.get_tensor_details())
    ):
        raise ValueError("Unexpected input/output shape or a non-integer tensor in the export.")
    quantization(inputs[0])
    quantization(outputs[0])
    return interpreter


def quantization(details: dict) -> dict:
    scale, zero_point = details["quantization"]
    if not np.isfinite(scale) or scale <= 0:
        raise ValueError("Missing or invalid INT8 quantization scale.")
    return {
        "dtype": "int8",
        "scale": float(scale),
        "zero_point": int(zero_point),
        "real_min": float((-128 - zero_point) * scale),
        "real_max": float((127 - zero_point) * scale),
    }


def predict_int8(interpreter: tf.lite.Interpreter, features: np.ndarray) -> np.ndarray:
    input_details = interpreter.get_input_details()[0]
    output_details = interpreter.get_output_details()[0]
    input_scale, input_zero = input_details["quantization"]
    output_scale, output_zero = output_details["quantization"]
    encoded = np.clip(np.floor(features / input_scale + 0.5) + input_zero, -128, 127).astype(np.int8)
    result = np.empty(len(encoded), dtype=np.float32)
    for index, row in enumerate(encoded):
        interpreter.set_tensor(input_details["index"], row.reshape(1, len(FEATURES)))
        interpreter.invoke()
        value = int(interpreter.get_tensor(output_details["index"])[0, 0])
        result[index] = (value - output_zero) * output_scale
    return result


def make_header(content: bytes) -> bytes:
    lines = [
        "// Generated from soil_forecast_int8.tflite.",
        "#pragma once",
        "",
        "alignas(16) static const unsigned char g_soil_model_data[] = {",
    ]
    for start in range(0, len(content), 12):
        chunk = content[start : start + 12]
        lines.append("    " + ", ".join(f"0x{value:02x}" for value in chunk) + ",")
    lines.extend(
        [
            "};",
            "static constexpr unsigned int g_soil_model_data_len = sizeof(g_soil_model_data);",
            f"static constexpr unsigned int g_soil_model_feature_count = {len(FEATURES)};",
            f"static constexpr unsigned int g_soil_model_step_minutes = {STEP_MINUTES};",
            f"static constexpr unsigned int g_soil_model_history_count = {QUIET_HISTORY_MINUTES // STEP_MINUTES + 1};",
            "static constexpr unsigned int g_soil_model_lookback_minutes[] = {"
            + ", ".join(map(str, LOOKBACK_MINUTES)) + "};",
            "",
        ]
    )
    lines.extend([
        "// Pass 13 valid ten-minute medians in order, oldest to newest.",
        "static inline void soil_model_features(",
        "    const float (&history)[g_soil_model_history_count],",
        "    float (&features)[g_soil_model_feature_count]) {",
    ])
    for index, (feature, weights) in enumerate(zip(FEATURES, FEATURE_WEIGHTS)):
        values = ", ".join(f"{value:.9e}f" for value in weights)
        lines.extend([
            f"    // {feature}",
            f"    static constexpr float weights_{index}[] = {{{values}}};",
            f"    features[{index}] = 0.0f;",
            f"    for (unsigned int i = 0; i < {len(weights)}; ++i) {{",
            f"        features[{index}] += weights_{index}[i] * history[g_soil_model_history_count - {len(weights)} + i];",
            "    }",
        ])
    lines.extend(["}", ""])
    return "\n".join(lines).encode("ascii")
