function splitText(text) {
  const input = String(text || '').trim()
  if (!input || input.length > 5000) throw new Error('INVALID_SCRIPT_LENGTH')
  const segments = []
  for (const sentence of input.match(/[^。！？!?；;\n]+[。！？!?；;\n]?|[。！？!?；;\n]/g) || []) {
    let remaining = sentence
    while (remaining.length) {
      let size = Math.min(160, remaining.length)
      if (size < remaining.length && /[\uD800-\uDBFF]/.test(remaining[size - 1])) size--
      segments.push(remaining.slice(0, size)); remaining = remaining.slice(size)
    }
  }
  return segments
}
function createPlayer({ prepare, createAudio, cleanup = () => {}, onState = () => {}, timeoutMs = 20000 }) {
  let generation = 0, audio = null, source = null, timer = null, index = 0, segments = [], status = 'idle', paused = false, allowInterrupt = true
  let error = '', lastTime = -1
  const state = () => ({ status, index, total: segments.length, text: segments[index] || '', error })
  function notify(next) { status = next; onState(state()) }
  function clearTimer() { if (timer) clearTimeout(timer); timer = null }
  function dispose() {
    clearTimer()
    const previous = audio; audio = null
    if (previous) { previous.stop(); previous.destroy() }
    if (source) cleanup(source)
    source = null
  }
  function fail(message) { generation++; dispose(); error = message; notify('error') }
  function guard(token) {
    clearTimer()
    timer = setTimeout(() => { if (token === generation) fail('AUDIO_TIMEOUT') }, timeoutMs)
  }
  async function playSegment() {
    const token = generation
    if (index >= segments.length) { dispose(); notify('completed'); return }
    notify('preparing')
    let prepareTimer
    try {
      const pending = Promise.resolve(prepare(segments[index])).then(result => {
        if (token !== generation) { cleanup(result); return null }
        return result
      })
      const result = await Promise.race([pending, new Promise((resolve, reject) => {
        prepareTimer = setTimeout(() => reject(new Error('PREPARE_TIMEOUT')), timeoutMs)
      })])
      clearTimeout(prepareTimer)
      if (token !== generation || !result) return
      source = result
      if (!result.path) throw new Error('NO_AUDIO')
      const player = createAudio()
      audio = player
      player.autoplay = false
      player.obeyMuteSwitch = false
      player.onPlay(() => { if (token === generation) { notify('playing'); guard(token) } })
      player.onPause(() => { if (token === generation) { paused = true; clearTimer(); notify('paused') } })
      player.onTimeUpdate(() => {
        if (token === generation && !paused && player.currentTime !== lastTime) { lastTime = player.currentTime; guard(token) }
      })
      player.onError(() => { if (token === generation) fail('AUDIO_UNAVAILABLE') })
      player.onEnded(() => {
        if (token !== generation) return
        generation++; dispose(); index++; paused = false; lastTime = -1
        playSegment()
      })
      player.src = result.path
      if (paused) notify('paused')
      else { guard(token); player.play() }
    } catch (failure) { clearTimeout(prepareTimer); if (token === generation) fail(failure.message || 'VOICE_UNAVAILABLE') }
  }
  function stop() { generation++; dispose(); paused = false; error = ''; notify('idle') }
  return {
    state,
    async start(text, options = {}) {
      const next = splitText(text)
      generation++; dispose(); paused = false; error = ''
      segments = next; index = 0; allowInterrupt = options.allowInterrupt !== false
      return playSegment()
    },
    pause() {
      if (!['playing', 'preparing'].includes(status)) return
      paused = true; clearTimer()
      if (audio) audio.pause()
      notify('paused')
    },
    resume() {
      if (status === 'interrupted' || status === 'error') { generation++; paused = false; error = ''; return playSegment() }
      if (status !== 'paused') return
      paused = false
      if (audio) { guard(generation); audio.play() } else notify('preparing')
    },
    interrupt() {
      if (!allowInterrupt || !['playing', 'preparing', 'paused'].includes(status)) return false
      generation++; dispose(); paused = false; notify('interrupted'); return true
    },
    stop,
    destroy() { stop(); segments = [] }
  }
}
module.exports = { splitText, createPlayer }
