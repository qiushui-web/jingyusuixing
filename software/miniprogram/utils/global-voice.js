const store = require('./runtime-store')

const MAX_CONFLICT_LOG = 50
const conflictLog = []

function _logConflict(entry) {
  conflictLog.push({
    time: Date.now(),
    event: entry.event || '',
    owner: entry.owner || '',
    priority: entry.priority != null ? entry.priority : -1,
    previousOwner: entry.previousOwner || '',
    previousPriority: entry.previousPriority != null ? entry.previousPriority : -1,
    reason: entry.reason || ''
  })
  if (conflictLog.length > MAX_CONFLICT_LOG) {
    conflictLog.splice(0, conflictLog.length - MAX_CONFLICT_LOG)
  }
}

function getConflictLog() {
  return conflictLog.slice()
}

function clearConflictLog() {
  conflictLog.length = 0
}

const listeners = new Set()
const stoppers = new Set()
const controllers = new Map()
const announcedKeys = new Set()
let activeOwner = ''
let activePriority = -1
let interrupted = false
let claimVersion = 0

// 全部语音入口共用同一套优先级。数值越大，越能打断当前播报。
// 同一入口内部仍保持单实例播放，避免多个 InnerAudioContext 同时发声。
const PRIORITIES = Object.freeze({
  HOME_WELCOME: 10,
  PAGE_HINT: 20,
  SCENIC_EXPLAIN: 40,
  GUIDE_ARRIVAL: 60,
  CHAT_REPLY: 70,
  USER_ACTION: 80,
  VOICE_PREVIEW: 90,
  SERVICE_CHECK: 100
})

function isMuted() {
  const settings = (store.getState() || {}).assistantSettings || {}
  return Boolean(settings.globalMuted)
}

function notify(muted) {
  listeners.forEach((listener) => {
    try { listener(muted) } catch (error) {}
  })
}

function stopAll() {
  claimVersion += 1
  activeOwner = ''
  activePriority = -1
  stoppers.forEach((stopper) => {
    try { stopper() } catch (error) {}
  })
}

function getPriority(priority, fallback = 0) {
  if (typeof priority === 'string' && Object.prototype.hasOwnProperty.call(PRIORITIES, priority)) {
    return PRIORITIES[priority]
  }
  const value = Number(priority)
  return Number.isFinite(value) ? value : fallback
}

function registerController(name, stopper) {
  if (!name || typeof stopper !== 'function') return () => {}
  controllers.set(String(name), stopper)
  return () => controllers.delete(String(name))
}

function claim(name, priority = 0) {
  const owner = String(name || '')
  const nextPriority = getPriority(priority)
  if (isMuted()) {
    _logConflict({ event: 'muted', owner, priority: nextPriority, previousOwner: activeOwner, previousPriority: activePriority, reason: '全局静音' })
    return false
  }
  if (interrupted) {
    _logConflict({ event: 'rejected', owner, priority: nextPriority, previousOwner: activeOwner, previousPriority: activePriority, reason: '系统中断中（来电等）' })
    return false
  }
  if (activeOwner && activeOwner !== owner && nextPriority < activePriority) {
    _logConflict({ event: 'rejected', owner, priority: nextPriority, previousOwner: activeOwner, previousPriority: activePriority, reason: `优先级不足（${nextPriority} < ${activePriority}）` })
    return false
  }
  const prevOwner = activeOwner
  const prevPriority = activePriority
  if (prevOwner && prevOwner !== owner) {
    _logConflict({ event: 'preempted', owner, priority: nextPriority, previousOwner: prevOwner, previousPriority: prevPriority, reason: `高优先级抢占（${nextPriority} > ${prevPriority}）` })
  } else if (!prevOwner) {
    _logConflict({ event: 'claim', owner, priority: nextPriority, previousOwner: '', previousPriority: -1, reason: '空闲获取' })
  }
  claimVersion += 1
  activeOwner = owner
  activePriority = nextPriority
  controllers.forEach((stopper, controllerName) => {
    if (controllerName !== owner) {
      try { stopper() } catch (error) {}
    }
  })
  return true
}

function isOwner(name) {
  return Boolean(activeOwner) && activeOwner === String(name || '')
}

function getActivePriority() {
  return activePriority
}

function getClaimVersion() {
  return claimVersion
}

function isCurrent(name, version) {
  return isOwner(name) && Number(version) === claimVersion
}

function release(name) {
  if (!name || activeOwner === String(name)) {
    if (activeOwner) {
      _logConflict({ event: 'release', owner: activeOwner, priority: activePriority, previousOwner: activeOwner, previousPriority: activePriority, reason: '主动释放' })
    }
    claimVersion += 1
    activeOwner = ''
    activePriority = -1
  }
}

function markAnnounced(key) {
  const normalized = String(key || '').trim()
  if (!normalized || announcedKeys.has(normalized)) return false
  announcedKeys.add(normalized)
  return true
}

function setMuted(muted) {
  const state = store.getState()
  state.assistantSettings = { ...(state.assistantSettings || {}), globalMuted: Boolean(muted) }
  store.saveState(state)
  if (muted) {
    if (activeOwner) {
      _logConflict({ event: 'muted', owner: activeOwner, priority: activePriority, previousOwner: activeOwner, previousPriority: activePriority, reason: '用户开启全局静音' })
    }
    activeOwner = ''
    stopAll()
  }
  notify(Boolean(muted))
  return Boolean(muted)
}

function toggle() {
  return setMuted(!isMuted())
}

function handleInterruptionBegin() {
  interrupted = true
  stopAll()
}

function handleInterruptionEnd() {
  // 不自动续播旧内容，避免电话、语音消息结束后突然出声。
  interrupted = false
}

function subscribe(listener) {
  if (typeof listener !== 'function') return () => {}
  listeners.add(listener)
  listener(isMuted())
  return () => listeners.delete(listener)
}

function registerStopper(stopper) {
  if (typeof stopper !== 'function') return () => {}
  stoppers.add(stopper)
  return () => stoppers.delete(stopper)
}

module.exports = {
  PRIORITIES,
  getPriority,
  isMuted,
  setMuted,
  toggle,
  subscribe,
  registerStopper,
  stopAll,
  registerController,
  claim,
  isOwner,
  getActivePriority,
  getClaimVersion,
  isCurrent,
  release,
  markAnnounced,
  handleInterruptionBegin,
  handleInterruptionEnd,
  getConflictLog,
  clearConflictLog,
  _logConflict
}
