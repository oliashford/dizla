# onnxruntime's native library finds its Java classes by name over JNI
# (e.g. ai/onnxruntime/OnnxJavaType). R8 renaming them in release builds
# makes the first transcription crash, so keep the whole package as-is.
-keep class ai.onnxruntime.** { *; }
