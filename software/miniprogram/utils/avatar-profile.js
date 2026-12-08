const store = require('./runtime-store')
const adminAccess = require('./admin-access')
const VOICES = ['standard-female', 'warm-guide', 'steady-male', 'story-male', 'clear-female', 'shaanxi-female', 'northeast-female', 'sichuan-style']
const BACKGROUNDS = { brand: '#e8f4fc', light: '#f8fafc', dark: '#203346' }
const copy = value => JSON.parse(JSON.stringify(value))
let failedImage = ''

function defaultProfile() {
  const settings = store.getState().assistantSettings || {}
  return { name: '小景·灵山', kind: 'builtin', imagePath: '', originalPath: '',
    background: 'brand', scale: 1, offsetX: 0, offsetY: 0, rotation: 0, mirror: false,
    voice: VOICES.includes(settings.ttsVoice) ? settings.ttsVoice : VOICES[0],
    speed: settings.ttsSpeed || 1, motionEnabled: settings.motionEnabled !== false,
    mode: 'realtime', allowInterrupt: true,
    script: '欢迎来到灵山。我是小景，可以为你介绍景点、规划路线和寻找附近服务。开放时间与演出安排，请以当天官方公告为准。' }
}
function normalize(profile) {
  const result = { ...defaultProfile(), ...profile }
  if (!['builtin', 'image'].includes(result.kind)) throw new Error('INVALID_IMAGE_KIND')
  if (result.kind === 'image' && !/^(wxfile:\/\/|https?:\/\/usr\/|\/|[A-Za-z]:[\\/])/.test(String(result.imagePath))) throw new Error('INVALID_LOCAL_IMAGE')
  for (const [key, low, high] of [['scale', 0.5, 1.5], ['offsetX', -0.25, 0.25], ['offsetY', -0.25, 0.25], ['rotation', -15, 15], ['speed', 0.5, 1.5]]) {
    if (!Number.isFinite(result[key]) || result[key] < low || result[key] > high) throw new Error(`INVALID_${key}`)
  }
  if (!VOICES.includes(result.voice) || !BACKGROUNDS[result.background] || !['realtime', 'narration'].includes(result.mode)) throw new Error('INVALID_PROFILE_OPTION')
  result.name = String(result.name || '我的小景').trim().slice(0, 24)
  result.script = String(result.script || '').trim()
  if (result.script.length > 5000) throw new Error('SCRIPT_TOO_LONG')
  result.mirror = result.mirror === true
  result.motionEnabled = result.motionEnabled === true
  result.allowInterrupt = result.allowInterrupt === true
  return result
}
function read() {
  const raw = store.getState().avatarWorkspace
  if (!raw || !Number.isInteger(raw.revision) || !adminAccess.scope() || raw.managerScope !== adminAccess.scope()) return { revision: 0, active: null, draft: null, history: [] }
  return copy(raw)
}
function getActive() {
  try { return normalize(read().active || defaultProfile()) } catch (error) { return defaultProfile() }
}
function save(next, expected, settings) {
  const managerScope = adminAccess.scope()
  if (!managerScope) throw new Error('ADMIN_REQUIRED')
  const state = store.getState()
  if (read().revision !== expected) throw new Error('VERSION_CONFLICT')
  const workspace = { ...next, managerScope, revision: expected + 1 }
  store.saveStateStrict({ ...state, avatarWorkspace: workspace,
    assistantSettings: settings ? { ...state.assistantSettings, ...settings } : state.assistantSettings })
  return copy(workspace)
}
function saveDraft(profile, revision) {
  return save({ ...read(), draft: normalize(profile) }, revision)
}
async function apply(profile, revision, checkImage) {
  const value = normalize(profile)
  if (read().revision !== revision) throw new Error('VERSION_CONFLICT')
  if (value.kind === 'image') {
    if (typeof checkImage !== 'function') throw new Error('IMAGE_CHECK_REQUIRED')
    await checkImage(value.imagePath)
  }
  const current = read()
  const previous = { id: `version-${revision}`, name: (current.active || defaultProfile()).name,
    savedAt: Date.now(), profile: current.active || defaultProfile() }
  const result = save({ ...current, active: value, draft: value, history: [previous, ...current.history].slice(0, 8) }, revision,
    { ttsVoice: value.voice, voiceOptionId: value.voice, voiceAutoSwitch: false, ttsSpeed: value.speed, motionEnabled: value.motionEnabled })
  failedImage = ''
  return result
}
async function rollback(id, revision, checkImage) {
  const version = read().history.find(item => item.id === id)
  if (!version) throw new Error('VERSION_NOT_FOUND')
  return apply(version.profile, revision, checkImage)
}
function display() {
  const profile = getActive()
  const custom = profile.kind === 'image' && profile.imagePath !== failedImage
  return { custom, imagePath: custom ? profile.imagePath : '', background: BACKGROUNDS[profile.background], name: profile.name }
}
function markImageFailed(path) { failedImage = String(path || '') }
module.exports = { VOICES, BACKGROUNDS, defaultProfile, normalize, read, getActive, saveDraft, apply, rollback, display, markImageFailed }
