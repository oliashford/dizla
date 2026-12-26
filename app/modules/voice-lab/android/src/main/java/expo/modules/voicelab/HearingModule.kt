package expo.modules.voicelab

import android.net.Uri
import android.os.Bundle
import android.os.SystemClock
import expo.modules.kotlin.Promise
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File
import java.io.RandomAccessFile
import java.net.HttpURLConnection
import java.net.URL
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.security.MessageDigest
import java.util.concurrent.Executors

// Phase 0 hearing test (dizla-99w, dizla-9rk): offline Parakeet TDT 0.6B v3 (int8 ONNX) run with
// onnxruntime by our own code (Parakeet.kt): free transcription plus candidate scoring.
// Model files come unpacked from the sherpa-onnx Hugging Face mirror, pinned to one commit.
// Each file's size and SHA-256 are the ones tested on the Pixel: a truncated, changed or
// tampered download fails loudly instead of loading. A verified file gets a "<name>.sha256"
// marker so load() doesn't re-hash 650 MB every time; a file without a matching marker
// counts as missing.
private const val MODEL_NAME = "parakeet-tdt-0.6b-v3-int8"
private const val MODEL_BASE =
  "https://huggingface.co/csukuangfj/sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8/resolve/47ae16ffe8296c615b38407145d645adf5f9e8c0/"

private data class ModelFile(val size: Long, val sha256: String)

private val MODEL_FILES = linkedMapOf(
  "tokens.txt" to ModelFile(93_939L, "d58544679ea4bc6ac563d1f545eb7d474bd6cfa467f0a6e2c1dc1c7d37e3c35d"),
  "bpe.vocab" to ModelFile(117_408L, "41d5e71b3591642eff088151efd7acd4e750124cc0054c8ba9fa3245187a4804"),
  "decoder.int8.onnx" to ModelFile(11_845_274L, "0222a86147299d4dee90edf95b6d13827edb42ad8b7c9cf0b2582f030937c0b5"),
  "joiner.int8.onnx" to ModelFile(6_355_277L, "cbd02f3696e9944970111fb439d9c3fd365a80374565f13f2b9c7007d253fc98"),
  "encoder.int8.onnx" to ModelFile(653_312_901L, "269c3819b33395c9a85b68afa6378d76cb52ccb2f38cb9e657285c23e0a1ebe8"),
)

private val TOTAL_BYTES = MODEL_FILES.values.sumOf { it.size }

/** Streams the file through SHA-256; returns lowercase hex. */
private fun sha256Of(file: File): String {
  val md = MessageDigest.getInstance("SHA-256")
  file.inputStream().use { input ->
    val buf = ByteArray(1 shl 16)
    while (true) {
      val n = input.read(buf)
      if (n < 0) break
      md.update(buf, 0, n)
    }
  }
  return md.digest().joinToString("") { "%02x".format(it) }
}

private fun markerFor(target: File) = File(target.parentFile, "${target.name}.sha256")

/** True only if the file has the expected size and a marker recording the expected hash. */
private fun isVerified(target: File, spec: ModelFile): Boolean {
  if (!target.exists() || target.length() != spec.size) return false
  val marker = markerFor(target)
  return marker.exists() && marker.readText().trim() == spec.sha256
}

class HearingModule : Module() {
  // One thread for load + decode so calls never overlap; downloads get their own thread.
  private val worker = Executors.newSingleThreadExecutor()
  private var model: Parakeet? = null

  /**
   * The last take's encoder output, so transcribe() then score() on one take encodes once.
   * Keyed on the uri plus the file's length and lastModified, so a re-recorded file at the same
   * uri is encoded again. Speak records every take to the same file (speak-take.wav), so the
   * samples' SHA-256 must also be equal (far cheaper than an encode): a new take that happened to
   * match length and mtime is never served the old encoding. Only the hash is kept, never the
   * samples, so the learner's voice isn't held in memory after the take's file is deleted
   * (ruling P23). One take at a time. Only touched on `worker` (a single thread), and cleared
   * whenever the model is loaded, reloaded or closed.
   */
  private class EncodedTake(
    val uri: String,
    val length: Long,
    val lastModified: Long,
    val samplesHash: ByteArray,
    val enc: Parakeet.Encoded,
  )
  private var lastTake: EncodedTake? = null

  /** A take's file from its uri. */
  private fun takeFile(uri: String): File =
    File(Uri.parse(uri).path ?: throw CodedException("BadPath", uri, null))

  /** SHA-256 of `samples` as little-endian float32 bytes (EncodedTake's stale check, P23). */
  private fun samplesHash(samples: FloatArray): ByteArray {
    val bytes = ByteBuffer.allocate(samples.size * 4).order(ByteOrder.LITTLE_ENDIAN)
    bytes.asFloatBuffer().put(samples)
    return MessageDigest.getInstance("SHA-256").digest(bytes.array())
  }

  /** Encoder output for the take at `uri` (on `worker` only): from the cache when the file is unchanged. */
  private fun encodeTake(m: Parakeet, uri: String, file: File, samples: FloatArray): Parakeet.Encoded {
    val length = file.length()
    val lastModified = file.lastModified()
    val hash = samplesHash(samples)
    lastTake?.let {
      if (it.uri == uri && it.length == length && it.lastModified == lastModified && it.samplesHash.contentEquals(hash)) return it.enc
    }
    lastTake = null
    val enc = m.encode(samples)
    lastTake = EncodedTake(uri, length, lastModified, hash, enc)
    return enc
  }

  /** The take at `uri`: its file, and its samples (PCM16 mono, which must be at the model's rate). */
  private fun readTake(uri: String): Triple<File, FloatArray, Int> {
    val file = takeFile(uri)
    val (samples, rate) = readWav(file)
    if (rate != ParakeetFeatures.SR) throw CodedException("BadWav", "need ${ParakeetFeatures.SR} Hz, got $rate", null)
    return Triple(file, samples, rate)
  }

  @Volatile private var downloading = false

  private fun modelDir(): File {
    val ctx = appContext.reactContext ?: throw CodedException("NoContext", "React context unavailable", null)
    return File(ctx.filesDir, "asr/$MODEL_NAME")
  }

  /** Files that aren't present with the right size and a matching hash marker. */
  private fun missingFiles(dir: File): List<String> =
    MODEL_FILES.filter { (name, spec) -> !isVerified(File(dir, name), spec) }.keys.toList()

  /** Resident and peak memory of this process, in MB, from /proc/self/status. */
  private fun memoryMb(): Pair<Double, Double> {
    var rss = -1.0
    var hwm = -1.0
    File("/proc/self/status").forEachLine { line ->
      val kb = line.substringAfter(':').trim().substringBefore(' ').toDoubleOrNull()
      if (line.startsWith("VmRSS:") && kb != null) rss = kb / 1024
      if (line.startsWith("VmHWM:") && kb != null) hwm = kb / 1024
    }
    return rss to hwm
  }

  /**
   * A file with the right size but no matching marker (an install from before markers, or a
   * crash between rename and marker write) is hashed once here. If it matches, the marker is
   * written and the file is kept; if not, it is deleted so it gets downloaded again.
   */
  private fun reverifyExisting(target: File, spec: ModelFile): Boolean {
    if (isVerified(target, spec)) return true
    val marker = markerFor(target)
    if (!target.exists() || target.length() != spec.size) {
      marker.delete()
      return false
    }
    val actual = sha256Of(target)
    if (actual == spec.sha256) {
      marker.writeText(actual)
      return true
    }
    target.delete()
    marker.delete()
    return false
  }

  private fun download(dir: File) {
    if (!dir.isDirectory && !dir.mkdirs()) throw CodedException("DownloadFailed", "could not create ${dir.absolutePath}", null)
    val total = TOTAL_BYTES
    var doneBefore = 0L
    for ((name, spec) in MODEL_FILES) {
      val size = spec.size
      val target = File(dir, name)
      if (reverifyExisting(target, spec)) {
        doneBefore += size
        continue
      }
      val part = File(dir, "$name.part")
      part.delete()
      val conn = URL(MODEL_BASE + name).openConnection() as HttpURLConnection
      conn.instanceFollowRedirects = true
      conn.connectTimeout = 20_000
      conn.readTimeout = 60_000
      try {
        if (conn.responseCode != 200) throw CodedException("DownloadFailed", "$name: HTTP ${conn.responseCode}", null)
        var got = 0L
        var lastEvent = 0L
        conn.inputStream.use { input ->
          part.outputStream().use { out ->
            val buf = ByteArray(1 shl 16)
            while (true) {
              val n = input.read(buf)
              if (n < 0) break
              out.write(buf, 0, n)
              got += n
              val now = SystemClock.elapsedRealtime()
              if (now - lastEvent > 500) {
                lastEvent = now
                sendEvent("onDownloadProgress", Bundle().apply {
                  putString("file", name)
                  putDouble("bytes", (doneBefore + got).toDouble())
                  putDouble("total", total.toDouble())
                })
              }
            }
          }
        }
      } finally {
        conn.disconnect()
      }
      if (part.length() != size) {
        val got = part.length()
        part.delete()
        throw CodedException("DownloadFailed", "$name: got $got bytes, expected $size", null)
      }
      val actual = sha256Of(part)
      if (actual != spec.sha256) {
        part.delete()
        throw CodedException("ChecksumMismatch", "$name: SHA-256 expected ${spec.sha256}, got $actual", null)
      }
      markerFor(target).delete()
      if (!part.renameTo(target)) throw CodedException("DownloadFailed", "$name: could not rename .part file", null)
      markerFor(target).writeText(actual)
      doneBefore += size
    }
    sendEvent("onDownloadProgress", Bundle().apply {
      putString("file", "done")
      putDouble("bytes", total.toDouble())
      putDouble("total", total.toDouble())
    })
  }

  /** Reads a 16-bit PCM mono WAV into floats in [-1, 1]. Anything else is rejected. */
  private fun readWav(file: File): Pair<FloatArray, Int> {
    RandomAccessFile(file, "r").use { raf ->
      val bytes = ByteArray(raf.length().toInt())
      raf.readFully(bytes)
      val bb = ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN)
      if (String(bytes, 0, 4) != "RIFF" || String(bytes, 8, 4) != "WAVE") {
        throw CodedException("BadWav", "${file.name}: not a RIFF/WAVE file", null)
      }
      var pos = 12
      var rate = 0
      var channels = 0
      var bits = 0
      var format = 0
      while (pos + 8 <= bytes.size) {
        val id = String(bytes, pos, 4)
        val len = bb.getInt(pos + 4)
        val body = pos + 8
        if (id == "fmt ") {
          format = bb.getShort(body).toInt()
          channels = bb.getShort(body + 2).toInt()
          rate = bb.getInt(body + 4)
          bits = bb.getShort(body + 14).toInt()
        } else if (id == "data") {
          if (format != 1 || channels != 1 || bits != 16) {
            throw CodedException("BadWav", "${file.name}: need PCM16 mono, got format=$format ch=$channels bits=$bits", null)
          }
          val usable = minOf(len, bytes.size - body) / 2
          val samples = FloatArray(usable) { i -> bb.getShort(body + i * 2) / 32768f }
          return samples to rate
        }
        pos = body + len + (len and 1)
      }
      throw CodedException("BadWav", "${file.name}: no data chunk", null)
    }
  }

  override fun definition() = ModuleDefinition {
    Name("Hearing")

    Events("onDownloadProgress")

    OnDestroy {
      worker.execute { lastTake = null; model?.close(); model = null }
      worker.shutdown()
    }

    AsyncFunction("modelStatus") {
      val dir = modelDir()
      val missing = missingFiles(dir)
      mapOf(
        "dir" to dir.absolutePath,
        "missing" to missing,
        "ready" to missing.isEmpty(),
        "loaded" to (model != null),
        "totalBytes" to TOTAL_BYTES.toDouble(),
      )
    }

    AsyncFunction("downloadModel") { promise: Promise ->
      if (downloading) {
        promise.reject(CodedException("Busy", "A download is already running", null))
        return@AsyncFunction
      }
      downloading = true
      Thread {
        try {
          download(modelDir())
          promise.resolve(null)
        } catch (e: CodedException) {
          promise.reject(e)
        } catch (e: Exception) {
          promise.reject(CodedException("DownloadFailed", "${e.javaClass.simpleName}: ${e.message}", e))
        } finally {
          downloading = false
        }
      }.start()
    }

    AsyncFunction("load") { numThreads: Int, promise: Promise ->
      worker.execute {
        try {
          val dir = modelDir()
          val missing = missingFiles(dir)
          // Size + hash marker must match for every file before any ONNX session is created.
          if (missing.isNotEmpty()) throw CodedException("ModelMissing", "Missing, incomplete or unverified: $missing", null)
          lastTake = null
          model?.close()
          model = null
          val ctx = appContext.reactContext ?: throw CodedException("NoContext", "React context unavailable", null)
          val jointLp = ctx.assets.open("joint_lp.onnx").use { it.readBytes() }
          val t0 = SystemClock.elapsedRealtime()
          model = Parakeet(dir, numThreads, jointLp)
          val (rss, hwm) = memoryMb()
          promise.resolve(mapOf("loadMs" to (SystemClock.elapsedRealtime() - t0).toDouble(), "rssMb" to rss, "peakRssMb" to hwm))
        } catch (e: CodedException) {
          promise.reject(e)
        } catch (e: Throwable) {
          promise.reject(CodedException("LoadFailed", "${e.javaClass.simpleName}: ${e.message}", e))
        }
      }
    }

    AsyncFunction("transcribe") { uri: String, promise: Promise ->
      worker.execute {
        try {
          val m = model ?: throw CodedException("NotLoaded", "Call load() first", null)
          val (file, samples, rate) = readTake(uri)
          val t0 = SystemClock.elapsedRealtime()
          val text = m.greedy(encodeTake(m, uri, file, samples))
          val decodeMs = (SystemClock.elapsedRealtime() - t0).toDouble()
          val (rss, hwm) = memoryMb()
          promise.resolve(mapOf(
            "text" to text,
            "decodeMs" to decodeMs,
            "audioSec" to samples.size.toDouble() / rate,
            "rssMb" to rss,
            "peakRssMb" to hwm,
          ))
        } catch (e: CodedException) {
          promise.reject(e)
        } catch (e: Throwable) {
          promise.reject(CodedException("TranscribeFailed", "${e.javaClass.simpleName}: ${e.message}", e))
        }
      }
    }
    // Candidate scoring: log P(sentence | audio) for each candidate, from one encoder pass (shared
    // with a transcribe() of the same take). Also each candidate's token count, and the per-word
    // scores of candidates[0]'s best alignment.
    AsyncFunction("score") { uri: String, candidates: List<String>, promise: Promise ->
      worker.execute {
        try {
          val m = model ?: throw CodedException("NotLoaded", "Call load() first", null)
          if (candidates.isEmpty()) throw CodedException("NoCandidates", "candidates is empty", null)
          val (file, samples, rate) = readTake(uri)
          val t0 = SystemClock.elapsedRealtime()
          val enc = encodeTake(m, uri, file, samples)
          val encodeMs = (SystemClock.elapsedRealtime() - t0).toDouble()
          val t1 = SystemClock.elapsedRealtime()
          val target = m.logProbWithWords(enc, candidates[0])
          val scores = listOf(target.logProb) + candidates.drop(1).map { m.logProb(enc, it) }
          val scoreMs = (SystemClock.elapsedRealtime() - t1).toDouble()
          val tokens = listOf(target.tokens) + candidates.drop(1).map { m.tokenizer.encode(it).size }
          val (rss, hwm) = memoryMb()
          promise.resolve(mapOf(
            "scores" to scores,
            "tokens" to tokens,
            "targetWords" to target.words.map { mapOf("text" to it.text, "score" to it.score) },
            "encodeMs" to encodeMs,
            "scoreMs" to scoreMs,
            "audioSec" to samples.size.toDouble() / rate,
            "rssMb" to rss,
            "peakRssMb" to hwm,
          ))
        } catch (e: CodedException) {
          promise.reject(e)
        } catch (e: Throwable) {
          promise.reject(CodedException("ScoreFailed", "${e.javaClass.simpleName}: ${e.message}", e))
        }
      }
    }

    // Parity check against spikes/hearing-eval/onnx_scorer.py: feature stats and token ids. Also,
    // on the device, logProb via joint_lp.onnx (`fast`) against the old Kotlin normaliser
    // (`exact`) for every text, and the per-word scores of texts[0].
    AsyncFunction("parity") { uri: String, texts: List<String>, promise: Promise ->
      worker.execute {
        try {
          val m = model ?: throw CodedException("NotLoaded", "Call load() first", null)
          if (texts.isEmpty()) throw CodedException("NoTexts", "texts is empty", null)
          val (file, samples, _) = readTake(uri)
          val (feats, t) = ParakeetFeatures.compute(samples)
          val enc = encodeTake(m, uri, file, samples)
          val (fast, exact) = m.parityScores(enc, texts)
          val target = m.logProbWithWords(enc, texts[0])
          promise.resolve(mapOf(
            "fast" to fast,
            "exact" to exact,
            "targetWords" to target.words.map { mapOf("text" to it.text, "score" to it.score) },
            "frames" to t,
            "featSum" to feats.sumOf { it.toDouble() },
            "featAbsSum" to feats.sumOf { kotlin.math.abs(it.toDouble()) },
            "featHead" to feats.take(5).map { it.toDouble() },
            "tokens" to texts.map { m.tokenizer.encode(it).toList() },
          ))
        } catch (e: CodedException) {
          promise.reject(e)
        } catch (e: Throwable) {
          promise.reject(CodedException("ParityFailed", "${e.javaClass.simpleName}: ${e.message}", e))
        }
      }
    }
  }
}
