package expo.modules.voicelab

import android.net.Uri
import android.os.Bundle
import android.os.SystemClock
import com.k2fsa.sherpa.onnx.OfflineModelConfig
import com.k2fsa.sherpa.onnx.OfflineRecognizer
import com.k2fsa.sherpa.onnx.OfflineRecognizerConfig
import com.k2fsa.sherpa.onnx.OfflineTransducerModelConfig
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
import java.util.concurrent.Executors

// Phase 0 hearing test (dizla-99w): offline Parakeet TDT 0.6B v3 (int8) via sherpa-onnx.
// Model files come unpacked from the sherpa-onnx Hugging Face mirror; sizes are the ones
// verified on the Mac, so a truncated or changed download fails loudly instead of loading.
private const val MODEL_NAME = "parakeet-tdt-0.6b-v3-int8"
private const val MODEL_BASE =
  "https://huggingface.co/csukuangfj/sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8/resolve/main/"
private val MODEL_FILES = linkedMapOf(
  "tokens.txt" to 93_939L,
  "decoder.int8.onnx" to 11_845_274L,
  "joiner.int8.onnx" to 6_355_277L,
  "encoder.int8.onnx" to 653_312_901L,
)

class HearingModule : Module() {
  // One thread for load + decode so calls never overlap; downloads get their own thread.
  private val worker = Executors.newSingleThreadExecutor()
  private var recognizer: OfflineRecognizer? = null
  @Volatile private var downloading = false

  private fun modelDir(): File {
    val ctx = appContext.reactContext ?: throw CodedException("NoContext", "React context unavailable", null)
    return File(ctx.filesDir, "asr/$MODEL_NAME")
  }

  private fun missingFiles(dir: File): List<String> =
    MODEL_FILES.filter { (name, size) -> File(dir, name).let { !it.exists() || it.length() != size } }.keys.toList()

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

  private fun download(dir: File) {
    dir.mkdirs()
    val total = MODEL_FILES.values.sum()
    var doneBefore = MODEL_FILES.filter { (n, s) -> File(dir, n).length() == s }.values.sum()
    for ((name, size) in MODEL_FILES) {
      val target = File(dir, name)
      if (target.exists() && target.length() == size) continue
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
        throw CodedException("DownloadFailed", "$name: got ${part.length()} bytes, expected $size", null)
      }
      if (!part.renameTo(target)) throw CodedException("DownloadFailed", "$name: could not rename .part file", null)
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
      worker.execute { recognizer?.release(); recognizer = null }
      worker.shutdown()
    }

    AsyncFunction("modelStatus") {
      val dir = modelDir()
      val missing = missingFiles(dir)
      mapOf(
        "dir" to dir.absolutePath,
        "missing" to missing,
        "ready" to missing.isEmpty(),
        "loaded" to (recognizer != null),
        "totalBytes" to MODEL_FILES.values.sum().toDouble(),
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
          if (missing.isNotEmpty()) throw CodedException("ModelMissing", "Missing or incomplete: $missing", null)
          recognizer?.release()
          recognizer = null
          val t0 = SystemClock.elapsedRealtime()
          val config = OfflineRecognizerConfig(
            modelConfig = OfflineModelConfig(
              transducer = OfflineTransducerModelConfig(
                encoder = File(dir, "encoder.int8.onnx").absolutePath,
                decoder = File(dir, "decoder.int8.onnx").absolutePath,
                joiner = File(dir, "joiner.int8.onnx").absolutePath,
              ),
              tokens = File(dir, "tokens.txt").absolutePath,
              numThreads = numThreads,
              modelType = "nemo_transducer",
              debug = false,
            ),
          )
          recognizer = OfflineRecognizer(config = config)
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
          val rec = recognizer ?: throw CodedException("NotLoaded", "Call load() first", null)
          val path = Uri.parse(uri).path ?: throw CodedException("BadPath", uri, null)
          val (samples, rate) = readWav(File(path))
          val t0 = SystemClock.elapsedRealtime()
          val stream = rec.createStream()
          try {
            stream.acceptWaveform(samples, rate)
            rec.decode(stream)
            val text = rec.getResult(stream).text
            val decodeMs = (SystemClock.elapsedRealtime() - t0).toDouble()
            val (rss, hwm) = memoryMb()
            promise.resolve(mapOf(
              "text" to text,
              "decodeMs" to decodeMs,
              "audioSec" to samples.size.toDouble() / rate,
              "rssMb" to rss,
              "peakRssMb" to hwm,
            ))
          } finally {
            stream.release()
          }
        } catch (e: CodedException) {
          promise.reject(e)
        } catch (e: Throwable) {
          promise.reject(CodedException("TranscribeFailed", "${e.javaClass.simpleName}: ${e.message}", e))
        }
      }
    }
  }
}
