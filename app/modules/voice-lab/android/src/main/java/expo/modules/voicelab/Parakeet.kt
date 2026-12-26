package expo.modules.voicelab

import ai.onnxruntime.OnnxTensor
import ai.onnxruntime.OrtEnvironment
import ai.onnxruntime.OrtSession
import java.io.File
import java.nio.FloatBuffer
import java.nio.IntBuffer
import java.nio.LongBuffer
import kotlin.math.exp
import kotlin.math.ln
import kotlin.math.max

/**
 * Parakeet TDT 0.6B v3 (int8 ONNX: encoder / decoder / joiner) run directly with onnxruntime.
 * Port of spikes/hearing-eval/onnx_scorer.py: free greedy transcription, and exact
 * log P(sentence | audio) for candidate scoring (TDT forward algorithm over all timings).
 * The joiner's 8,193-way normaliser runs in joint_lp.onnx (`jointLpModel`, the asset's bytes).
 */
class Parakeet(dir: File, threads: Int, jointLpModel: ByteArray) : AutoCloseable {
  companion object {
    const val VOCAB = 8192
    const val BLANK = VOCAB
    private const val JOINT = VOCAB + 1 + 5 // 8192 pieces + blank + 5 durations
    private const val ENC_DIM = 1024
    private const val PRED_DIM = 640
    private val DURATIONS = intArrayOf(0, 1, 2, 3, 4)
    private const val LP_COLS = 7 // joint_lp.onnx lp: blank, token, 5 durations
    private const val WORD_START = "\u2581" // ▁
  }

  private val env = OrtEnvironment.getEnvironment()
  private val opts = OrtSession.SessionOptions().apply { setIntraOpNumThreads(threads) }
  private val encoder = env.createSession(File(dir, "encoder.int8.onnx").absolutePath, opts)
  private val decoder = env.createSession(File(dir, "decoder.int8.onnx").absolutePath, opts)
  private val joiner = env.createSession(File(dir, "joiner.int8.onnx").absolutePath, opts)
  /** The joiner's normaliser as a graph (module asset, built by tools/hearing/make_joint_lp.py). */
  private val jointLp = env.createSession(jointLpModel, opts)
  val tokenizer = BpeTokenizer(File(dir, "bpe.vocab"))

  /** Encoder output, laid out (1024, T) row-major. */
  class Encoded(val data: FloatArray, val frames: Int)

  fun encode(audio: FloatArray): Encoded {
    val (feats, t) = ParakeetFeatures.compute(audio)
    OnnxTensor.createTensor(env, FloatBuffer.wrap(feats), longArrayOf(1, ParakeetFeatures.N_MELS.toLong(), t.toLong())).use { x ->
      OnnxTensor.createTensor(env, LongBuffer.wrap(longArrayOf(t.toLong())), longArrayOf(1)).use { len ->
        encoder.run(mapOf("audio_signal" to x, "length" to len)).use { r ->
          val out = r.get("outputs").get() as OnnxTensor
          val shape = out.info.shape // (1, 1024, T')
          val buf = out.floatBuffer
          return Encoded(FloatArray(buf.remaining()).also { buf.get(it) }, shape[2].toInt())
        }
      }
    }
  }

  private class DecState(val out: FloatArray, val len: Int, val h: FloatArray, val c: FloatArray)

  /** Prediction network over `tokens`; outputs laid out (640, len). */
  private fun decode(tokens: IntArray, prev: DecState?): DecState {
    val h0 = prev?.h ?: FloatArray(2 * PRED_DIM)
    val c0 = prev?.c ?: FloatArray(2 * PRED_DIM)
    val inputs = mapOf(
      "targets" to OnnxTensor.createTensor(env, IntBuffer.wrap(tokens), longArrayOf(1, tokens.size.toLong())),
      "target_length" to OnnxTensor.createTensor(env, IntBuffer.wrap(intArrayOf(tokens.size)), longArrayOf(1)),
      "states.1" to OnnxTensor.createTensor(env, FloatBuffer.wrap(h0), longArrayOf(2, 1, PRED_DIM.toLong())),
      "onnx::Slice_3" to OnnxTensor.createTensor(env, FloatBuffer.wrap(c0), longArrayOf(2, 1, PRED_DIM.toLong())),
    )
    try {
      decoder.run(inputs).use { r ->
        fun floats(name: String): FloatArray {
          val b = (r.get(name).get() as OnnxTensor).floatBuffer
          return FloatArray(b.remaining()).also { b.get(it) }
        }
        return DecState(floats("outputs"), tokens.size, floats("states"), floats("162"))
      }
    } finally {
      inputs.values.forEach { it.close() }
    }
  }

  /**
   * Joiner over encoder frames [t0, t0+tn) and all decoder positions. `block` gets the joiner's
   * output tensor (1, tn, U, 8198), which is closed when `block` returns.
   */
  private inline fun <R> withJoint(enc: Encoded, t0: Int, tn: Int, dec: DecState, block: (OnnxTensor) -> R): R {
    val e = if (t0 == 0 && tn == enc.frames) enc.data else FloatArray(ENC_DIM * tn).also { e ->
      for (c in 0 until ENC_DIM) System.arraycopy(enc.data, c * enc.frames + t0, e, c * tn, tn)
    }
    OnnxTensor.createTensor(env, FloatBuffer.wrap(e), longArrayOf(1, ENC_DIM.toLong(), tn.toLong())).use { et ->
      OnnxTensor.createTensor(env, FloatBuffer.wrap(dec.out), longArrayOf(1, PRED_DIM.toLong(), dec.len.toLong())).use { dt ->
        joiner.run(mapOf("encoder_outputs" to et, "decoder_outputs" to dt)).use { r ->
          return block(r.get(0) as OnnxTensor)
        }
      }
    }
  }

  /** Joiner over encoder frames [t0, t0+tn) and all decoder positions; returns (tn, U, 8198) row-major. */
  private fun joint(enc: Encoded, t0: Int, tn: Int, dec: DecState): FloatArray =
    withJoint(enc, t0, tn, dec) { out ->
      val b = out.floatBuffer
      FloatArray(b.remaining()).also { b.get(it) }
    }

  /** Free greedy TDT decoding (same rule as parakeet-mlx decode_greedy). */
  fun greedy(enc: Encoded): String {
    var dec = decode(intArrayOf(BLANK), null)
    val tokens = ArrayList<Int>()
    var t = 0
    var stuck = 0
    while (t < enc.frames) {
      val j = joint(enc, t, 1, dec)
      var tok = 0
      for (k in 1..BLANK) if (j[k] > j[tok]) tok = k
      var di = 0
      for (k in 1 until DURATIONS.size) if (j[BLANK + 1 + k] > j[BLANK + 1 + di]) di = k
      if (tok != BLANK) {
        tokens.add(tok)
        dec = decode(intArrayOf(tok), dec)
      }
      t += DURATIONS[di]
      stuck = if (DURATIONS[di] == 0) stuck + 1 else 0
      if (stuck >= 10) { t += 1; stuck = 0 }
    }
    return tokenizer.decode(tokens)
  }

  private fun logAdd(a: Double, b: Double): Double {
    if (a == Double.NEGATIVE_INFINITY) return b
    if (b == Double.NEGATIVE_INFINITY) return a
    val m = max(a, b)
    return m + ln(exp(a - m) + exp(b - m))
  }

  /** `lp` from joint_lp.onnx, (T, U+1, 7) row-major: see tools/hearing/README.md. */
  private class Lp(val data: FloatArray, val frames: Int, val tokens: Int) {
    fun blank(t: Int, u: Int) = data[(t * (tokens + 1) + u) * LP_COLS].toDouble()
    fun token(t: Int, u: Int) = data[(t * (tokens + 1) + u) * LP_COLS + 1].toDouble()
    fun dur(t: Int, u: Int, di: Int) = data[(t * (tokens + 1) + u) * LP_COLS + 2 + di].toDouble()
  }

  /**
   * Decoder + joiner over the whole take, then joint_lp.onnx. The joiner's output tensor goes
   * straight into the graph as `logits`, inside the joiner's `use` block, so the full
   * (T, U+1, 8198) logits never reach the JVM; only `lp` (T, U+1, 7) is read back.
   */
  private fun lpFor(enc: Encoded, ys: IntArray): Lp {
    val u1 = ys.size + 1
    val t = enc.frames
    val dec = decode(intArrayOf(BLANK) + ys, null)
    val targets = LongArray(u1) { if (it < ys.size) ys[it].toLong() else BLANK.toLong() }
    return withJoint(enc, 0, t, dec) { logits ->
      OnnxTensor.createTensor(env, LongBuffer.wrap(targets), longArrayOf(u1.toLong())).use { tt ->
        jointLp.run(mapOf("logits" to logits, "targets" to tt)).use { r ->
          val out = r.get("lp").orElseThrow { IllegalStateException("joint_lp.onnx gave no 'lp' output") } as OnnxTensor
          val shape = out.info.shape
          check(shape.contentEquals(longArrayOf(t.toLong(), u1.toLong(), LP_COLS.toLong()))) {
            "joint_lp.onnx: lp shape ${shape.contentToString()}, expected [$t, $u1, $LP_COLS]"
          }
          val b = out.floatBuffer
          Lp(FloatArray(b.remaining()).also { b.get(it) }, t, ys.size)
        }
      }
    }
  }

  /** TDT forward algorithm over `lp`: log P(text | audio) summed over every token/duration path. */
  private fun forward(lp: Lp): Double {
    val T = lp.frames
    val U = lp.tokens
    val alpha = Array(T + 1) { DoubleArray(U + 1) { Double.NEGATIVE_INFINITY } }
    alpha[0][0] = 0.0
    for (t in 0 until T) for (u in 0..U) {
      val a = alpha[t][u]
      if (a == Double.NEGATIVE_INFINITY) continue
      for (di in DURATIONS.indices) {
        val d = DURATIONS[di]
        val nt = minOf(t + d, T)
        if (d > 0) alpha[nt][u] = logAdd(alpha[nt][u], a + lp.blank(t, u) + lp.dur(t, u, di))
        if (u < U) alpha[nt][u + 1] = logAdd(alpha[nt][u + 1], a + lp.token(t, u) + lp.dur(t, u, di))
      }
    }
    return alpha[T][U]
  }

  /**
   * Per-word scores along the best (Viterbi) alignment of `ys` over `lp`.
   *
   * Reference: tools/hearing/word_scores.py (`viterbi`, `word_scores`), tested on the Mac. This
   * must stay the same algorithm: states visited t ascending then u ascending; per state, di
   * ascending, blank (only d > 0) before token (only u < U); a state's best is replaced only by
   * a strictly greater score (first path found wins a tie). Each token step's emission plus
   * duration log-prob is added to its word; blank steps are not counted. A word starts at a
   * piece beginning with "▁" (token 0 always starts one); its text is its pieces without "▁".
   */
  private fun viterbiWords(lp: Lp, ys: IntArray): List<Word> {
    val T = lp.frames
    val U = lp.tokens
    check(U == ys.size) { "lp has $U tokens, text has ${ys.size}" }
    if (U == 0) throw IllegalArgumentException("no tokens to align")
    if (T < 1) throw IllegalArgumentException("no encoder frames")
    val n = (T + 1) * (U + 1)
    val delta = DoubleArray(n) { Double.NEGATIVE_INFINITY }
    val backT = IntArray(n) { -1 }
    val backDi = IntArray(n)
    val backTok = BooleanArray(n)
    fun at(t: Int, u: Int) = t * (U + 1) + u
    delta[at(0, 0)] = 0.0
    for (t in 0 until T) for (u in 0..U) {
      val a = delta[at(t, u)]
      if (a == Double.NEGATIVE_INFINITY) continue
      for (di in DURATIONS.indices) {
        val d = DURATIONS[di]
        val nt = minOf(t + d, T)
        if (d > 0) {
          val s = a + lp.blank(t, u) + lp.dur(t, u, di)
          val k = at(nt, u)
          if (s > delta[k]) { delta[k] = s; backT[k] = t; backDi[k] = di; backTok[k] = false }
        }
        if (u < U) {
          val s = a + lp.token(t, u) + lp.dur(t, u, di)
          val k = at(nt, u + 1)
          if (s > delta[k]) { delta[k] = s; backT[k] = t; backDi[k] = di; backTok[k] = true }
        }
      }
    }
    if (!delta[at(T, U)].isFinite()) throw IllegalStateException("no finite alignment to ($T, $U)")

    val pieces = ys.map { tokenizer.piece(it) }
    val wordOf = IntArray(U)
    var w = -1
    for (i in 0 until U) {
      if (i == 0 || pieces[i].startsWith(WORD_START)) w += 1
      wordOf[i] = w
    }
    val texts = Array(w + 1) { StringBuilder() }
    for (i in 0 until U) texts[wordOf[i]].append(pieces[i].replace(WORD_START, ""))

    // Backtrace from (T, U), then add the token steps in path order (as the reference does).
    val steps = ArrayList<IntArray>() // (t, u, di)
    var t = T
    var u = U
    while (t != 0 || u != 0) {
      val k = at(t, u)
      val pt = backT[k]
      check(pt >= 0) { "broken back-pointer at ($t, $u)" }
      val pu = if (backTok[k]) u - 1 else u
      if (backTok[k]) steps.add(intArrayOf(pt, pu, backDi[k]))
      t = pt
      u = pu
    }
    val scores = DoubleArray(w + 1)
    for (i in steps.indices.reversed()) {
      val (st, su, sdi) = steps[i]
      scores[wordOf[su]] += lp.token(st, su) + lp.dur(st, su, sdi)
    }
    return texts.indices.map { Word(texts[it].toString(), scores[it]) }
  }

  class Word(val text: String, val score: Double)

  /** A candidate's score plus the per-word scores of its best alignment. */
  class Scored(val logProb: Double, val tokens: Int, val words: List<Word>)

  /** Exact log P(text | audio) summed over every token/duration path (normaliser in joint_lp.onnx). */
  fun logProb(enc: Encoded, text: String): Double = forward(lpFor(enc, tokenizer.encode(text)))

  /** logProb plus the Viterbi per-word scores (one decoder/joiner/graph pass for both). */
  fun logProbWithWords(enc: Encoded, text: String): Scored {
    val ys = tokenizer.encode(text)
    if (ys.isEmpty()) throw IllegalArgumentException("\"$text\" has no tokens")
    val lp = lpFor(enc, ys)
    return Scored(forward(lp), ys.size, viterbiWords(lp, ys))
  }

  /** Device parity: (logProb via joint_lp.onnx, logProbExact) for each text. */
  fun parityScores(enc: Encoded, texts: List<String>): Pair<List<Double>, List<Double>> =
    texts.map { logProb(enc, it) } to texts.map { logProbExact(enc, it) }

  /**
   * The old normaliser, in Kotlin over the full logits copied to the JVM. Only for parity():
   * it checks the joint_lp.onnx path on the device.
   */
  private fun logProbExact(enc: Encoded, text: String): Double {
    val ys = tokenizer.encode(text)
    val U = ys.size
    val dec = decode(intArrayOf(BLANK) + ys, null)
    val T = enc.frames
    val j = joint(enc, 0, T, dec) // (T, U+1, JOINT)
    // Per (t,u): log-softmax normalisers for the token block and the duration block.
    val blankLp = Array(T) { DoubleArray(U + 1) }
    val tokLp = Array(T) { DoubleArray(U + 1) }
    val durLp = Array(T) { Array(U + 1) { DoubleArray(DURATIONS.size) } }
    for (t in 0 until T) for (u in 0..U) {
      val base = (t * (U + 1) + u) * JOINT
      var m = Double.NEGATIVE_INFINITY
      for (k in 0..BLANK) m = max(m, j[base + k].toDouble())
      var s = 0.0
      for (k in 0..BLANK) s += exp(j[base + k] - m)
      val norm = m + ln(s)
      blankLp[t][u] = j[base + BLANK] - norm
      if (u < U) tokLp[t][u] = j[base + ys[u]] - norm
      var dm = Double.NEGATIVE_INFINITY
      for (k in DURATIONS.indices) dm = max(dm, j[base + BLANK + 1 + k].toDouble())
      var ds = 0.0
      for (k in DURATIONS.indices) ds += exp(j[base + BLANK + 1 + k] - dm)
      val dnorm = dm + ln(ds)
      for (k in DURATIONS.indices) durLp[t][u][k] = j[base + BLANK + 1 + k] - dnorm
    }
    val alpha = Array(T + 1) { DoubleArray(U + 1) { Double.NEGATIVE_INFINITY } }
    alpha[0][0] = 0.0
    for (t in 0 until T) for (u in 0..U) {
      val a = alpha[t][u]
      if (a == Double.NEGATIVE_INFINITY) continue
      for (di in DURATIONS.indices) {
        val d = DURATIONS[di]
        val nt = minOf(t + d, T)
        if (d > 0) alpha[nt][u] = logAdd(alpha[nt][u], a + blankLp[t][u] + durLp[t][u][di])
        if (u < U) alpha[nt][u + 1] = logAdd(alpha[nt][u + 1], a + tokLp[t][u] + durLp[t][u][di])
      }
    }
    return alpha[T][U]
  }

  override fun close() {
    encoder.close(); decoder.close(); joiner.close(); jointLp.close(); opts.close()
  }
}
