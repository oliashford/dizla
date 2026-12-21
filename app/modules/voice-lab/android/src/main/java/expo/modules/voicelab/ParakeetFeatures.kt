package expo.modules.voicelab

import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.exp
import kotlin.math.ln
import kotlin.math.sqrt

/**
 * NeMo AudioToMelSpectrogramPreprocessor for parakeet-tdt-0.6b-v3, written out by hand.
 * Must match spikes/hearing-eval/onnx_scorer.py `features()` number for number:
 * pre-emphasis 0.97, centred zero-padded STFT (n_fft 512, symmetric Hann 400, hop 160),
 * power spectrum, Slaney mel (128 bands), log(x + 2^-24), per-band mean/std (ddof=1) + 1e-5.
 */
object ParakeetFeatures {
  const val SR = 16000
  private const val N_FFT = 512
  private const val WIN = 400
  private const val HOP = 160
  const val N_MELS = 128
  private const val PREEMPH = 0.97
  private const val LOG_GUARD = 5.9604644775390625e-8 // 2^-24
  private const val STD_EPS = 1e-5
  private const val N_BINS = N_FFT / 2 + 1

  private val window: DoubleArray = DoubleArray(N_FFT).also { w ->
    val off = (N_FFT - WIN) / 2
    for (n in 0 until WIN) w[off + n] = 0.5 - 0.5 * cos(2.0 * PI * n / (WIN - 1)) // numpy.hanning
  }

  /** librosa.filters.mel(sr=16000, n_fft=512, n_mels=128, htk=False, norm="slaney"), rounded to float32 like numpy. */
  private val melBank: Array<FloatArray> = run {
    val fSp = 200.0 / 3
    val minLogHz = 1000.0
    val minLogMel = minLogHz / fSp
    val logStep = ln(6.4) / 27.0
    fun hzToMel(hz: Double) = if (hz >= minLogHz) minLogMel + ln(hz / minLogHz) / logStep else hz / fSp
    fun melToHz(m: Double) = if (m >= minLogMel) minLogHz * exp(logStep * (m - minLogMel)) else fSp * m
    val lo = hzToMel(0.0)
    val hi = hzToMel(SR / 2.0)
    val edges = DoubleArray(N_MELS + 2) { i -> melToHz(lo + (hi - lo) * i / (N_MELS + 1)) }
    Array(N_MELS) { m ->
      val norm = 2.0 / (edges[m + 2] - edges[m])
      FloatArray(N_BINS) { k ->
        val f = k * SR.toDouble() / N_FFT
        val lower = (f - edges[m]) / (edges[m + 1] - edges[m])
        val upper = (edges[m + 2] - f) / (edges[m + 2] - edges[m + 1])
        (maxOf(0.0, minOf(lower, upper)) * norm).toFloat()
      }
    }
  }

  /** In-place iterative radix-2 FFT of length N_FFT. */
  private fun fft(re: DoubleArray, im: DoubleArray) {
    val n = re.size
    var j = 0
    for (i in 1 until n) {
      var bit = n shr 1
      while (j and bit != 0) { j = j xor bit; bit = bit shr 1 }
      j = j xor bit
      if (i < j) {
        var t = re[i]; re[i] = re[j]; re[j] = t
        t = im[i]; im[i] = im[j]; im[j] = t
      }
    }
    var len = 2
    while (len <= n) {
      val ang = -2.0 * PI / len
      for (i in 0 until n step len) {
        for (k in 0 until len / 2) {
          val wr = cos(ang * k)
          val wi = kotlin.math.sin(ang * k)
          val ar = re[i + k + len / 2]
          val ai = im[i + k + len / 2]
          val tr = ar * wr - ai * wi
          val ti = ar * wi + ai * wr
          re[i + k + len / 2] = re[i + k] - tr
          im[i + k + len / 2] = im[i + k] - ti
          re[i + k] += tr
          im[i + k] += ti
        }
      }
      len = len shl 1
    }
  }

  /** Returns features laid out as (128, T) row-major, plus T. */
  fun compute(audio: FloatArray): Pair<FloatArray, Int> {
    require(audio.isNotEmpty()) { "empty audio" }
    val pad = N_FFT / 2
    val x = DoubleArray(audio.size + 2 * pad)
    x[pad] = audio[0].toDouble()
    for (i in 1 until audio.size) x[pad + i] = audio[i] - PREEMPH * audio[i - 1]
    val nFrames = 1 + (x.size - N_FFT) / HOP
    val valid = minOf(nFrames, audio.size / HOP + 1)
    val mel = Array(N_MELS) { DoubleArray(valid) }
    val re = DoubleArray(N_FFT)
    val im = DoubleArray(N_FFT)
    val power = DoubleArray(N_BINS)
    for (t in 0 until valid) {
      val start = t * HOP
      for (i in 0 until N_FFT) { re[i] = x[start + i] * window[i]; im[i] = 0.0 }
      fft(re, im)
      for (k in 0 until N_BINS) power[k] = re[k] * re[k] + im[k] * im[k]
      for (m in 0 until N_MELS) {
        val w = melBank[m]
        var s = 0.0
        for (k in 0 until N_BINS) s += w[k] * power[k]
        mel[m][t] = ln(s + LOG_GUARD)
      }
    }
    val out = FloatArray(N_MELS * valid)
    for (m in 0 until N_MELS) {
      val row = mel[m]
      val mean = row.average()
      var ss = 0.0
      for (v in row) ss += (v - mean) * (v - mean)
      val std = sqrt(ss / maxOf(1, valid - 1)) + STD_EPS
      for (t in 0 until valid) out[m * valid + t] = ((row[t] - mean) / std).toFloat()
    }
    return out to valid
  }
}
