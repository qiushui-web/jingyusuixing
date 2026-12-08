/**
 * TypewriterEffect - Character-by-character text reveal for chat messages.
 *
 * Usage:
 *   const tw = new TypewriterEffect({ charsPerTick: 3, tickInterval: 35 })
 *   tw.start(fullText, (visibleText) => { ... }, () => { ... })
 *   tw.skip()  // jump to end immediately
 *   tw.stop()  // cancel animation, show full text
 */

// Sentence-ending punctuation that triggers a brief pause
const SENTENCE_BOUNDARIES = new Set(['。', '！', '？', '；', '!', '?', ';', '\n'])

// Extra delay (ms) added after a sentence boundary
const SENTENCE_PAUSE_MS = 60

class TypewriterEffect {
  /**
   * @param {Object} [options]
   * @param {number} [options.charsPerTick=3]     - Characters revealed per tick
   * @param {number} [options.tickInterval=35]    - Base interval between ticks (ms)
   */
  constructor(options = {}) {
    this.charsPerTick = options.charsPerTick || 3
    this.tickInterval = options.tickInterval || 35

    this._fullText = ''
    this._currentIndex = 0
    this._timer = null
    this._onTick = null
    this._onComplete = null
    this._running = false
  }

  /**
   * Start the typewriter animation.
   * @param {string}   fullText    - The complete text to reveal
   * @param {Function} onTick      - Called each tick with (visibleText, progress)
   * @param {Function} onComplete  - Called when all text has been revealed
   */
  start(fullText, onTick, onComplete) {
    // Cancel any previous animation
    this._clearTimer()

    this._fullText = String(fullText || '')
    this._currentIndex = 0
    this._onTick = onTick || null
    this._onComplete = onComplete || null
    this._running = true

    // If text is very short, just reveal immediately
    if (this._fullText.length <= this.charsPerTick) {
      this._finish()
      return
    }

    // Schedule first tick
    this._scheduleNextTick()
  }

  /**
   * Reveal the next chunk of text. Called automatically by the timer.
   */
  tick() {
    if (!this._running) return

    const text = this._fullText
    let endIndex = this._currentIndex + this.charsPerTick

    // Avoid splitting multi-byte characters (emoji, CJK) in the middle
    if (endIndex < text.length) {
      endIndex = this._safeSliceEnd(text, endIndex)
    }

    // Check if we crossed a sentence boundary — if so, pause slightly longer
    let crossedBoundary = false
    for (let i = this._currentIndex; i < Math.min(endIndex, text.length); i++) {
      if (SENTENCE_BOUNDARIES.has(text[i])) {
        crossedBoundary = true
        break
      }
    }

    this._currentIndex = endIndex

    // Emit current visible text
    const visibleText = text.slice(0, this._currentIndex)
    if (this._onTick) {
      this._onTick(visibleText, this._currentIndex / text.length)
    }

    // Check if done
    if (this._currentIndex >= text.length) {
      this._finish()
      return
    }

    // Schedule next tick with optional sentence pause
    const delay = crossedBoundary
      ? this.tickInterval + SENTENCE_PAUSE_MS
      : this.tickInterval
    this._timer = setTimeout(() => this.tick(), delay)
  }

  /**
   * Immediately show all remaining text and end the animation.
   */
  skip() {
    if (!this._running) return
    this._clearTimer()
    this._currentIndex = this._fullText.length
    this._finish()
  }

  /**
   * Stop the animation and show full text immediately (same as skip but
   * semantically indicates cancellation rather than user-initiated skip).
   */
  stop() {
    this.skip()
  }

  /**
   * Whether the typewriter is currently animating.
   * @returns {boolean}
   */
  get isRunning() {
    return this._running
  }

  /**
   * The current visible portion of text.
   * @returns {string}
   */
  get visibleText() {
    return this._fullText.slice(0, this._currentIndex)
  }

  // ── Private helpers ────────────────────────────────────────────────

  _finish() {
    this._running = false
    this._clearTimer()
    const fullText = this._fullText
    // Final tick with complete text
    if (this._onTick) {
      this._onTick(fullText, 1)
    }
    if (this._onComplete) {
      this._onComplete(fullText)
    }
  }

  _scheduleNextTick() {
    this._timer = setTimeout(() => this.tick(), this.tickInterval)
  }

  _clearTimer() {
    if (this._timer) {
      clearTimeout(this._timer)
      this._timer = null
    }
  }

  /**
   * Ensure we don't split a surrogate pair (emoji) at the given index.
   * If the character at `index` is a low surrogate, advance by one.
   */
  _safeSliceEnd(text, index) {
    if (index >= text.length) return text.length
    const code = text.charCodeAt(index)
    // Low surrogate range: 0xDC00–0xDFFF
    if (code >= 0xDC00 && code <= 0xDFFF) {
      return index + 1
    }
    return index
  }
}

module.exports = TypewriterEffect
