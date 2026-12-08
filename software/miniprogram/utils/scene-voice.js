const { createAudioContext } = require('./finclip-platform')
const store = require('./runtime-store')
const { synthesizeSpeech } = require('./assistant-client')
const { writeAudioFile, removeAudioFile, downloadAudioSource } = require('./audio')
const digitalHuman = require('./digital-human-runtime')
const globalVoice = require('./global-voice')
const { resolveVoice } = require('./voice-policy')
const { getFirstSpeakableSegment, createVoiceCacheKey, splitSpeechText } = require('./voice-cache')
const { getPersistentAudio, rememberPersistentAudio } = require('./scene-voice-cache')

let audioContext = null
let currentAudioFile = ''
let pendingTimer = null
let localAudioContext = null
let pendingPlayTimer = null
let playbackToken = 0
const lastPlayedAt = {}
const ANNOUNCE_DELAY_MS = 0
const AUDIO_START_DELAY_MS = 20
let currentAudioPersistent = false
let speechQueue = []
let speechQueueIndex = 0
let speechQueueToken = 0
let speechQueueClaimVersion = 0
let speechQueueComplete = true
let waitingForSpeechSegment = false

globalVoice.registerStopper(() => {
  if (audioContext) audioContext.stop()
  if (localAudioContext) localAudioContext.stop()
  if (pendingTimer) clearTimeout(pendingTimer)
  if (pendingPlayTimer) clearTimeout(pendingPlayTimer)
  pendingTimer = null
  pendingPlayTimer = null
  playbackToken += 1
})
globalVoice.registerController('scene-voice', () => stopSceneVoice())

function getAudioContext() {
  if (audioContext) return audioContext
  audioContext = createAudioContext()
  if (!audioContext) return null
  audioContext.autoplay = false
  audioContext.obeyMuteSwitch = false
  audioContext.onPlay(() => digitalHuman.setStatus('speaking', { source: 'scene-voice' }))
  audioContext.onEnded(() => advanceSpeechQueue())
  audioContext.onStop(() => digitalHuman.setStatus('idle', { source: 'scene-voice' }))
  audioContext.onError(() => {
    stopSceneVoice()
    digitalHuman.setStatus('error', { source: 'scene-voice' })
  })
  return audioContext
}

function clearCurrentAudioFile() {
  if (currentAudioFile && !currentAudioPersistent) removeAudioFile(currentAudioFile)
  currentAudioFile = ''
  currentAudioPersistent = false
}

function isSceneVoiceEnabled() {
  const settings = (store.getState() || {}).assistantSettings || {}
  return !globalVoice.isMuted() && settings.sceneVoiceEnabled !== false && !settings.ttsBlockedReason
}

async function playQueueItem(token) {
  if (token !== playbackToken || speechQueueToken !== token) return
  const item = speechQueue[speechQueueIndex]
  if (!item) {
    if (speechQueueComplete) finishSpeechQueue()
    else {
      waitingForSpeechSegment = true
      digitalHuman.setStatus('thinking', { source: 'scene-voice' })
    }
    return
  }
  const player = getAudioContext()
  if (!player) throw new Error('audio_unavailable')
  const filePath = item.audioBase64
    ? await writeAudioFile(item.audioBase64, item.ext, 'jingyusuixing-scene-')
    : await downloadAudioSource(item.source, item.fileID)
  if (token !== playbackToken || !globalVoice.isCurrent('scene-voice', speechQueueClaimVersion)) {
    if (item.audioBase64) removeAudioFile(filePath)
    return
  }
  clearCurrentAudioFile()
  currentAudioFile = filePath
  currentAudioPersistent = Boolean(item.persistent)
  if (item.cacheAfterWrite && item.cacheKey) {
    currentAudioPersistent = true
    rememberPersistentAudio(item.cacheKey, filePath)
  }
  player.stop()
  player.startTime = 0
  player.src = filePath
  if (pendingPlayTimer) clearTimeout(pendingPlayTimer)
  pendingPlayTimer = setTimeout(() => {
    pendingPlayTimer = null
    if (token === playbackToken) player.play()
  }, AUDIO_START_DELAY_MS)
}

function finishSpeechQueue() {
  clearCurrentAudioFile()
  speechQueue = []
  speechQueueIndex = 0
  speechQueueComplete = true
  waitingForSpeechSegment = false
  digitalHuman.setStatus('idle', { source: 'scene-voice' })
  globalVoice.release('scene-voice')
}

function advanceSpeechQueue() {
  clearCurrentAudioFile()
  if (speechQueueIndex >= speechQueue.length - 1) {
    if (speechQueueComplete) finishSpeechQueue()
    else {
      waitingForSpeechSegment = true
      digitalHuman.setStatus('thinking', { source: 'scene-voice' })
    }
    return
  }
  speechQueueIndex += 1
  waitingForSpeechSegment = false
  const token = speechQueueToken
  playQueueItem(token).catch((error) => {
    if (token !== playbackToken) return
    stopSceneVoice()
    digitalHuman.setStatus('error', { source: 'scene-voice' })
    console.warn('Scene voice segment unavailable:', error)
  })
}

async function playSceneVoice(text, options = {}) {
  const content = String(text || '').replace(/\s+/g, ' ').trim()
  if (!content || !isSceneVoiceEnabled()) return false
  const priority = options.priority || globalVoice.PRIORITIES.PAGE_HINT
  if (globalVoice.isOwner('scene-voice')) {
    if (globalVoice.getPriority(priority) < globalVoice.getActivePriority()) return false
    stopSceneVoice()
  }
  if (!globalVoice.claim('scene-voice', priority)) {
    // claim() in global-voice already logs rejected/muted events;
    // no duplicate log needed here — the conflict log captures it.
    return false
  }
  const claimVersion = globalVoice.getClaimVersion()
  const state = store.getState()
  const settings = state.assistantSettings || {}
  try {
    digitalHuman.setStatus('thinking', { source: 'scene-voice' })
    const firstSegment = getFirstSpeakableSegment(content, Number(options.firstSegmentLength) || 100)
    const resolvedVoice = resolveVoice(content, settings, options)
    const speechText = options.playFullText === false ? firstSegment : content
    const provider = settings.ttsProvider || 'siliconflow-tts'
    const speed = settings.ttsSpeed || 1
    const volume = settings.ttsVolume || 1
    const segments = splitSpeechText(speechText, 120)
    const segmentKey = (text) => `scene-v2:${provider}:${createVoiceCacheKey({ text, voice: resolvedVoice, speed, volume })}`
    const firstCacheKey = segmentKey(segments[0])
    const cachedPath = segments.length !== 1 || options.cachePersistent === false ? '' : getPersistentAudio(firstCacheKey)
    if (cachedPath) {
      speechQueue = [{ source: cachedPath, persistent: true }]
      speechQueueIndex = 0
      speechQueueClaimVersion = claimVersion
      speechQueueComplete = true
      waitingForSpeechSegment = false
      speechQueueToken = ++playbackToken
      await playQueueItem(speechQueueToken)
      return true
    }
    const firstResult = await synthesizeSpeech({
      text: segments[0],
      voice: resolvedVoice,
      provider,
      speed,
      volume,
      cacheKey: firstCacheKey
    })
    if (!firstResult || (!firstResult.audioUrl && !firstResult.fileID && !firstResult.audioBase64)) throw new Error('tts_no_audio')
    if (!isSceneVoiceEnabled() || !globalVoice.isCurrent('scene-voice', claimVersion)) return false
    speechQueue = [{
      source: firstResult.audioUrl || '',
      fileID: firstResult.fileID || '',
      audioBase64: firstResult.audioBase64 || '',
      ext: firstResult.ext || 'mp3',
      cacheKey: firstCacheKey,
      cacheAfterWrite: segments.length === 1 && Boolean(firstResult.audioBase64) && options.cachePersistent !== false && content.length <= 400
    }]
    speechQueueIndex = 0
    speechQueueComplete = segments.length === 1
    waitingForSpeechSegment = false
    speechQueueClaimVersion = claimVersion
    speechQueueToken = ++playbackToken
    const token = speechQueueToken
    await playQueueItem(token)
    if (!globalVoice.isCurrent('scene-voice', claimVersion) || token !== playbackToken) return false

    if (segments.length > 1) {
      void (async () => {
        try {
          for (let index = 1; index < segments.length; index += 1) {
            const result = await synthesizeSpeech({
              text: segments[index],
              voice: resolvedVoice,
              provider,
              speed,
              volume,
              cacheKey: segmentKey(segments[index])
            })
            if (!isSceneVoiceEnabled() || !globalVoice.isCurrent('scene-voice', claimVersion) || token !== playbackToken) return
            if (!result || (!result.audioUrl && !result.fileID && !result.audioBase64)) throw new Error('tts_no_audio')
            speechQueue.push({
              source: result.audioUrl || '',
              fileID: result.fileID || '',
              audioBase64: result.audioBase64 || '',
              ext: result.ext || 'mp3'
            })
            if (waitingForSpeechSegment) advanceSpeechQueue()
          }
          speechQueueComplete = true
          if (waitingForSpeechSegment) advanceSpeechQueue()
        } catch (error) {
          if (token !== playbackToken || !globalVoice.isCurrent('scene-voice', claimVersion)) return
          speechQueueComplete = true
          console.warn('Scene voice continuation unavailable:', error)
          if (waitingForSpeechSegment) advanceSpeechQueue()
        }
      })()
    }
    return true
  } catch (error) {
    console.warn('Scene voice unavailable:', error)
    if (options.fallbackAudioPath) {
      return globalVoice.isCurrent('scene-voice', claimVersion) ? playLocalSceneAudio(options.fallbackAudioPath) : false
    }
    if (globalVoice.isCurrent('scene-voice', claimVersion)) {
      stopSceneVoice()
      digitalHuman.setStatus('error', { source: 'scene-voice' })
    }
  }
  return false
}

function announceScene(sceneKey, text, options = {}) {
  if (!isSceneVoiceEnabled()) return
  const key = String(sceneKey || text || 'scene')
  const now = Date.now()
  const cooldownMs = Number(options.cooldownMs) || 45000
  if (lastPlayedAt[key] && now - lastPlayedAt[key] < cooldownMs) {
    globalVoice._logConflict({
      event: 'cooldown-hit',
      owner: 'scene-voice',
      priority: globalVoice.PRIORITIES.PAGE_HINT,
      previousOwner: 'scene-voice',
      previousPriority: globalVoice.PRIORITIES.PAGE_HINT,
      reason: `冷却中（${Math.round((cooldownMs - (now - lastPlayedAt[key])) / 1000)}s 剩余，key=${key}）`
    })
    return
  }
  if (pendingTimer) clearTimeout(pendingTimer)
  pendingTimer = setTimeout(() => {
    pendingTimer = null
    playSceneVoice(text, { sceneKey: key, playFullText: options.playFullText !== false, ...options }).then((played) => {
      if (played) {
        lastPlayedAt[key] = Date.now()
        if (options.once !== false) globalVoice.markAnnounced(key)
      }
    })
  }, Number(options.delayMs) >= 0 ? Number(options.delayMs) : ANNOUNCE_DELAY_MS)
}

function stopSceneVoice() {
  if (pendingTimer) {
    clearTimeout(pendingTimer)
    pendingTimer = null
  }
  if (pendingPlayTimer) {
    clearTimeout(pendingPlayTimer)
    pendingPlayTimer = null
  }
  playbackToken += 1
  speechQueueToken = playbackToken
  speechQueue = []
  speechQueueIndex = 0
  speechQueueComplete = true
  waitingForSpeechSegment = false
  if (audioContext) audioContext.stop()
  if (localAudioContext) localAudioContext.stop()
  clearCurrentAudioFile()
  digitalHuman.setStatus('idle', { source: 'scene-voice' })
  globalVoice.release('scene-voice')
}

function playLocalSceneAudio(filePath) {
  if (!filePath) return false
  if (!localAudioContext) {
    localAudioContext = createAudioContext()
    if (!localAudioContext) return false
    localAudioContext.autoplay = false
    localAudioContext.obeyMuteSwitch = false
    localAudioContext.onPlay(() => digitalHuman.setStatus('speaking', { source: 'fixed-edge-tts' }))
    localAudioContext.onEnded(() => digitalHuman.setStatus('idle', { source: 'fixed-edge-tts' }))
    localAudioContext.onStop(() => digitalHuman.setStatus('idle', { source: 'fixed-edge-tts' }))
    localAudioContext.onError(() => digitalHuman.setStatus('error', { source: 'fixed-edge-tts' }))
  }
  if (!isSceneVoiceEnabled() || !globalVoice.isOwner('scene-voice')) return false
  localAudioContext.stop()
  localAudioContext.src = filePath
  if (pendingPlayTimer) clearTimeout(pendingPlayTimer)
  const token = ++playbackToken
  pendingPlayTimer = setTimeout(() => {
    pendingPlayTimer = null
    if (token === playbackToken) localAudioContext.play()
  }, AUDIO_START_DELAY_MS)
  return true
}

module.exports = { announceScene, playSceneVoice, playLocalSceneAudio, stopSceneVoice, isSceneVoiceEnabled }
