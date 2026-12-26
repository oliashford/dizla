package expo.modules.voicelab

import java.io.File
import java.text.Normalizer

/**
 * SentencePiece BPE encoder for the Parakeet v3 vocabulary (model_type BPE, nmt_nfkc,
 * add_dummy_prefix, no byte fallback). Pieces and scores come from bpe.vocab ("piece\tscore"),
 * ids are line order, matching tokens.txt. Verified against the Python sentencepiece library.
 */
class BpeTokenizer(vocabFile: File) {
  private val pieces: List<String>
  private val scoreOf = HashMap<String, Float>()
  private val idOf = HashMap<String, Int>()

  init {
    val lines = vocabFile.readLines().filter { it.isNotEmpty() }
    pieces = lines.map { it.substringBefore('\t') }
    lines.forEachIndexed { i, line ->
      val piece = line.substringBefore('\t')
      idOf[piece] = i
      scoreOf[piece] = line.substringAfter('\t').toFloat()
    }
    require(pieces.size == 8192) { "expected 8192 pieces, got ${pieces.size}" }
  }

  fun encode(text: String): IntArray {
    val norm = "▁" + Normalizer.normalize(text, Normalizer.Form.NFKC).replace(' ', '▁')
    val symbols = ArrayList<String>()
    var i = 0
    while (i < norm.length) {
      val cp = norm.codePointAt(i)
      symbols.add(String(Character.toChars(cp)))
      i += Character.charCount(cp)
    }
    // Repeatedly merge the adjacent pair whose concatenation is the best-scoring known piece.
    while (symbols.size > 1) {
      var best = -1
      var bestScore = Float.NEGATIVE_INFINITY
      for (k in 0 until symbols.size - 1) {
        val s = scoreOf[symbols[k] + symbols[k + 1]] ?: continue
        if (s > bestScore) { bestScore = s; best = k }
      }
      if (best < 0) break
      symbols[best] = symbols[best] + symbols[best + 1]
      symbols.removeAt(best + 1)
    }
    return IntArray(symbols.size) { idOf[symbols[it]] ?: 0 } // 0 = <unk>
  }

  /** The piece text of token `id` (with its "▁" word marker, if any). */
  fun piece(id: Int): String = pieces[id]

  fun decode(ids: List<Int>): String =
    ids.joinToString("") { pieces[it] }.replace('▁', ' ').trim()
}
