package expo.modules.voicelab

import android.content.Intent
import android.os.Bundle
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import expo.modules.kotlin.Promise
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/**
 * Spike helpers for pt-PT speech on Android: voice details (offline vs network, installed),
 * SSML pass-through to the engine, word-boundary events with audio frame offsets, and a
 * shortcut to the engine's "install voice data" screen.
 */
class VoiceLabModule : Module() {
  private var tts: TextToSpeech? = null
  private var initStatus: Int? = null
  private val waiting = mutableListOf<Pair<Promise, (TextToSpeech) -> Unit>>()

  private fun withTts(promise: Promise, block: (TextToSpeech) -> Unit) {
    // A failed init (e.g. engine binding timeout) is reported once, then the next call retries.
    if (initStatus != null && initStatus != TextToSpeech.SUCCESS) {
      tts?.shutdown()
      tts = null
      initStatus = null
    }
    val status = initStatus
    val engine = tts
    when {
      status == TextToSpeech.SUCCESS && engine != null -> block(engine)
      else -> {
        waiting.add(promise to block)
        if (engine == null) start()
      }
    }
  }

  private fun start() {
    val context = appContext.reactContext
      ?: throw CodedException("NO_CONTEXT", "React context unavailable", null)
    tts = TextToSpeech(context) { status ->
      initStatus = status
      val pending = waiting.toList()
      waiting.clear()
      val engine = tts
      for ((promise, block) in pending) {
        if (status == TextToSpeech.SUCCESS && engine != null) {
          try { block(engine) } catch (e: Exception) { promise.reject(CodedException("TTS_ERROR", e.message, e)) }
        } else {
          promise.reject(CodedException("TTS_INIT_FAILED", "TextToSpeech init failed with status $status", null))
        }
      }
    }.also { it.setOnUtteranceProgressListener(listener) }
  }

  private val listener = object : UtteranceProgressListener() {
    override fun onStart(utteranceId: String) {}

    override fun onRangeStart(utteranceId: String, start: Int, end: Int, frame: Int) {
      sendEvent("onWord", mapOf("id" to utteranceId, "charIndex" to start, "charLength" to end - start, "frame" to frame))
    }

    override fun onDone(utteranceId: String) {
      sendEvent("onDone", mapOf("id" to utteranceId, "interrupted" to false))
    }

    override fun onStop(utteranceId: String, interrupted: Boolean) {
      sendEvent("onDone", mapOf("id" to utteranceId, "interrupted" to true))
    }

    @Deprecated("Deprecated in Java")
    override fun onError(utteranceId: String) {
      sendEvent("onError", mapOf("id" to utteranceId, "code" to -1))
    }

    override fun onError(utteranceId: String, errorCode: Int) {
      sendEvent("onError", mapOf("id" to utteranceId, "code" to errorCode))
    }
  }

  override fun definition() = ModuleDefinition {
    Name("VoiceLab")

    Events("onWord", "onDone", "onError")

    OnDestroy {
      tts?.shutdown()
      tts = null
    }

    AsyncFunction("configureAudio") { promise: Promise -> promise.resolve(null) }

    AsyncFunction("getVoiceDetails") { promise: Promise ->
      withTts(promise) { engine ->
        val voices = engine.voices
          ?: throw CodedException("NO_VOICES", "Engine ${engine.defaultEngine} returned no voices", null)
        promise.resolve(voices.map { v ->
          mapOf(
            "id" to v.name,
            "name" to v.name,
            "language" to v.locale.toLanguageTag(),
            "quality" to v.quality,
            "latency" to v.latency,
            "networkRequired" to v.isNetworkConnectionRequired,
            "notInstalled" to v.features.contains(TextToSpeech.Engine.KEY_FEATURE_NOT_INSTALLED),
            "engine" to engine.defaultEngine,
          )
        })
      }
    }

    // Text is passed to the engine unchanged; whether <speak>/<break> is honoured is what we test.
    AsyncFunction("speakSsml") { id: String, ssml: String, voiceId: String?, rate: Double, promise: Promise ->
      withTts(promise) { engine ->
        if (voiceId != null) {
          val voice = engine.voices?.firstOrNull { it.name == voiceId }
            ?: throw CodedException("VOICE_NOT_FOUND", "No Android voice named $voiceId", null)
          val result = engine.setVoice(voice)
          if (result != TextToSpeech.SUCCESS) {
            throw CodedException("SET_VOICE_FAILED", "setVoice($voiceId) returned $result", null)
          }
        }
        engine.setSpeechRate(rate.toFloat())
        val result = engine.speak(ssml, TextToSpeech.QUEUE_FLUSH, Bundle(), id)
        if (result != TextToSpeech.SUCCESS) {
          throw CodedException("SPEAK_FAILED", "speak() returned $result", null)
        }
        promise.resolve(null)
      }
    }

    AsyncFunction("stop") { promise: Promise ->
      withTts(promise) { engine ->
        engine.stop()
        promise.resolve(null)
      }
    }

    AsyncFunction("openInstallVoiceData") { promise: Promise ->
      withTts(promise) { engine ->
        val intent = Intent(TextToSpeech.Engine.ACTION_INSTALL_TTS_DATA)
          .setPackage(engine.defaultEngine)
          .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        val activity = appContext.currentActivity
          ?: throw CodedException("NO_ACTIVITY", "No current activity to launch the install screen", null)
        activity.startActivity(intent)
        promise.resolve(null)
      }
    }
  }
}
