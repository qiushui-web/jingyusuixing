const store = require('./runtime-store')
const profiles = require('./avatar-profile')

const listeners = new Set()
const speakingPattern = [0, 1, 3, 2, 4, 2, 3, 1]
const statusMeta = {
  idle: { title: '待命中', pose: 'welcome' },
  welcome: { title: '欢迎', pose: 'wave' },
  listening: { title: '聆听中', pose: 'listen' },
  thinking: { title: '思考中', pose: 'think' },
  speaking: { title: '播报中', pose: 'talk' },
  guide: { title: '导览中', pose: 'guide' },
  success: { title: '已完成', pose: 'heart' },
  error: { title: '暂时不可用', pose: 'bow' }
}

let mouthTimer = null
let mouthIndex = 0
let current = createState('idle')

function getSettings() {
  return (store.getState() || {}).assistantSettings || {}
}

function createState(status, extra = {}) {
  const settings = getSettings()
  const appearance = profiles.display()
  const meta = statusMeta[status] || statusMeta.idle
  return {
    status,
    statusTitle: meta.title,
    pose: meta.pose,
    mouthFrame: 0,
    isSpeaking: status === 'speaking',
    skin: 'lingshan',
    customImage: appearance.custom,
    imagePath: appearance.imagePath,
    lipSyncEnabled: !appearance.custom && settings.lipSyncEnabled !== false,
    motionEnabled: !appearance.custom && settings.motionEnabled !== false,
    updatedAt: Date.now(),
    ...extra
  }
}

function emit() {
  listeners.forEach((listener) => {
    try {
      listener({ ...current })
    } catch (error) {}
  })
}

function stopMouthLoop() {
  if (mouthTimer) clearInterval(mouthTimer)
  mouthTimer = null
  mouthIndex = 0
}

function startMouthLoop() {
  stopMouthLoop()
  if (!current.lipSyncEnabled) return
  mouthTimer = setInterval(() => {
    mouthIndex = (mouthIndex + 1) % speakingPattern.length
    current = { ...current, mouthFrame: speakingPattern[mouthIndex], updatedAt: Date.now() }
    emit()
  }, 125)
}

function setStatus(status, extra = {}) {
  current = createState(status, extra)
  if (status === 'speaking') startMouthLoop()
  else stopMouthLoop()
  emit()
  return current
}

function refreshSettings() {
  const settings = getSettings()
  const appearance = profiles.display()
  current = {
    ...current,
    skin: 'lingshan',
    customImage: appearance.custom,
    imagePath: appearance.imagePath,
    lipSyncEnabled: !appearance.custom && settings.lipSyncEnabled !== false,
    motionEnabled: !appearance.custom && settings.motionEnabled !== false,
    mouthFrame: appearance.custom || settings.lipSyncEnabled === false ? 0 : current.mouthFrame
  }
  if (current.status === 'speaking') startMouthLoop()
  emit()
}

function subscribe(listener) {
  if (typeof listener !== 'function') return () => {}
  listeners.add(listener)
  listener({ ...current })
  return () => listeners.delete(listener)
}

function getState() {
  return { ...current }
}

function imageFailed(path) {
  if (!path) return
  profiles.markImageFailed(path)
  refreshSettings()
}

module.exports = { getState, refreshSettings, setStatus, subscribe, statusMeta, imageFailed }
