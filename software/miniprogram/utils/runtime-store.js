const STORE_KEY = 'jingyusuixing_runtime_store'
const ARRAY_LIMITS = {
  guideHistory: 20,
  collections: 100,
  checkins: 200,
  visitHistory: 100,
  collectedStamps: 100,
  chatMemory: 30,
  localReviews: 50,
  localBookings: 50,
  qaEvaluationHistory: 10
}
const NEWEST_FIRST_ARRAYS = new Set(['guideHistory', 'checkins', 'collectedStamps'])

const defaultState = {
  currentSession: {
    userScopeId: 'anonymous',
    sessionId: '',
    startedAt: 0
  },
  lastKnownLocation: null,
  contentVersion: 0,
  selectedRole: 'visitor',
  selectedVillageId: 'wuxi-lingshan-scenic-area',
  selectedVillageName: '无锡灵山圣境',
  assistantSettings: {
    ttsVoice: 'standard-female',
    voiceOptionId: 'standard-female',
    voiceAutoSwitch: false,
    remoteApiKey: '',
    ttsProvider: 'siliconflow-tts',
    ttsBlockedReason: '',
    homeWelcomeEnabled: true,
    chatAutoSpeak: true,
    guideAutoBroadcast: true,
    sceneVoiceEnabled: true,
    globalMuted: false,
    digitalHumanSkin: 'lingshan',
    lipSyncEnabled: true,
    motionEnabled: true,
    ttsSpeed: 1,
    ttsVolume: 1
  },
  taskProgress: {},
  activePackageId: 'ls-package-visitor',
  activeRouteId: 'ls-route-classic',
  journeyFlow: {
    stage: 'planning',
    currentSpotId: '',
    completedSpotIds: [],
    lastFeature: 'home',
    lastEventAt: 0,
    backendStage: '',
    backendResolvedAt: 0,
    backendNextActions: [],
    events: []
  },
  guideHistory: [],
  collections: [],
  checkins: [],
  routeProgress: {},
  visitHistory: [],
  homeGuidePromptDismissed: false,
  recommendedLocationEnabled: false,
  recommendedLocation: {
    latitude: 31.4147,
    longitude: 120.0940,
    spotId: 'ls-001',
    spotName: '灵山大照壁'
  },
  guideMapHandoff: null,
  discoverRefreshRequested: 0,
  homeGuideStarted: false,
  collectedStamps: [],
  chatMemory: [],
  localReviews: [],
  localBookings: [],
  qaEvaluationHistory: [],
  explorerLevel: 0,
  totalExp: 0,
  taskHistory: []
}

function cloneDefaultState() {
  return JSON.parse(JSON.stringify(defaultState))
}

function isLegacyRemoteTtsReason(reason) {
  const text = String(reason || '').trim().toLowerCase()
  if (!text) return false
  return (
    text.includes('余额不足')
    || text.includes('资源包')
    || text.includes('quota')
    || text.includes('insufficient')
    || text.includes('credit')
  )
}

function normalizeState(saved) {
  const baseState = cloneDefaultState()
  const safeSaved = saved && typeof saved === 'object' && !Array.isArray(saved) ? saved : {}
  const nextState = {
    ...baseState,
    ...safeSaved
  }

  nextState.assistantSettings = {
    ...baseState.assistantSettings,
    ...(safeSaved.assistantSettings && typeof safeSaved.assistantSettings === 'object' && !Array.isArray(safeSaved.assistantSettings)
      ? safeSaved.assistantSettings
      : {})
  }
  // 全端只使用“小景·灵山”标准形象，避免历史缓存导致页面间皮肤不一致。
  nextState.assistantSettings.digitalHumanSkin = 'lingshan'

  nextState.currentSession = {
    ...baseState.currentSession,
    ...(safeSaved.currentSession && typeof safeSaved.currentSession === 'object' ? safeSaved.currentSession : {})
  }
  if (!nextState.currentSession.sessionId) {
    nextState.currentSession.sessionId = `session-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
    nextState.currentSession.startedAt = Date.now()
  }
  if (nextState.lastKnownLocation) {
    const latitude = Number(nextState.lastKnownLocation.latitude)
    const longitude = Number(nextState.lastKnownLocation.longitude)
    nextState.lastKnownLocation = Number.isFinite(latitude) && Number.isFinite(longitude)
      ? { ...nextState.lastKnownLocation, latitude, longitude }
      : null
  }

  nextState.journeyFlow = {
    ...baseState.journeyFlow,
    ...(safeSaved.journeyFlow && typeof safeSaved.journeyFlow === 'object' && !Array.isArray(safeSaved.journeyFlow)
      ? safeSaved.journeyFlow
      : {})
  }
  if (!Array.isArray(nextState.journeyFlow.completedSpotIds)) nextState.journeyFlow.completedSpotIds = []
  if (!Array.isArray(nextState.journeyFlow.events)) nextState.journeyFlow.events = []
  if (!Array.isArray(nextState.journeyFlow.backendNextActions)) nextState.journeyFlow.backendNextActions = []
  nextState.journeyFlow.completedSpotIds = nextState.journeyFlow.completedSpotIds.slice(-200)
  nextState.journeyFlow.events = nextState.journeyFlow.events.slice(0, 30)
  nextState.journeyFlow.backendNextActions = nextState.journeyFlow.backendNextActions.slice(0, 3)

  const arrayKeys = ['guideHistory', 'collections', 'checkins', 'visitHistory', 'collectedStamps', 'chatMemory', 'localReviews', 'localBookings', 'qaEvaluationHistory', 'taskHistory']
  arrayKeys.forEach((key) => {
    if (!Array.isArray(nextState[key])) nextState[key] = []
    nextState[key] = NEWEST_FIRST_ARRAYS.has(key)
      ? nextState[key].slice(0, ARRAY_LIMITS[key])
      : nextState[key].slice(-ARRAY_LIMITS[key])
  })
  ;['taskProgress', 'routeProgress'].forEach((key) => {
    if (!nextState[key] || typeof nextState[key] !== 'object' || Array.isArray(nextState[key])) nextState[key] = {}
  })

  if (isLegacyRemoteTtsReason(nextState.assistantSettings.ttsBlockedReason)) {
    nextState.assistantSettings.ttsBlockedReason = ''
  }

  if (!nextState.assistantSettings.ttsVoice) {
    nextState.assistantSettings.ttsVoice = 'standard-female'
  }

  return nextState
}

function getState() {
  try {
    const saved = wx.getStorageSync(STORE_KEY)
    if (!saved) return cloneDefaultState()
    return normalizeState(saved)
  } catch (error) {
    return cloneDefaultState()
  }
}

function saveState(state) {
  const normalizedState = normalizeState(state)
  try {
    wx.setStorageSync(STORE_KEY, normalizedState)
  } catch (error) {
    console.warn('保存本地状态失败，将继续使用当前会话数据：', error)
  }
  return normalizedState
}

function saveStateStrict(state) {
  const normalizedState = normalizeState(state)
  wx.setStorageSync(STORE_KEY, normalizedState)
  return normalizedState
}

function saveLocation(location = {}) {
  const latitude = Number(location.latitude)
  const longitude = Number(location.longitude)
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null
  const state = getState()
  state.lastKnownLocation = {
    latitude,
    longitude,
    accuracy: Number.isFinite(Number(location.accuracy)) ? Number(location.accuracy) : null,
    source: String(location.source || (location.isRecommended ? 'recommended' : 'realtime')),
    updatedAt: Number(location.updatedAt || Date.now())
  }
  saveState(state)
  return state.lastKnownLocation
}

function bindUserScope(userScopeId) {
  const normalized = String(userScopeId || '').trim()
  if (!normalized) return getState().currentSession
  const state = getState()
  const previous = state.currentSession || {}
  if (previous.userScopeId && previous.userScopeId !== 'anonymous' && previous.userScopeId !== normalized) {
    state.chatMemory = []
    state.localReviews = []
    state.localBookings = []
    state.journeyFlow = cloneDefaultState().journeyFlow
    state.lastKnownLocation = null
  }
  state.currentSession = {
    userScopeId: normalized,
    sessionId: previous.userScopeId === normalized && previous.sessionId
      ? previous.sessionId
      : `session-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    startedAt: previous.userScopeId === normalized && previous.startedAt ? previous.startedAt : Date.now()
  }
  saveState(state)
  return state.currentSession
}

function getTaskState(packageId, tasks = []) {
  const state = getState()
  const saved = state.taskProgress[packageId] || []
  return tasks.map((task, index) => {
    const name = typeof task === 'string' ? task : (task.name || '')
    return {
      name,
      id: typeof task === 'string' ? `task-${index}` : (task.id || `task-${index}`),
      triggerSpot: typeof task === 'string' ? '' : (task.triggerSpot || ''),
      description: typeof task === 'string' ? '' : (task.description || ''),
      difficulty: typeof task === 'string' ? 'easy' : (task.difficulty || 'easy'),
      stamp: typeof task === 'string' ? '' : (task.stamp || ''),
      done: typeof saved[index] === 'boolean' ? saved[index] : false
    }
  })
}

function saveTaskState(packageId, taskStates) {
  const state = getState()
  state.taskProgress[packageId] = taskStates.map((item) => !!item.done)
  state.activePackageId = packageId
  return saveState(state)
}

function addGuideHistory(payload) {
  const state = getState()
  const record = {
    id: `guide-${Date.now()}`,
    createdAt: new Date().toISOString(),
    ...payload
  }
  state.guideHistory = [record].concat(state.guideHistory).slice(0, 20)
  saveState(state)
  return record
}

function addCheckin(spotId, extra = {}) {
  const state = getState()
  const exists = state.checkins.find((item) => item.spotId === spotId)
  if (exists) return exists
  const record = {
    id: `checkin-${spotId}-${Date.now()}`,
    spotId,
    createdAt: new Date().toISOString(),
    timestamp: Date.now(),
    villageId: state.selectedVillageId,
    villageName: state.selectedVillageName,
    role: state.selectedRole,
    ...extra
  }
  state.checkins = [record].concat(state.checkins).slice(0, 200)
  saveState(state)
  return record
}

function isSpotCheckedIn(spotId) {
  const state = getState()
  return state.checkins.some((item) => item.spotId === spotId)
}

function getCheckinCount(villageId) {
  const state = getState()
  if (!villageId) return state.checkins.length
  return state.checkins.filter((item) => item.villageId === villageId).length
}

function collectStamp(stampId, stampName) {
  const state = getState()
  const exists = state.collectedStamps.find((s) => s.stampId === stampId)
  if (exists) return { collected: false, stamp: exists }
  const stamp = {
    stampId,
    name: stampName || stampId,
    collectedAt: new Date().toISOString(),
    villageId: state.selectedVillageId
  }
  state.collectedStamps = [stamp].concat(state.collectedStamps)
  saveState(state)
  return { collected: true, stamp }
}

function getCollectedStamps() {
  const state = getState()
  return state.collectedStamps || []
}

function saveChatMemory(messages) {
  const state = getState()
  state.chatMemory = (messages || []).slice(-ARRAY_LIMITS.chatMemory).map((message) => ({
    id: String(message.id || `memory-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`),
    role: message.role === 'user' ? 'user' : 'assistant',
    content: String(message.content || '').slice(0, 2000),
    answerMode: String(message.answerMode || '').slice(0, 40),
    sources: Array.isArray(message.sources) ? message.sources.slice(0, 8) : [],
    ...(message.role === 'assistant' && Array.isArray(message.recommendationCards)
      ? { recommendationCards: message.recommendationCards.slice(0, 9) }
      : {}),
    timestamp: Number(message.timestamp || Date.now())
  }))
  saveState(state)
}

function getChatMemory() {
  const state = getState()
  return state.chatMemory || []
}

function addLocalReview(payload = {}) {
  const state = getState()
  const review = {
    _id: String(payload._id || `local-review-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`),
    itemId: String(payload.itemId || payload.placeId || ''),
    placeId: String(payload.placeId || payload.itemId || ''),
    placeName: String(payload.placeName || '地点').slice(0, 100),
    rating: Math.max(1, Math.min(5, Number(payload.rating || 5))),
    content: String(payload.content || payload.text || '').slice(0, 300),
    text: String(payload.text || payload.content || '').slice(0, 300),
    status: 'published',
    source: 'local-feedback',
    clientReviewId: String(payload.clientReviewId || ''),
    synced: Boolean(payload.synced),
    status: String(payload.status || (payload.synced ? 'published' : 'pending')),
    createdAt: Number(payload.createdAt || Date.now())
  }
  const existingIndex = (state.localReviews || []).findIndex((item) => (
    (review._id && item._id === review._id) ||
    (!review._id && review.clientReviewId && item.clientReviewId === review.clientReviewId)
  ))
  if (existingIndex >= 0) state.localReviews.splice(existingIndex, 1, { ...state.localReviews[existingIndex], ...review })
  else state.localReviews = [review].concat(state.localReviews || []).slice(0, ARRAY_LIMITS.localReviews)
  saveState(state)
  return review
}

function updateLocalReview(reviewId, patch = {}) {
  const state = getState()
  const index = (state.localReviews || []).findIndex((item) => item._id === reviewId || item.clientReviewId === reviewId)
  if (index < 0) return null
  state.localReviews[index] = { ...state.localReviews[index], ...patch }
  saveState(state)
  return state.localReviews[index]
}

function getLocalReviews(placeId = '') {
  const reviews = getState().localReviews || []
  return placeId ? reviews.filter((item) => item.placeId === placeId || item.itemId === placeId) : reviews
}

function addLocalBooking(payload = {}) {
  const itemId = String(payload.itemId || '').trim().slice(0, 100)
  if (!itemId) return null
  const state = getState()
  const booking = {
    _id: 'local-booking-' + itemId,
    itemId,
    itemType: String(payload.itemType || '').slice(0, 30),
    itemName: String(payload.itemName || '地点服务').slice(0, 200),
    status: 'pending_sync',
    statusText: '本机待同步',
    note: String(payload.note || '待向商家确认').slice(0, 500),
    localOnly: true,
    createdAt: Number(payload.createdAt || Date.now()),
    updatedAt: Date.now()
  }
  const existingIndex = (state.localBookings || []).findIndex((item) => item.itemId === itemId)
  if (existingIndex >= 0) state.localBookings.splice(existingIndex, 1, { ...state.localBookings[existingIndex], ...booking })
  else state.localBookings = [booking].concat(state.localBookings || []).slice(0, ARRAY_LIMITS.localBookings)
  saveState(state)
  return booking
}

function removeLocalBooking(bookingId) {
  const state = getState()
  const current = state.localBookings || []
  const next = current.filter((item) => item._id !== bookingId && item.itemId !== bookingId)
  if (next.length === current.length) return false
  state.localBookings = next
  saveState(state)
  return true
}

function getLocalBookings() {
  return getState().localBookings || []
}

function addQaEvaluationRecord(payload = {}) {
  const state = getState()
  const record = {
    id: String(payload.id || `qa-run-${Date.now()}`),
    generatedAt: String(payload.generatedAt || new Date().toISOString()),
    total: Math.max(0, Number(payload.total || 0)),
    passed: Math.max(0, Number(payload.passed || 0)),
    failed: Math.max(0, Number(payload.failed || 0)),
    accuracy: Math.max(0, Math.min(100, Number(payload.accuracy || 0))),
    mode: String(payload.mode || '本地知识与规则自动评测').slice(0, 100)
  }
  state.qaEvaluationHistory = [record].concat(state.qaEvaluationHistory || []).slice(0, ARRAY_LIMITS.qaEvaluationHistory)
  saveState(state)
  return record
}

function getQaEvaluationHistory() {
  return getState().qaEvaluationHistory || []
}

function addExplorerExp(points) {
  const state = getState()
  state.totalExp = (state.totalExp || 0) + points
  const levelThresholds = [0, 50, 150, 300, 500, 800]
  let newLevel = 0
  for (let i = 0; i < levelThresholds.length; i++) {
    if (state.totalExp >= levelThresholds[i]) newLevel = i
  }
  state.explorerLevel = newLevel
  saveState(state)
  return { level: newLevel, totalExp: state.totalExp }
}

function getExplorerInfo() {
  const state = getState()
  const levelNames = ['初来乍到', '灵山新客', '路线熟客', '文化行者', '灵山达人', '智慧导览家']
  const levelThresholds = [0, 50, 150, 300, 500, 800]
  const level = state.explorerLevel || 0
  const currentThreshold = levelThresholds[level] || 0
  const nextThreshold = levelThresholds[level + 1] || currentThreshold
  const progress = nextThreshold > currentThreshold
    ? Math.round(((state.totalExp - currentThreshold) / (nextThreshold - currentThreshold)) * 100)
    : 100
  return {
    level,
    levelName: levelNames[level] || levelNames[levelNames.length - 1],
    totalExp: state.totalExp || 0,
    progress,
    nextLevelName: levelNames[level + 1] || '已满级'
  }
}

module.exports = {
  getState,
  saveState,
  saveStateStrict,
  saveLocation,
  bindUserScope,
  getTaskState,
  saveTaskState,
  addGuideHistory,
  addCheckin,
  isSpotCheckedIn,
  getCheckinCount,
  collectStamp,
  getCollectedStamps,
  saveChatMemory,
  getChatMemory,
  addLocalReview,
  updateLocalReview,
  getLocalReviews,
  addLocalBooking,
  removeLocalBooking,
  getLocalBookings,
  addQaEvaluationRecord,
  getQaEvaluationHistory,
  addExplorerExp,
  getExplorerInfo
}
