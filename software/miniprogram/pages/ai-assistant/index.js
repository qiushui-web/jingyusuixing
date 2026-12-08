const { createAudioContext, isStudioPreview, cloud: weChatCloud } = require('../../utils/finclip-platform')
const { chatWithAssistant, synthesizeSpeech, transcribeSpeech, config } = require('../../utils/assistant-client')
const { pendingReply, unavailableReply, cleanVisitorReply, visitorRecommendationReason } = require('../../utils/visitor-reply')
const { splitAssistantSpeech } = require('../../utils/voice-cache')
const { robotPoses, robotModes, getRobotMode } = require('../../utils/robot-assets')
const digitalHuman = require('../../utils/digital-human-runtime')
const store = require('../../utils/runtime-store')
const {
  voicePresetGroups,
  voiceOptionList,
  getVoiceOptionById,
  getVoiceOptionByVoiceKey,
  resolveVoiceOption,
  getDefaultVoiceOption
} = require('../../utils/voice-presets')
const {
  getDefaultVillage,
  getEnabledVillages,
  getVillageById,
  getVillageGuidePlan,
  getVillageGeoZone: getRegisteredVillageGeoZone,
  getVillageNarrative: getRegisteredVillageNarrative,
  getVillageServices,
  getVillageSpots,
  getSpotById: getRegisteredSpotById
} = require('../../utils/village-registry')
const { decorateSpot } = require('../../utils/content-decorators')
const { serviceModules } = require('../../utils/lingshan-content')
const { getDistanceMeters, formatDistance } = require('../../utils/geo')
const { normalizeAudioExt, writeAudioFile, removeAudioFile, downloadAudioSource } = require('../../utils/audio')
const { stopSceneVoice } = require('../../utils/scene-voice')
const globalVoice = require('../../utils/global-voice')
const { resolveVoice } = require('../../utils/voice-policy')
const { getLastWeather, buildWeatherContext } = require('../../utils/weather-service')
const journeyOrchestrator = require('../../utils/journey-orchestrator')

let activeVillages = []
let primaryVillage = null
let enabledVillageIds = []

let innerAudio = null
let currentAudioFile = ''
let locationTimer = null
let previewingVoice = false
let lastGuideBroadcastAt = 0
let previewVoiceEndTip = ''
let speechQueue = []
let speechQueueRunning = false
let currentSpeechPriority = -1
let speechSequence = 0
let speechRequestToken = 0
let activeSpeechResponseId = ''
let speakingPoseAlternator = false
let assistantPlaybackToken = 0
let assistantStartupTimer = null
let responseSequence = 0
const announcedRouteIds = new Set()
const LOCATION_FEATURE_ENABLED = true

function clearSpeechQueue() {
  speechRequestToken += 1
  speechQueue.forEach((item) => {
    item.cancelled = true
    if (item.preparedFilePath) removeAudioFile(item.preparedFilePath)
  })
  speechQueue = []
}

function extractWakePhrase(text = '') {
  const original = String(text || '').trim()
  const normalized = original.replace(/[，。！？!?、,.\s]/g, '')
  const index = normalized.indexOf('小景小景')
  if (index < 0) return { woke: false, command: original }
  return { woke: true, command: normalized.slice(index + 4).trim() }
}

const roleLabels = {
  visitor: '游客',
  student: '研学学生',
  party: '党建团队',
  team: '实践队',
  senior: '长辈模式'
}

const roleProfiles = {
  visitor: {
    name: '游客',
    guideTone: '讲解简洁清楚，重点说怎么走、先看什么、为什么值得看。',
    defaultMode: 'guide',
    ttsSpeed: 1,
    quickQuestions: [
      { id: 'visitor-scenic', label: '附近景点', text: '附近有哪些值得去的景点？' },
      { id: 'visitor-1', label: '九龙灌浴', text: '九龙灌浴几点开始？' },
      { id: 'visitor-2', label: '大佛怎么走', text: '结合我现在的位置，告诉我去灵山大佛怎么走。' },
      { id: 'visitor-3', label: '梵宫看什么', text: '梵宫最值得看的内容是什么？请用好懂的方式介绍。' },
      { id: 'visitor-4', label: '少走路路线', text: '请为我安排一条少走路、能看核心景点的路线。' }
    ]
  },
  student: {
    name: '研学学生',
    guideTone: '像带队老师一样安排观察任务、知识点和现场讨论。',
    defaultMode: 'study',
    ttsSpeed: 1,
    quickQuestions: [
      { id: 'student-1', label: '建筑对比', text: '请设计一个梵宫与传统建筑对比观察任务。' },
      { id: 'student-2', label: '演出观察', text: '观看九龙灌浴时，可以从哪些叙事和舞台表达角度观察？' },
      { id: 'student-3', label: '观察要点', text: '这一站有什么值得我现场观察的？' },
      { id: 'student-4', label: '一分钟讲解', text: '请用一分钟介绍这一站的官方文化看点。' }
    ]
  },
  party: {
    name: '党建团队',
    guideTone: '突出精神脉络、现场教学和参观后的感悟提炼。',
    defaultMode: 'guide',
    ttsSpeed: 0.95,
    quickQuestions: [
      { id: 'party-1', label: '精神提炼', text: '请按党建团队场景，提炼这条路线的精神关键词。' },
      { id: 'party-2', label: '现场教学', text: '请为这一站设计一段现场教学导语。' },
      { id: 'party-3', label: '感悟提示', text: '参观完这一站后，适合从哪些角度写感悟？' },
      { id: 'party-4', label: '服务延伸', text: '这一站可以延伸出哪些基层服务或志愿行动？' }
    ]
  },
  team: {
    name: '实践队',
    guideTone: '强调景区知识、路线讲解和现场观察提示。',
    defaultMode: 'study',
    ttsSpeed: 1.05,
    quickQuestions: [
      { id: 'team-1', label: '调研任务', text: '请给实践队安排一个能在当前点位完成的调研任务。' },
      { id: 'team-2', label: '采访提纲', text: '如果要采访讲解员或居民，我该先问哪些问题？' },
      { id: 'team-3', label: '文化看点', text: '这一站有哪些值得关注的历史文化看点？' },
      { id: 'team-4', label: '参观建议', text: '请给出这一站的参观顺序和注意事项。' }
    ]
  },
  senior: {
    name: '长辈模式',
    guideTone: '句子更短，语速更稳，优先提示怎么走、哪里能休息。',
    defaultMode: 'service',
    ttsSpeed: 0.85,
    quickQuestions: [
      { id: 'senior-1', label: '找观光车', text: '附近哪里可以乘观光车？请用短句告诉我怎么走。' },
      { id: 'senior-2', label: '找休息点', text: '请告诉我最近的休息点和卫生间在哪里。' },
      { id: 'senior-3', label: '少台阶路线', text: '请安排一条少台阶、节奏慢的核心游览路线。' },
      { id: 'senior-4', label: '慢速讲解', text: '请放慢语速，用更短更清楚的话讲当前点位。' }
    ]
  }
}

const defaultQuickQuestions = roleProfiles.visitor.quickQuestions

const assistantSettingDefaults = {
  homeWelcomeEnabled: true,
  chatAutoSpeak: true,
  guideAutoBroadcast: true,
  ttsSpeed: 1,
  ttsVolume: 1
}

const speechRateOptions = [
  { id: 'slow', value: 0.9, label: '舒缓' },
  { id: 'normal', value: 1, label: '标准' },
  { id: 'fast', value: 1.1, label: '轻快' },
  { id: 'faster', value: 1.2, label: '明快' }
]

const speechVolumeOptions = [
  { id: 'soft', value: 0.8, label: '柔和' },
  { id: 'normal', value: 1, label: '标准' },
  { id: 'loud', value: 1.2, label: '清亮' }
]

const ttsProviderOptions = config.ttsProviderOptions || [
  { id: 'edge-tts', label: '小景自然语音', desc: '根据回答内容自动生成并播放讲解。' }
]
const GUIDE_BROADCAST_TRIGGER_METERS = 220
const GUIDE_BROADCAST_COOLDOWN_MS = 45000

const defaultBaseUrl = config.defaultBaseUrl || 'cloud-function'

const villageMapCenters = {
  'wuxi-lingshan-scenic-area': { latitude: 31.4172, longitude: 120.0925 }
}
const DEMO_GUIDE_LOCATION = {
  latitude: 31.4147,
  longitude: 120.094,
  accuracy: 20,
  source: 'demo'
}

function getSpotCoordinates(villageId, spotId) {
  const spot = getVillageSpots(villageId).find((item) => item.id === spotId)
  if (!spot || typeof spot.latitude !== 'number' || typeof spot.longitude !== 'number') return null
  return { latitude: spot.latitude, longitude: spot.longitude }
}

const villageSceneThemes = {
  'wuxi-lingshan-scenic-area': {
    title: '无锡灵山圣境智慧导览',
    subtitle: '围绕大佛、九龙灌浴、梵宫和坛城组织实时讲解与演出提醒',
    accent: '#1686d9',
    background: 'linear-gradient(180deg, #dceffc 0%, #eef8fc 52%, #f7fbfd 100%)',
    sceneLabel: '无锡灵山圣境'
  }
}

const villageSceneLayouts = {
  'wuxi-lingshan-scenic-area': {
    'ls-001': { left: '16%', top: '78%', tag: '文化序章' }, 'ls-002': { left: '26%', top: '67%', tag: '智慧之门' },
    'ls-003': { left: '38%', top: '56%', tag: '动态演艺' }, 'ls-004': { left: '47%', top: '48%', tag: '石雕艺术' },
    'ls-005': { left: '56%', top: '43%', tag: '亲子互动' }, 'ls-006': { left: '64%', top: '35%', tag: '千年古刹' },
    'ls-007': { left: '74%', top: '20%', tag: '核心地标' }, 'ls-008': { left: '68%', top: '27%', tag: '文化博览' },
    'ls-009': { left: '42%', top: '30%', tag: '艺术殿堂' }, 'ls-010': { left: '28%', top: '28%', tag: '多元文化' },
    'ls-011': { left: '58%', top: '52%', tag: '祈福景观' }, 'ls-012': { left: '22%', top: '42%', tag: '南传建筑' }
  }
}

const sceneCategoryMeta = {
  scenic: { label: '景点', tone: 'scenic', color: '#1686d9' },
  history: { label: '历史', tone: 'history', color: '#8b572a' },
  culture: { label: '文化', tone: 'culture', color: '#3f7d4e' },
  figure: { label: '人物', tone: 'figure', color: '#cc7a29' },
  service: { label: '服务', tone: 'service', color: '#60758f' }
}

const markerIcons = {
  scenic: robotPoses.guide,
  history: robotPoses.sideTalk,
  culture: robotPoses.heart,
  figure: robotPoses.salute,
  service: robotPoses.listen,
  current: robotPoses.walk
}

function requestGuideLocation({ success, fail }) {
  require('../../utils/location-service').requestLocation({ success, fail })
}

function getNarrativeAtlas(villageId) {
  return getRegisteredVillageNarrative(villageId)
    || (primaryVillage && getRegisteredVillageNarrative(primaryVillage.id))
    || { mapPoints: [] }
}

function getVillageGeoZone(villageId) {
  return getRegisteredVillageGeoZone(villageId)
    || (primaryVillage && getRegisteredVillageGeoZone(primaryVillage.id))
    || null
}

function percentToCoordinate(villageId, left, top) {
  const zone = getVillageGeoZone(villageId)
  const bounds = zone && zone.bounds
  if (!bounds) {
    return villageMapCenters[villageId]
      || (primaryVillage && villageMapCenters[primaryVillage.id])
      || { latitude: 31.4172, longitude: 120.0925 }
  }
  const leftPercent = Number(left) / 100
  const topPercent = Number(top) / 100
  const latitude = bounds.maxLatitude - (bounds.maxLatitude - bounds.minLatitude) * topPercent
  const longitude = bounds.minLongitude + (bounds.maxLongitude - bounds.minLongitude) * leftPercent
  return { latitude, longitude }
}

function buildMapPolygons(villageId) {
  const zone = getVillageGeoZone(villageId)
  const bounds = zone && zone.bounds
  if (!bounds) return []
  return [{
    points: [
      { latitude: bounds.maxLatitude, longitude: bounds.minLongitude },
      { latitude: bounds.maxLatitude, longitude: bounds.maxLongitude },
      { latitude: bounds.minLatitude, longitude: bounds.maxLongitude },
      { latitude: bounds.minLatitude, longitude: bounds.minLongitude }
    ],
    strokeWidth: 2,
    strokeColor: '#1686D9AA',
    fillColor: '#F8DDB833'
  }]
}

function buildGuideSceneLinks(points = [], routeStops = []) {
  const pointMap = points.reduce((map, item) => {
    map[item.id] = item
    return map
  }, {})
  const segments = []
  const addSegment = (fromPoint, toPoint, tone = 'route') => {
    if (!fromPoint || !toPoint) return
    const dx = toPoint.leftValue - fromPoint.leftValue
    const dy = toPoint.topValue - fromPoint.topValue
    const length = Math.sqrt(dx * dx + dy * dy)
    if (!length) return
    segments.push({
      id: `${fromPoint.id}-${toPoint.id}-${tone}`,
      left: `${fromPoint.leftValue}%`,
      top: `${fromPoint.topValue}%`,
      width: `${length}%`,
      rotate: `${Math.atan2(dy, dx) * 180 / Math.PI}deg`,
      tone
    })
  }

  const routePoints = routeStops
    .map((stop) => pointMap[stop.spotId] || pointMap[`${stop.spotId}-map`] || null)
    .filter(Boolean)
  routePoints.forEach((point, index) => {
    if (index > 0) {
      addSegment(routePoints[index - 1], point, 'route')
    }
  })

  points
    .filter((item) => item.category === 'figure' || item.category === 'culture' || item.category === 'service')
    .forEach((item) => {
      const scenicTargets = points
        .filter((target) => target.category === 'scenic' || target.category === 'history')
        .sort((a, b) => {
          const distA = Math.abs(a.leftValue - item.leftValue) + Math.abs(a.topValue - item.topValue)
          const distB = Math.abs(b.leftValue - item.leftValue) + Math.abs(b.topValue - item.topValue)
          return distA - distB
        })
      if (scenicTargets[0]) {
        addSegment(item, scenicTargets[0], 'support')
      }
    })

  return segments
}

function buildNarrativeStats(atlas, routeStops, servicePoints) {
  const mapPoints = atlas && atlas.mapPoints ? atlas.mapPoints : []
  return [
    { id: 'route', label: '路线节点', value: String(routeStops.length || 0) },
    { id: 'culture', label: '文化人物', value: String(mapPoints.filter((item) => item.category === 'culture' || item.category === 'figure').length) },
    { id: 'service', label: '服务提示', value: String(Math.max(servicePoints.length || 0, mapPoints.filter((item) => item.category === 'service').length)) }
  ]
}

function buildGuideMapMarkers(villageId, atlas, routeStops = [], currentStop = null) {
  const routeIds = routeStops.reduce((map, item, index) => {
    map[item.spotId] = index + 1
    return map
  }, {})
  return (atlas.mapPoints || []).map((item, index) => {
    const point = item.refSpotId
      ? (getSpotCoordinates(villageId, item.refSpotId) || percentToCoordinate(villageId, item.left, item.top))
      : percentToCoordinate(villageId, item.left, item.top)
    const categoryMeta = sceneCategoryMeta[item.category] || sceneCategoryMeta.scenic
    const order = item.refSpotId && routeIds[item.refSpotId] ? `${routeIds[item.refSpotId]}. ` : ''
    const isCurrent = currentStop && item.refSpotId && currentStop.spotId === item.refSpotId
    return {
      id: index + 1,
      latitude: point.latitude,
      longitude: point.longitude,
      iconPath: isCurrent ? markerIcons.current : (markerIcons[item.category] || markerIcons.scenic),
      width: isCurrent ? 30 : 24,
      height: isCurrent ? 30 : 24,
      alpha: 0.95,
      callout: {
        content: `${categoryMeta.label} ${order}${item.title}`,
        color: isCurrent ? '#FFFFFF' : categoryMeta.color,
        fontSize: 11,
        borderRadius: 8,
        bgColor: isCurrent ? categoryMeta.color : '#FFF8EE',
        padding: 6,
        display: isCurrent ? 'ALWAYS' : 'BYCLICK'
      }
    }
  })
}

function createMessage(role, content, extra = {}) {
  return {
    id: `msg-${Date.now()}-${Math.floor(Math.random() * 10000)}`,
    role,
    content,
    ...extra
  }
}

function trimVisibleMessages(messages = [], limit = 30) {
  return messages.length > limit ? messages.slice(-limit) : messages
}

function getSpotById(id) {
  const spot = getRegisteredSpotById(id)
  return spot ? decorateSpot(spot) : null
}

function buildSpotContext(spot, distanceHint = '') {
  if (!spot) return null
  const decoratedSpot = decorateSpot(spot)
  const structured = decoratedSpot.structured || {}
  return {
    id: decoratedSpot.id,
    name: decoratedSpot.name,
    type: decoratedSpot.type,
    duration: decoratedSpot.duration,
    distance: distanceHint || decoratedSpot.distance || '',
    intro: decoratedSpot.intro,
    storyValue: decoratedSpot.storyValue,
    address: decoratedSpot.address || '',
    openTips: decoratedSpot.openTips || '',
    bestVisitTime: decoratedSpot.bestVisitTime || '',
    highlights: decoratedSpot.highlights || [],
    photoAnalysis: decoratedSpot.photoAnalysis || [],
    watchPoints: decoratedSpot.watchPoints || [],
    serviceGuide: decoratedSpot.serviceGuide || [],
    historyFacts: decoratedSpot.historyFacts || [],
    practicalInfo: decoratedSpot.practicalInfo || [],
    qaCards: decoratedSpot.qaCards || [],
    lectureQuote: decoratedSpot.lectureQuote || '',
    nextAction: decoratedSpot.nextAction || '',
    audioScript: decoratedSpot.audioScript,
    tasks: decoratedSpot.tasks || [],
    tips: decoratedSpot.tips || [],
    structured
  }
}

function buildGuideScenePoints(villageId, routeStops = [], currentStop = null, nearestStopName = '', userLocation = null) {
  const layout = villageSceneLayouts[villageId] || {}
  const atlas = getNarrativeAtlas(villageId)
  const mapPoints = (atlas.mapPoints || []).map((item) => {
    const spot = item.refSpotId ? getSpotById(item.refSpotId) : null
    const routeIndex = item.refSpotId
      ? routeStops.findIndex((stop) => stop.spotId === item.refSpotId)
      : -1
    const fallbackPosition = item.refSpotId && layout[item.refSpotId]
      ? layout[item.refSpotId]
      : null
    const leftValue = Number(item.left != null ? item.left : (fallbackPosition ? parseFloat(fallbackPosition.left) : 28))
    const topValue = Number(item.top != null ? item.top : (fallbackPosition ? parseFloat(fallbackPosition.top) : 28))
    const isCurrent = Boolean(currentStop && item.refSpotId && currentStop.spotId === item.refSpotId)
    const isNearest = Boolean(
      nearestStopName
      && (
        nearestStopName === item.title
        || (spot && nearestStopName === spot.name)
      )
    )
    const categoryMeta = sceneCategoryMeta[item.category] || sceneCategoryMeta.scenic
    return {
      id: item.refSpotId || item.id,
      nodeId: item.id,
      routeIndex,
      index: routeIndex >= 0 ? routeIndex + 1 : 0,
      name: item.title,
      type: spot ? spot.type : categoryMeta.label,
      tag: categoryMeta.label,
      category: item.category,
      summary: item.summary || '',
      instruction: spot ? spot.audioScript : '',
      punchTip: spot && spot.tips && spot.tips[0] ? spot.tips[0] : '',
      leftValue,
      topValue,
      left: `${leftValue}%`,
      top: `${topValue}%`,
      isCurrent,
      isNearest,
      cardTone: isCurrent ? 'current' : (isNearest ? 'nearest' : categoryMeta.tone)
    }
  })

  let currentPoint = null
  if (userLocation && mapPoints.length) {
    const nearestPoint = mapPoints.find((item) => item.isNearest) || mapPoints.find((item) => item.isCurrent) || mapPoints[0]
    currentPoint = {
      left: nearestPoint.left,
      top: nearestPoint.top
    }
  }

  return {
    points: mapPoints,
    currentPoint,
    links: buildGuideSceneLinks(mapPoints, routeStops)
  }
}

async function playAudioSource(audioContext, source, fileID = '') {
  if (!audioContext || !source) return
  audioContext.autoplay = false
  audioContext.startTime = 0
  audioContext.obeyMuteSwitch = false
  const token = ++assistantPlaybackToken
  const downloadStartedAt = Date.now()
  const filePath = await downloadAudioSource(source, fileID)
  const downloadMs = Date.now() - downloadStartedAt
  if (token !== assistantPlaybackToken) return
  let started = false
  let playTimer = null
  const startPlayback = () => {
    if (started) return
    if (token !== assistantPlaybackToken) {
      if (typeof audioContext.offCanplay === 'function') audioContext.offCanplay(startPlayback)
      return
    }
    started = true
    if (playTimer) clearTimeout(playTimer)
    if (typeof audioContext.offCanplay === 'function') audioContext.offCanplay(startPlayback)
    audioContext.play()
  }
  if (typeof audioContext.onCanplay === 'function') audioContext.onCanplay(startPlayback)
  audioContext.src = filePath
  audioContext._voiceDownloadMs = downloadMs
  audioContext._voicePlaybackStartedAt = Date.now()
  playTimer = setTimeout(startPlayback, 150)
}

function clearCurrentAudioFile() {
  if (!currentAudioFile) return
  removeAudioFile(currentAudioFile)
  currentAudioFile = ''
}

function buildBaseUrlHint(baseUrl) {
  if (/47\.254\.247\.1/.test(String(baseUrl || ''))) {
    return '小景正在准备导览服务，请稍后再试。'
  }
  if (config.isShareSafeBaseUrl && config.isShareSafeBaseUrl(baseUrl)) {
    return '小景服务已连接，可正常使用文字问答与语音播报。'
  }
  if (config.isSecureBaseUrl && config.isSecureBaseUrl(baseUrl)) {
    return '小景服务已切换到线上访问，请保持网络畅通。'
  }
  return '当前使用本地服务，请保持电脑端运行。'
}

function buildTtsHealthSummary(healthData = {}) {
  if (!healthData) {
    return {
      ok: false,
      detail: '未获取到语音服务状态'
    }
  }

  if (healthData.capabilities && typeof healthData.capabilities.tts === 'string') {
    const ttsText = String(healthData.capabilities.tts)
    const ready = /ready/i.test(ttsText)
    return {
      ok: ready,
      detail: ready ? `语音可用：${ttsText}` : `语音未就绪：${ttsText}`
    }
  }

  if (healthData.ttsAvailable) {
    const fallbackProviders = Array.isArray(healthData.ttsFallbackProviders) ? healthData.ttsFallbackProviders : []
    const fallbackText = fallbackProviders.length ? `，可回退到 ${fallbackProviders.join(' / ')}` : ''
    return {
      ok: true,
      provider: healthData.ttsProvider || 'tts',
      model: healthData.ttsModel || '',
      fallbackProviders,
      detail: `语音可用：${healthData.ttsProvider || 'tts'}${healthData.ttsModel ? ` / ${healthData.ttsModel}` : ''}${fallbackText}`
    }
  }

  return {
    ok: false,
    detail: healthData.ttsRuntimeReason || healthData.message || '语音引擎未就绪'
  }
}

function getTtsProviderLabel(provider) {
    const selectedProvider = String(provider || config.ttsProvider || 'siliconflow-tts').trim()
  const matched = ttsProviderOptions.find((item) => item.id === selectedProvider)
  return matched ? matched.label : selectedProvider
}

function buildTtsHealthText(summary = {}, healthData = {}) {
  return summary.ok || healthData.ttsAvailable
    ? '语音播报可正常使用'
    : '语音播报正在准备中'
}

function isServicePayloadReady(payload = {}) {
  if (payload.ok) return true
  if (String(payload.status || '').toLowerCase() === 'ok') return true
  return false
}

function getModePoseKey(mode, guideMapEnabled = false) {
  const modeId = mode && mode.id ? mode.id : ''
  if (modeId === 'guide') {
    return guideMapEnabled ? 'walk' : 'guide'
  }
  if (modeId === 'chat') return 'talk'
  if (modeId === 'service') return 'salute'
  if (modeId === 'study') return 'think'
  return mode && mode.pose ? mode.pose : 'welcome'
}

function getStatusPoseKey(status, data = {}) {
  if (status === 'listening') return 'listen'
  if (status === 'thinking') return 'think'
  if (status === 'speaking') {
    speakingPoseAlternator = !speakingPoseAlternator
    return data.guideMapEnabled || speakingPoseAlternator ? 'sideTalk' : 'talk'
  }
  if (status === 'guide') return 'walk'
  if (status === 'success') return 'heart'
  if (status === 'warning' || status === 'error') return 'bow'
  return getModePoseKey(data.activeMode, data.guideMapEnabled)
}

function getRoleProfile(roleId) {
  return roleProfiles[roleId] || roleProfiles.visitor
}

function getActionPoseKey(action = {}) {
  const type = action.type || ''
  if (type === 'open_routes' || type === 'open_story' || type === 'open_spot') return 'guide'
  if (type === 'open_task') return 'think'
  if (type === 'open_memory') return 'heart'
  if (type === 'open_senior' || type === 'open_home') return 'salute'
  if (type === 'open_villages') return 'walk'
  if (type === 'open_npc') return 'talk'
  return ''
}

function inferFrontAction(message = '', reply = '', context = {}) {
  const input = `${message || ''} ${reply || ''}`
  const currentStop = context.currentStop || null
  if (/大照壁|灵山胜境题字/.test(input)) return { type: 'open_spot', spotId: 'ls-001', label: '查看灵山大照壁' }
  if (/五智门|菩提大道/.test(input)) return { type: 'open_spot', spotId: 'ls-002', label: '查看五智门与菩提大道' }
  if (/九龙灌浴|花开见佛/.test(input)) return { type: 'open_spot', spotId: 'ls-003', label: '查看九龙灌浴' }
  if (/降魔浮雕|阿育王柱/.test(input)) return { type: 'open_spot', spotId: 'ls-004', label: '查看降魔浮雕与阿育王柱' }
  if (/百子戏弥勒|弥勒/.test(input)) return { type: 'open_spot', spotId: 'ls-005', label: '查看百子戏弥勒' }
  if (/祥符禅寺|古银杏|禅钟/.test(input)) return { type: 'open_spot', spotId: 'ls-006', label: '查看祥符禅寺' }
  if (/灵山大佛|登云道|施无畏印|施与愿印/.test(input)) return { type: 'open_spot', spotId: 'ls-007', label: '查看灵山大佛' }
  if (/佛教文化博览馆/.test(input)) return { type: 'open_spot', spotId: 'ls-008', label: '查看佛教文化博览馆' }
  if (/灵山梵宫|梵宫|吉祥颂/.test(input)) return { type: 'open_spot', spotId: 'ls-009', label: '查看灵山梵宫' }
  if (/五印坛城|坛城/.test(input)) return { type: 'open_spot', spotId: 'ls-010', label: '查看五印坛城' }
  if (/天下第一掌|佛掌/.test(input)) return { type: 'open_spot', spotId: 'ls-011', label: '查看天下第一掌' }
  if (/曼飞龙塔/.test(input)) return { type: 'open_spot', spotId: 'ls-012', label: '查看曼飞龙塔' }
  if (/当前点位|这一站|这里|讲解/.test(input) && currentStop && currentStop.spotId) {
    return { type: 'open_spot', spotId: currentStop.spotId, label: `查看${currentStop.spotName || currentStop.title}` }
  }
  if (/游客服务|服务中心|停车|卫生间|休息/.test(input)) {
    return { type: 'open_spot', spotId: 'ls-001', label: '查看灵山入口服务区域' }
  }
  if (/路线|导览|下一站|怎么走/.test(input)) return { type: 'open_story', label: '打开故事导览' }
  if (/任务|研学|观察/.test(input)) return { type: 'open_task', label: '打开研学任务' }
  if (/记忆馆|数字记忆/.test(input)) return { type: 'open_memory', label: '打开数字记忆馆' }
  if (/长辈|老人|一键听/.test(input)) return { type: 'open_senior', label: '打开长辈一键听' }
  if (/村落|选村/.test(input)) return { type: 'open_villages', label: '打开村落选择' }
  return { type: 'none', label: '仅回答，不执行页面操作' }
}

function findVillageByLocation(userLocation) {
  if (!userLocation) return null
  return activeVillages.find((village) => {
    const zone = getVillageGeoZone(village.id)
    const bounds = zone && zone.bounds
    if (!bounds) return false
    return userLocation.latitude >= bounds.minLatitude
      && userLocation.latitude <= bounds.maxLatitude
      && userLocation.longitude >= bounds.minLongitude
      && userLocation.longitude <= bounds.maxLongitude
  }) || null
}

Page({
  data: {
    assistantName: '小景',
    model: config.model,
    ttsVoice: config.ttsVoice,
    voicePresetGroups,
    voiceOptionList,
    voiceOptionId: getDefaultVoiceOption().id,
    voiceAutoSwitch: false,
    activeVoiceOptionName: getDefaultVoiceOption().name,
    activeVoiceOptionDesc: getDefaultVoiceOption().desc,
    ttsProviderLabel: config.ttsProviderLabel || '云端语音播报',
    ttsProvider: config.ttsProvider || 'siliconflow-tts',
    ttsProviderOptions,
    ttsHealthProvider: '',
    ttsHealthModel: '',
    ttsHealthFallbacks: '',
    ttsHealthText: '',
    remoteApiKey: '',
    expandedVoicePresetId: '',
    speechRateOptions,
    speechVolumeOptions,
    baseUrl: defaultBaseUrl,
    baseUrlInput: defaultBaseUrl,
    defaultBaseUrl,
    serviceStatusText: '文字问答可用',
    serviceStatusOk: false,
    checkingService: false,
    baseUrlHint: buildBaseUrlHint(defaultBaseUrl),
    showAdvancedServiceSettings: true,
    ttsAvailable: true,
    silentMode: false,
    ttsBlockedReason: '',
    robotPoses,
    robotModes,
    activeModeId: robotModes[0].id,
    activeMode: robotModes[0],
    robotImage: robotPoses[getModePoseKey(robotModes[0], false)],
    villageTabs: [],
    activeVillageId: '',
    activeVillageName: '',
    currentPlan: null,
    routeStops: [],
    activeStopIndex: 0,
    currentStop: null,
    servicePoints: [],
    serviceModules,
    showServicePanel: false,
    selectedRole: '',
    selectedRoleName: '游客',
    userLocation: DEMO_GUIDE_LOCATION,
    locationText: '参考位置：灵山大照壁附近',
    demoLocationEnabled: true,
    mapLatitude: villageMapCenters['wuxi-lingshan-scenic-area'].latitude,
    mapLongitude: villageMapCenters['wuxi-lingshan-scenic-area'].longitude,
    mapScale: 16,
    mapMarkers: [],
    mapPolyline: [],
    mapPolygons: [],
    guideSceneTheme: villageSceneThemes['wuxi-lingshan-scenic-area'],
    guideSceneNarrative: { mapPoints: [] },
    guideScenePoints: [],
    guideSceneLinks: [],
    guideSceneStats: [],
    guideSceneCurrentPoint: null,
    guideSceneHint: '开启导览后，将进入无锡灵山圣境可视化导览地图。',
    guideMapEnabled: false,
    guideTracking: false,
    guideStatusText: '开启导览后，将根据地图位置持续提供点位播报与路线提示。',
    guideBroadcastTriggerMeters: GUIDE_BROADCAST_TRIGGER_METERS,
    guideBroadcastStatus: '自动播报待开启',
    nearestStopName: '待定位',
    nearestStopDistance: '待定位',
    lastBroadcastStopId: '',
    activeMediaSpot: null,
    showSettings: false,
    globallyMuted: false,
    chatAutoSpeak: assistantSettingDefaults.chatAutoSpeak,
    guideAutoBroadcast: assistantSettingDefaults.guideAutoBroadcast,
    homeWelcomeEnabled: assistantSettingDefaults.homeWelcomeEnabled,
    ttsSpeed: assistantSettingDefaults.ttsSpeed,
    ttsVolume: assistantSettingDefaults.ttsVolume,
    inputValue: '',
    loading: false,
    recording: false,
    transcribing: false,
    wakeListening: false,
    asrAvailable: true,
    asrProvider: '',
    voiceTip: '',
    speechStatusTone: 'idle',
    speechStatusTitle: '待命中',
    speechStatusDesc: '输入问题或点快捷提问，小景会接着讲。',
    mouthFrame: 0,
    digitalHumanSkin: 'lingshan',
    motionEnabled: true,
    scrollTarget: '',
    lastAssistantReply: '',
    activePlayingResponseId: '',
    messages: [
      createMessage('assistant', '你好呀，我是小景。想先去哪儿逛逛？')
    ],
    roleGuideTone: roleProfiles.visitor.guideTone,
    quickQuestions: defaultQuickQuestions
  },
  initializeAudio() {
    const audio = createAudioContext()
    innerAudio = audio
    if (audio) {
      audio.autoplay = false
      audio.obeyMuteSwitch = false
      audio.onPlay(() => {
        if (audio !== innerAudio) return
        if (innerAudio._voicePlaybackStartedAt) {
          this._lastVoiceTiming = { ...(this._lastVoiceTiming || {}), downloadMs: innerAudio._voiceDownloadMs || 0, firstFrameMs: Date.now() - innerAudio._voicePlaybackStartedAt }
        }
        digitalHuman.setStatus(this.data.guideMapEnabled ? 'guide' : 'speaking', { source: 'assistant-audio' })
        this.updateSpeechStatus('speaking')
        this.setData({ activePlayingResponseId: activeSpeechResponseId, voiceTip: '小景正在说话…' })
        this.prefetchSpeechQueue()
      })
      audio.onEnded(() => {
        if (audio !== innerAudio) return
        if (previewingVoice) {
          previewingVoice = false
          clearCurrentAudioFile()
          this.setData({
            voiceTip: previewVoiceEndTip || '音色试听结束，可以继续文字提问。'
          })
          previewVoiceEndTip = ''
          this.updateSpeechStatus(this.getIdleSpeechStatus())
          digitalHuman.setStatus(this.getIdleSpeechStatus(), { source: 'assistant-audio' })
          globalVoice.release('assistant-voice')
          return
        }
        clearCurrentAudioFile()
        speechQueueRunning = false
        currentSpeechPriority = -1
        activeSpeechResponseId = ''
        const playbackState = { activePlayingResponseId: '' }
        if (!speechQueue.length && this.data.voiceTip === '小景正在说话…') {
          playbackState.voiceTip = ''
        }
        this.setData(playbackState)
        this.processSpeechQueue()
      })
      audio.onStop(() => {
        if (audio !== innerAudio) return
        if (previewingVoice) {
          previewingVoice = false
          clearCurrentAudioFile()
          previewVoiceEndTip = ''
          this.updateSpeechStatus(this.getIdleSpeechStatus())
          globalVoice.release('assistant-voice')
          return
        }
        clearCurrentAudioFile()
        speechQueueRunning = false
        currentSpeechPriority = -1
        activeSpeechResponseId = ''
        this.setData({ activePlayingResponseId: '' })
        this.processSpeechQueue()
      })
      audio.onError((error) => {
        if (audio !== innerAudio) return
        console.warn('Inner audio playback failed:', error)
        clearCurrentAudioFile()
        if (previewingVoice) {
          previewingVoice = false
          previewVoiceEndTip = ''
        }
        speechQueueRunning = false
        currentSpeechPriority = -1
        speechRequestToken += 1
        clearSpeechQueue()
        activeSpeechResponseId = ''
        globalVoice.release('assistant-voice')
        this.setData({
          activePlayingResponseId: '',
          voiceTip: '语音播放失败，请稍后重试或继续阅读文字'
        })
        this.updateSpeechStatus('error', '语音播放失败，请稍后重试或继续阅读文字。')
      })
    }
  },
  onLoad(options = {}) {
    this._sourceEntry = 'assistant'
    activeVillages = getEnabledVillages()
    primaryVillage = getDefaultVillage() || activeVillages[0] || null
    enabledVillageIds = activeVillages.map((item) => item.id)
    const fallbackVillageId = primaryVillage ? primaryVillage.id : ''
    const fallbackVillageName = primaryVillage ? primaryVillage.name : ''
    this.setData({
      villageTabs: activeVillages.map((item) => ({ id: item.id, name: item.name })),
      activeVillageId: fallbackVillageId,
      activeVillageName: fallbackVillageName,
      mapLatitude: primaryVillage ? villageMapCenters[fallbackVillageId].latitude : this.data.mapLatitude,
      mapLongitude: primaryVillage ? villageMapCenters[fallbackVillageId].longitude : this.data.mapLongitude,
      guideSceneTheme: primaryVillage ? villageSceneThemes[fallbackVillageId] : this.data.guideSceneTheme,
      guideSceneNarrative: primaryVillage ? getNarrativeAtlas(fallbackVillageId) : this.data.guideSceneNarrative
    })
    this.initializeAudio()
    this.unregisterAssistantController = globalVoice.registerController('assistant-voice', () => this.stopSpeaking())
    this.unregisterAssistantAudio = globalVoice.registerStopper(() => this.stopSpeaking())
    this.unsubscribeGlobalVoice = globalVoice.subscribe((muted) => {
      if (this.data.globallyMuted !== muted) this.setData({ globallyMuted: muted })
    })
    this.unsubscribeDigitalHuman = digitalHuman.subscribe((runtime) => {
      this.setData({
        mouthFrame: runtime.mouthFrame,
        lipSyncEnabled: runtime.lipSyncEnabled,
        robotImage: runtime.imagePath || robotPoses[runtime.pose] || robotPoses.welcome,
        robotPoses: { ...robotPoses },
        digitalHumanSkin: runtime.skin,
        motionEnabled: runtime.motionEnabled
      })
    })
    if (options.base) {
      const decodedBaseUrl = decodeURIComponent(options.base)
      config.setBaseUrl(decodedBaseUrl)
    }
    const query = options.query
      ? decodeURIComponent(options.query)
      : (options.prompt ? decodeURIComponent(options.prompt) : '')
    const state = store.getState()
    const demoLocationEnabled = state.assistantDemoLocationEnabled !== false
    const assistantSettings = getAssistantSettings(state)
    const savedMessages = store.getChatMemory()
      .filter((message) => message.role === 'user' || (message.content !== '小景正在整理回答。' && message.content !== pendingReply))
      .map((message) => message.role === 'user' ? message : {
        ...message,
        content: cleanVisitorReply(message.content) || unavailableReply,
        failed: message.failed || message.content === unavailableReply
      })
    const savedVoiceOptionId = state.assistantSettings && state.assistantSettings.voiceOptionId
      ? state.assistantSettings.voiceOptionId
      : ''
    const savedVoiceOption = resolveVoiceOption(savedVoiceOptionId, assistantSettings.ttsVoice)
    const selectedRole = state.selectedRole || ''
    const roleProfile = getRoleProfile(selectedRole)
    const activeMode = getRobotMode(options.mode || options.from || roleProfile.defaultMode)
    const storedVillageId = state.selectedVillageId || this.data.activeVillageId
    const defaultVillageId = primaryVillage ? primaryVillage.id : ''
    const selectedVillageId = enabledVillageIds.includes(options.village)
      ? options.village
      : (enabledVillageIds.includes(storedVillageId) ? storedVillageId : defaultVillageId)
    this.applyVillagePlan(selectedVillageId, false)
    this.setData({
      selectedRole,
      selectedRoleName: roleLabels[selectedRole] || roleProfile.name,
      roleGuideTone: roleProfile.guideTone,
      quickQuestions: roleProfile.quickQuestions,
      ttsVoice: savedVoiceOption.voiceKey || savedVoiceOption.glmVoice || config.ttsVoice,
      ttsProvider: assistantSettings.ttsProvider || config.ttsProvider || 'siliconflow-tts',
      ttsProviderLabel: getTtsProviderLabel(assistantSettings.ttsProvider || config.ttsProvider || 'siliconflow-tts'),
      voiceOptionId: savedVoiceOption.id,
      voiceAutoSwitch: Boolean(assistantSettings.voiceAutoSwitch),
      activeVoiceOptionName: savedVoiceOption.name,
      activeVoiceOptionDesc: savedVoiceOption.desc,
      remoteApiKey: assistantSettings.remoteApiKey || '',
      expandedVoicePresetId: getGroupIdFromVoiceOption(savedVoiceOption.id),
      chatAutoSpeak: assistantSettings.globalMuted ? false : assistantSettings.chatAutoSpeak,
      globallyMuted: Boolean(assistantSettings.globalMuted),
      guideAutoBroadcast: assistantSettings.globalMuted ? false : assistantSettings.guideAutoBroadcast,
      homeWelcomeEnabled: assistantSettings.globalMuted ? false : assistantSettings.homeWelcomeEnabled,
      ttsSpeed: selectedRole && assistantSettings.ttsSpeed === assistantSettingDefaults.ttsSpeed
        ? roleProfile.ttsSpeed
        : assistantSettings.ttsSpeed,
      ttsVolume: assistantSettings.ttsVolume,
      activeModeId: activeMode.id,
      activeMode,
      robotImage: robotPoses[getModePoseKey(activeMode, false)] || robotPoses.welcome,
      demoLocationEnabled,
      userLocation: demoLocationEnabled ? DEMO_GUIDE_LOCATION : null,
      locationText: demoLocationEnabled ? '参考位置：灵山大照壁附近' : '定位未开启，聊天可正常使用'
    })
    this.updateMapState({ userLocation: demoLocationEnabled ? DEMO_GUIDE_LOCATION : null })
    if (savedMessages.length) this.setData({ messages: savedMessages, scrollTarget: savedMessages[savedMessages.length - 1].id })
    if (assistantSettings.ttsBlockedReason) {
      this.setData({
        ttsAvailable: false,
        silentMode: true,
        ttsBlockedReason: assistantSettings.ttsBlockedReason,
        voiceTip: '暂时听不了语音，可以先看文字。'
      })
    }
    this.updateSpeechStatus(this.getIdleSpeechStatus())
    this.syncAssistantBaseUrl()
    if (query) {
      this.sendMessage(query)
    } else if (options.voice === '1') {
      this.sendMessage(`我刚点击小景进入，请结合${this.data.selectedRoleName}、${this.data.activeVillageName}和当前参考位置，给我一句简短欢迎和导览提示。`, {
        showUserBubble: false
      })
    }
  },
  onShow() {
    this._pageHidden = false
    stopSceneVoice()
    digitalHuman.refreshSettings()
    const assistantSettings = getAssistantSettings(store.getState())
    this.setData({
      globallyMuted: Boolean(assistantSettings.globalMuted),
      chatAutoSpeak: assistantSettings.chatAutoSpeak !== false,
      guideAutoBroadcast: assistantSettings.guideAutoBroadcast !== false
    })
    const tabBar = this.getTabBar && this.getTabBar()
    if (tabBar && tabBar.updateSelected) tabBar.updateSelected('/pages/ai-assistant/index')
    if (this.data.guideMapEnabled) this.startGuideTracking()
    const state = store.getState()
    const handoff = state.assistantHandoff
    if (!handoff || !handoff.id || handoff.id === this.lastHandoffId) return
    this.lastHandoffId = handoff.id
    this._sourceEntry = String(handoff.context && handoff.context.entry || 'assistant')
    store.saveState({ ...state, assistantHandoff: null })
    if (handoff.context && handoff.context.spotId) {
      const spot = getSpotById(handoff.context.spotId)
      if (spot) this.setData({ currentStop: { ...spot, spotId: spot.id, spotName: spot.name } })
    }
    if (handoff.context && handoff.context.openSettings) this.openSettings()
    if (handoff.prompt) this.sendMessage(handoff.prompt)
  },
  onHide() {
    this._pageHidden = true
    this.cancelRecording()
    this.stopGuideTracking()
    this.stopSpeaking()
    globalVoice.stopAll()
  },
  onRobotError() { digitalHuman.imageFailed(this.data.robotImage) },
  onUnload() {
    this._pageHidden = true
    this._activeResponseId = ''
    this.cancelRecording()
    if (assistantStartupTimer) clearTimeout(assistantStartupTimer)
    assistantStartupTimer = null
    this._locationRequestToken = (this._locationRequestToken || 0) + 1
    if (this._locationRequestTimer) clearTimeout(this._locationRequestTimer)
    this._locationRequestTimer = null
    if (this.unregisterAssistantController) this.unregisterAssistantController()
    assistantPlaybackToken += 1
    if (this._speechRetryTimer) {
      clearTimeout(this._speechRetryTimer)
      this._speechRetryTimer = null
    }
    if (this.unsubscribeDigitalHuman) this.unsubscribeDigitalHuman()
    if (this.unsubscribeGlobalVoice) this.unsubscribeGlobalVoice()
    this.stopGuideTracking()
    globalVoice.stopAll()
    globalVoice.release('assistant-voice')
    clearSpeechQueue()
    speechQueueRunning = false
    currentSpeechPriority = -1
    clearCurrentAudioFile()
    if (innerAudio) {
      innerAudio.destroy()
      innerAudio = null
    }
    if (this.unregisterAssistantAudio) this.unregisterAssistantAudio()
  },
  saveAssistantSettings(partialSettings = {}) {
    const state = store.getState()
    const nextAssistantSettings = {
      ...getAssistantSettings(state),
      ...partialSettings
    }
    store.saveState({
      ...state,
      assistantSettings: nextAssistantSettings
    })
    return nextAssistantSettings
  },
  markTtsUnavailable(reason) {
    const nextReason = String(reason || '语音服务暂不可用').trim()
    this.saveAssistantSettings({ ttsBlockedReason: nextReason })
    this.setData({
      ttsAvailable: false,
      silentMode: true,
      ttsBlockedReason: nextReason,
      voiceTip: '暂时听不了语音，可以先看文字。'
    })
    this.updateSpeechStatus('idle', '可以先看文字。')
  },
  clearTtsUnavailable() {
    this.saveAssistantSettings({ ttsBlockedReason: '' })
    this.setData({
      ttsAvailable: true,
      silentMode: false,
      ttsBlockedReason: ''
    })
  },
  getIdleSpeechStatus() {
    if (this.data && this.data.guideMapEnabled) return 'guide'
    return 'idle'
  },
  updateSpeechStatus(status, customDesc = '') {
    const statusMap = {
      idle: {
        speechStatusTone: 'idle',
        speechStatusTitle: '待命中',
        speechStatusDesc: customDesc || (
          this.data && this.data.chatAutoSpeak
            ? '输入问题或点快捷提问，小景会接着讲。'
            : '输入问题或点快捷提问，也可以手动重播上一段讲解。'
        )
      },
      thinking: {
        speechStatusTone: 'thinking',
        speechStatusTitle: '思考中',
        speechStatusDesc: customDesc || '小景正在整理接下来怎么讲。'
      },
      listening: {
        speechStatusTone: 'listening',
        speechStatusTitle: '聆听中',
        speechStatusDesc: customDesc || '请直接说出你的问题。'
      },
      speaking: {
        speechStatusTone: 'speaking',
        speechStatusTitle: '播报中',
        speechStatusDesc: customDesc || '正在输出语音讲解与提示。'
      },
      guide: {
        speechStatusTone: 'guide',
        speechStatusTitle: '导览中',
        speechStatusDesc: customDesc || '将根据定位自动播报景点信息。'
      },
      success: {
        speechStatusTone: 'speaking',
        speechStatusTitle: '已完成',
        speechStatusDesc: customDesc || '小景已经为你处理好了。'
      },
      warning: {
        speechStatusTone: 'idle',
        speechStatusTitle: '需要留意',
        speechStatusDesc: customDesc || '这项信息建议以景区现场公告为准。'
      },
      error: {
        speechStatusTone: 'idle',
        speechStatusTitle: '暂时不可用',
        speechStatusDesc: customDesc || '可以稍后重试或改用文字提问。'
      }
    }
    const nextStatus = statusMap[status] || statusMap.idle
    const poseKey = getStatusPoseKey(status, this.data)
    digitalHuman.setStatus(status, { source: 'assistant-status' })
    this.setData({
      ...nextStatus,
      robotImage: robotPoses[poseKey] || this.data.robotImage || robotPoses.welcome
    })
  },
  onInput(event) {
    const value = event && event.detail && typeof event.detail.value === 'string'
      ? event.detail.value
      : ''
    this.setData({
      inputValue: value
    })
  },
  askQuick(event) {
    this.sendMessage(event.currentTarget.dataset.text)
  },
  toggleServicePanel() {
    this.setData({ showServicePanel: !this.data.showServicePanel })
  },
  openSettings() {
    this.setData({ showSettings: true })
  },
  closeSettings() {
    this.setData({ showSettings: false })
  },
  syncAssistantBaseUrl() {
    const baseUrl = config.getBaseUrl()
    this.setData({
      baseUrl,
      baseUrlInput: baseUrl,
      baseUrlHint: buildBaseUrlHint(baseUrl)
    })
    return baseUrl
  },
  onBaseUrlInput(event) {
    this.setData({
      baseUrlInput: event.detail.value
    })
  },
  onRemoteApiKeyInput(event) {
    this.setData({
      remoteApiKey: event.detail.value
    })
  },
  saveBaseUrl() {
    const nextBaseUrl = config.setBaseUrl(this.data.baseUrlInput)
    this.saveAssistantSettings({
      remoteApiKey: String(this.data.remoteApiKey || '').trim()
    })
    this.setData({
      baseUrl: nextBaseUrl,
      baseUrlInput: nextBaseUrl,
      baseUrlHint: buildBaseUrlHint(nextBaseUrl),
      serviceStatusText: '地址已保存，正在重新检测...'
    })
    wx.showToast({
      title: '地址已保存',
      icon: 'success'
    })
    if (!(config.isShareSafeBaseUrl && config.isShareSafeBaseUrl(nextBaseUrl))) {
      wx.showToast({
        title: '已切换到当前服务',
        icon: 'none'
      })
    }
    this.checkAssistantService(false)
  },
  checkAssistantService(showToast = true) {
    if (weChatCloud && typeof weChatCloud.callFunction === 'function') {
      this.setData({ checkingService: true, serviceStatusText: '正在连接小景服务...' })
      weChatCloud.callFunction({
        name: 'proxy',
        data: { action: 'health' },
        success: (response) => {
          const result = response && response.result ? response.result : {}
          const data = result.data || {}
          const ready = result.status === 200 && data.ok === true
          const statusText = ready
            ? `智能问答${data.chatConfigured ? '可用' : '准备中'} · 语音播报${data.ttsConfigured ? '可用' : '准备中'} · 语音识别${data.asrConfigured ? '可用' : '准备中'}`
            : '小景服务暂时不可用，请稍后再试'
          this.setData({ serviceStatusOk: ready, serviceStatusText: statusText, checkingService: false, ttsHealthText: statusText, ttsAvailable: Boolean(data.ttsConfigured), asrAvailable: Boolean(data.asrConfigured), asrProvider: data.asrConfigured ? '硅基流动 SenseVoice' : '' })
          if (data.ttsConfigured) this.clearTtsUnavailable()
          else this.markTtsUnavailable('语音播报正在准备中')
          if (showToast) wx.showToast({ title: ready ? '小景服务正常' : '小景服务暂不可用', icon: 'none' })
          this.updateSpeechStatus(this.getIdleSpeechStatus())
        },
        fail: (error) => {
          this.setData({ checkingService: false, serviceStatusOk: false, serviceStatusText: '小景服务暂时不可用，请稍后再试' })
          if (showToast) wx.showToast({ title: '小景服务暂不可用', icon: 'none' })
          this.updateSpeechStatus('idle', '小景暂时无法连接，请稍后再试')
        }
      })
      return
    }
    const baseUrl = this.syncAssistantBaseUrl()
    const candidates = config.getBaseUrlCandidates ? config.getBaseUrlCandidates(baseUrl) : [baseUrl]
    this.setData({
      checkingService: true,
      serviceStatusText: '正在检测服务连接...'
    })
    this.updateSpeechStatus('thinking', '正在检测小景服务连接')
    const tryCheck = (index = 0) => {
      const currentBaseUrl = candidates[index]
      if (!currentBaseUrl) {
        this.setData({
          serviceStatusOk: false,
          serviceStatusText: '小景暂时无法连接，请稍后再试；景区资料仍可正常查看。',
          checkingService: false,
          baseUrl
        })
        if (showToast) {
          wx.showToast({
            title: '服务未启动',
            icon: 'none'
          })
        }
        this.updateSpeechStatus('error', '小景服务暂时不可用，请稍后重试。')
        return
      }
      const healthPaths = config.getHealthPathCandidates ? config.getHealthPathCandidates(currentBaseUrl) : ['/health']
      const tryHealthPath = (healthIndex = 0) => {
        const healthPath = healthPaths[healthIndex]
        if (!healthPath) {
          tryCheck(index + 1)
          return
        }
        wx.request({
          url: `${currentBaseUrl}${healthPath}`,
          method: 'GET',
          timeout: 8000,
          success: (res) => {
            const ok = res.statusCode >= 200 && res.statusCode < 300 && isServicePayloadReady(res.data || {})
            if (!ok) {
              tryHealthPath(healthIndex + 1)
              return
            }
            const ttsHealth = buildTtsHealthSummary(res.data)
            const secureHint = buildBaseUrlHint(currentBaseUrl)
            const asrAvailable = res.data && typeof res.data.asrAvailable === 'boolean'
              ? res.data.asrAvailable
              : true
            const asrProviderText = res.data && res.data.asrProvider ? res.data.asrProvider : ''
            const ttsStatusLine = ttsHealth.ok
              ? '语音播报可用'
              : '语音播报正在准备中'
            const asrStatusLine = asrAvailable
              ? '语音提问可用'
              : '语音输入服务暂不可用，请使用文字提问'
            const serviceStatusText = ttsHealth.ok
              ? `小景已就绪 · ${ttsStatusLine} · ${asrStatusLine}`
              : `小景问答可用 · ${ttsStatusLine} · ${asrStatusLine}`
            this.setData({
              serviceStatusOk: true,
              serviceStatusText,
              checkingService: false,
              baseUrl: currentBaseUrl,
              baseUrlInput: currentBaseUrl,
              baseUrlHint: secureHint,
              ttsHealthProvider: ttsHealth.provider || res.data.ttsProvider || '',
              ttsHealthModel: ttsHealth.model || res.data.ttsModel || '',
              ttsHealthFallbacks: Array.isArray(ttsHealth.fallbackProviders)
                ? ttsHealth.fallbackProviders.join(' / ')
                : '',
              ttsHealthText: buildTtsHealthText(ttsHealth, res.data),
              asrAvailable,
              asrProvider: asrProviderText
            })
            if (!ttsHealth.ok) {
              this.markTtsUnavailable(ttsHealth.detail)
            } else {
              this.clearTtsUnavailable()
            }
            if (showToast) {
              wx.showToast({
                title: ttsHealth.ok ? '服务连接正常' : '语音服务待修复',
                icon: 'none'
              })
            }
            this.updateSpeechStatus(this.getIdleSpeechStatus())
          },
          fail: (error) => {
            if (healthIndex === healthPaths.length - 1 && index === candidates.length - 1) {
              this.setData({
                serviceStatusText: '暂时无法连接在线服务，请稍后重试；本地导览内容仍可使用。'
              })
            }
            tryHealthPath(healthIndex + 1)
          }
        })
      }
      tryHealthPath(0)
    }
    tryCheck(0)
  },
  restoreDefaultBaseUrl() {
    const baseUrl = config.resetBaseUrl ? config.resetBaseUrl() : config.setBaseUrl(defaultBaseUrl)
    this.setData({
      baseUrl,
      baseUrlInput: baseUrl,
      baseUrlHint: buildBaseUrlHint(baseUrl),
      serviceStatusText: '已恢复默认服务，正在重新检测...'
    })
    wx.showToast({
      title: '已恢复默认服务',
      icon: 'success'
    })
    this.checkAssistantService(false)
  },
  chooseVillage(event) {
    this.applyVillagePlan(event.currentTarget.dataset.id)
  },
  chooseStop(event) {
    const rawIndex = Number(event.currentTarget.dataset.index)
    const index = Number.isFinite(rawIndex) && rawIndex >= 0 ? rawIndex : 0
    const currentStop = this.data.routeStops[index] || this.data.routeStops[0]
    const activeMediaSpot = currentStop && currentStop.spotId ? getSpotById(currentStop.spotId) : null
    this.setData({
      activeStopIndex: index,
      currentStop,
      activeMediaSpot,
      robotImage: robotPoses.sideTalk
    })
    this.updateMapState()
  },
  nextStop() {
    const nextIndex = Math.min(this.data.activeStopIndex + 1, this.data.routeStops.length - 1)
    const currentStop = this.data.routeStops[nextIndex]
    this.setData({
      activeStopIndex: nextIndex,
      currentStop,
      robotImage: robotPoses.walk
    })
    this.updateMapState()
  },
  openCurrentSpot() {
    if (!this.data.currentStop || !this.data.currentStop.spotId) return
    wx.navigateTo({
      url: `/pages/scenic-detail/index?id=${this.data.currentStop.spotId}`
    })
  },
  askCurrentStop() {
    if (!this.data.currentStop) return
    this.sendMessage(`请用小景的口吻讲解${this.data.activeVillageName}的${this.data.currentStop.spotName}，并告诉我下一步怎么走。`)
  },
  askService(event) {
    const name = event.currentTarget.dataset.name
    this.sendMessage(`我在${this.data.activeVillageName}，请带我去${name}，告诉我怎么走和需要注意什么。`)
  },
  askServiceModule(event) {
    const ask = event.currentTarget.dataset.ask
    const spotId = event.currentTarget.dataset.spotId
    if (spotId) {
      const spot = getSpotById(spotId)
      if (spot) {
        this.setData({
          activeMediaSpot: spot
        })
      }
    }
    if (ask) {
      this.sendMessage(ask)
    }
  },
  applyVillagePlan(villageId, shouldSave = true) {
    const village = getVillageById(villageId) || primaryVillage
    if (!village) return
    const currentPlan = getVillageGuidePlan(village.id) || { route: [] }
    const routeStops = currentPlan.route.map((item, index) => {
      const spot = getSpotById(item.spotId)
      return {
        ...item,
        index,
        spotName: spot ? spot.name : item.title,
        coverImage: spot ? spot.coverImage : village.coverImage,
        audioScript: spot ? spot.audioScript : item.instruction
      }
    })
    this.setData({
      activeVillageId: village.id,
      activeVillageName: village.name,
      currentPlan,
      routeStops,
      activeStopIndex: 0,
      currentStop: routeStops[0],
      servicePoints: getVillageServices(village.id)
    })
    this.updateMapState({
      villageId: village.id,
      routeStops,
      currentStop: routeStops[0],
      userLocation: this.data.userLocation
    })
    if (shouldSave) {
      const state = store.getState()
      store.saveState({
        ...state,
        selectedVillageId: village.id,
        selectedVillageName: village.name
      })
    }
  },
  chooseVoice(event) {
    const optionId = event.currentTarget.dataset.optionId || getDefaultVoiceOption().id
    const voiceOption = getVoiceOptionById(optionId) || getDefaultVoiceOption()
    const ttsVoice = voiceOption.voiceKey || voiceOption.glmVoice || config.ttsVoice
    this.saveAssistantSettings({
      ttsVoice,
      voiceOptionId: voiceOption.id,
      voiceAutoSwitch: false
    })
    this.setData({
      ttsVoice,
      voiceOptionId: voiceOption.id,
      voiceAutoSwitch: false,
      activeVoiceOptionName: voiceOption.name,
      activeVoiceOptionDesc: voiceOption.desc,
      expandedVoicePresetId: getGroupIdFromVoiceOption(voiceOption.id)
    })
    this.previewVoiceChange(voiceOption)
  },
  toggleVoiceAutoSwitch(event) {
    const voiceAutoSwitch = !!event.detail.value
    this.saveAssistantSettings({ voiceAutoSwitch })
    this.setData({
      voiceAutoSwitch,
      voiceTip: voiceAutoSwitch ? '已开启智能配音，会按回答内容自动匹配音色。' : '已使用当前固定音色。'
    })
  },
  chooseSpeechRate(event) {
    const value = Number(event.currentTarget.dataset.value || 1)
    this.saveAssistantSettings({ ttsSpeed: value })
    this.setData({ ttsSpeed: value })
    this.previewRuntimeSetting('语速已调整')
  },
  chooseSpeechVolume(event) {
    const value = Number(event.currentTarget.dataset.value || 1)
    this.saveAssistantSettings({ ttsVolume: value })
    this.setData({ ttsVolume: value })
    this.previewRuntimeSetting('播报音量已调整')
  },
  chooseTtsProvider(event) {
    const provider = event.currentTarget.dataset.provider || 'auto'
    this.saveAssistantSettings({ ttsProvider: provider })
    this.setData({
      ttsProvider: provider,
      ttsProviderLabel: getTtsProviderLabel(provider),
      voiceTip: `语音引擎已切换为：${getTtsProviderLabel(provider)}`
    })
    this.clearTtsUnavailable()
    this.previewRuntimeSetting('语音引擎已切换')
  },
  openVoiceSelfCheck() {
    wx.navigateTo({
      url: `/packages/admin/service-check/index?provider=${encodeURIComponent(this.data.ttsProvider || 'auto')}`
    })
  },
  toggleVoicePreset(event) {
    const presetId = event.currentTarget.dataset.id || ''
    this.setData({
      expandedVoicePresetId: this.data.expandedVoicePresetId === presetId ? '' : presetId
    })
  },
  previewRuntimeSetting(prefixText) {
    const voiceOption = getVoiceOptionById(this.data.voiceOptionId) || getDefaultVoiceOption()
    this.previewVoiceChange(voiceOption, prefixText)
  },
  previewSampleVoice(event) {
    const sampleLabel = event.currentTarget.dataset.label || '音色样例'
    const voiceId = event.currentTarget.dataset.id || this.data.voiceOptionId
    const voiceOption = getVoiceOptionById(voiceId) || getDefaultVoiceOption()
    if (!voiceOption) return
    this.previewVoiceChange(voiceOption, `正在试听${sampleLabel}`)
  },
  refreshLocation() {
    if (this.data.demoLocationEnabled) {
      this.setData({
        userLocation: DEMO_GUIDE_LOCATION,
        locationText: '参考位置：灵山大照壁附近'
      })
      this.updateMapState({ userLocation: DEMO_GUIDE_LOCATION })
      if (this.data.guideMapEnabled) this.handleGuideLocation(DEMO_GUIDE_LOCATION)
      return
    }
    if (!LOCATION_FEATURE_ENABLED) {
      this.setData({
        userLocation: null,
        locationText: '定位导览暂时不可用，仍可手动选择路线和景点'
      })
      return
    }
    const requestToken = (this._locationRequestToken || 0) + 1
    this._locationRequestToken = requestToken
    if (this._locationRequestTimer) clearTimeout(this._locationRequestTimer)
    let settled = false
    const failLocation = (error) => {
      if (settled || requestToken !== this._locationRequestToken) return
      settled = true
      if (this._locationRequestTimer) clearTimeout(this._locationRequestTimer)
      this._locationRequestTimer = null
      this.setData({
        userLocation: null,
        locationText: '实时定位未连接，按景区资料继续使用'
      })
      this.stopGuideTracking()
      this.setData({
        guideStatusText: '已显示景区示意导览，定位和自动到点提醒暂不可用，仍可手动查看路线并与小景聊天。'
      })
      this.updateMapState({ userLocation: null })
      this.updateSpeechStatus(this.getIdleSpeechStatus())
    }
    this.setData({ locationText: '正在连接实时定位…' })
    this._locationRequestTimer = setTimeout(() => {
      failLocation({ errMsg: 'LOCATION_TIMEOUT' })
    }, 6000)
    requestGuideLocation({
      success: (res) => {
        if (settled || requestToken !== this._locationRequestToken) return
        settled = true
        if (this._locationRequestTimer) clearTimeout(this._locationRequestTimer)
        this._locationRequestTimer = null
        const userLocation = {
          latitude: res.latitude,
          longitude: res.longitude,
          accuracy: res.accuracy
        }
        this.setData({
          userLocation,
          locationText: res.isRecommended
            ? `当前导览位置：${res.spotName || '灵山入口'}`
            : `已获取模糊位置：${res.latitude.toFixed(5)}, ${res.longitude.toFixed(5)}`
        })
        const locatedVillage = findVillageByLocation(userLocation)
        if (locatedVillage && enabledVillageIds.includes(locatedVillage.id) && locatedVillage.id !== this.data.activeVillageId) {
          this.applyVillagePlan(locatedVillage.id)
          this.setData({
            lastLocatedVillageId: locatedVillage.id,
            guideStatusText: `已识别你进入${locatedVillage.name}范围，已切换到对应导览路线。`,
            robotImage: robotPoses.walk
          })
          wx.showToast({
            title: `已切换到${locatedVillage.name}`,
            icon: 'none'
          })
        } else if (locatedVillage && locatedVillage.id !== this.data.lastLocatedVillageId) {
          this.setData({
            lastLocatedVillageId: locatedVillage.id,
            guideStatusText: res.isRecommended
              ? `当前导览位置已进入${locatedVillage.name}，可以继续使用地图、到点提醒和自动讲解。`
              : `已识别当前位置在${locatedVillage.name}范围内，可以开启实时导览自动播报。`
          })
        }
        this.updateMapState({ userLocation })
        if (this.data.guideMapEnabled) {
          this.handleGuideLocation(userLocation)
        }
      },
      fail: failLocation
    })
  },
  toggleDemoLocation() {
    this.setDemoLocationEnabled(!this.data.demoLocationEnabled)
  },
  setDemoLocation(event) {
    this.setDemoLocationEnabled(Boolean(event && event.detail && event.detail.value))
  },
  setDemoLocationEnabled(enabled) {
    const state = store.getState()
    store.saveState({ ...state, assistantDemoLocationEnabled: enabled })
    this._locationRequestToken = (this._locationRequestToken || 0) + 1
    if (this._locationRequestTimer) clearTimeout(this._locationRequestTimer)
    this._locationRequestTimer = null
    if (!enabled) this.stopGuideTracking()
    const userLocation = enabled ? DEMO_GUIDE_LOCATION : null
    this.setData({
      demoLocationEnabled: enabled,
      userLocation,
      locationText: enabled ? '参考位置：灵山大照壁附近' : '定位未开启，聊天可正常使用',
      guideStatusText: enabled
        ? '已将灵山大照壁附近设为参考位置，路线和附近服务会以此为准。'
        : '定位已关闭，地图使用景区示意位置；文字聊天不受影响。'
    })
    if (this.data.activeVillageId) this.updateMapState({ userLocation })
    if (enabled && this.data.guideMapEnabled && this.data.activeVillageId) this.handleGuideLocation(userLocation)
  },
  askLocationHint() {
    const stopName = this.data.currentStop && (this.data.currentStop.spotName || this.data.currentStop.name)
    this.sendMessage(`我正在演示${this.data.activeVillageName}导览，当前选择点位是${stopName || '景区入口'}。请结合景区资料给我一段现场语音提示。`)
  },
  toggleGuideMap() {
    if (!LOCATION_FEATURE_ENABLED) {
      this.setData({
        guideMapEnabled: false,
        robotImage: robotPoses[getModePoseKey(this.data.activeMode, false)],
        guideStatusText: '定位导览暂时不可用，可先按路线顺序手动游览。'
      })
      this.updateSpeechStatus(this.getIdleSpeechStatus())
      wx.showToast({
        title: '定位功能已关闭',
        icon: 'none'
      })
      return
    }
    const guideMapEnabled = !this.data.guideMapEnabled
    this.setData({
      guideMapEnabled,
      robotImage: guideMapEnabled ? robotPoses.walk : robotPoses[getModePoseKey(this.data.activeMode, false)],
      guideStatusText: guideMapEnabled
        ? '景区导览地图已开启，定位可用时会显示当前位置；也可以直接按路线手动浏览。'
        : '地图导览已关闭，可继续进行文字咨询与自动播报。'
    })
    this.updateSpeechStatus(guideMapEnabled ? 'guide' : this.getIdleSpeechStatus())
    if (guideMapEnabled) {
      lastGuideBroadcastAt = 0
      this.updateMapState()
      this.startGuideTracking()
      const routeAnnouncementKey = `${this.data.activeVillageId}:${(this.data.currentPlan && this.data.currentPlan.id) || 'default'}`
      if (this.data.guideAutoBroadcast && !announcedRouteIds.has(routeAnnouncementKey)) {
        announcedRouteIds.add(routeAnnouncementKey)
        this.sendMessage(`我正在演示${this.data.activeVillageName}地图导览。请根据我的身份和当前路线，用一句话介绍如何开始游览。`, {
          autoSpeak: true,
          showUserBubble: false
        })
      }
    } else {
      this.stopGuideTracking()
    }
  },
  startGuideTracking() {
    if (locationTimer) return
    this.setData({ guideTracking: true })
    if (this.data.demoLocationEnabled) {
      if (this.data.userLocation) this.handleGuideLocation(this.data.userLocation)
      return
    }
    locationTimer = setInterval(() => {
      this.refreshLocation()
    }, 15000)
    this.refreshLocation()
  },
  stopGuideTracking() {
    if (locationTimer) {
      clearInterval(locationTimer)
      locationTimer = null
    }
    this._locationRequestToken = (this._locationRequestToken || 0) + 1
    if (this._locationRequestTimer) clearTimeout(this._locationRequestTimer)
    this._locationRequestTimer = null
    this.setData({ guideTracking: false })
  },
  updateMapState(overrides = {}) {
    const villageId = overrides.villageId || this.data.activeVillageId
    const routeStops = overrides.routeStops || this.data.routeStops || []
    const currentStop = overrides.currentStop || this.data.currentStop
    const userLocation = overrides.userLocation || this.data.userLocation
    const servicePoints = overrides.servicePoints || this.data.servicePoints || []
    const center = userLocation || villageMapCenters[villageId] || (primaryVillage && villageMapCenters[primaryVillage.id])
    const atlas = getNarrativeAtlas(villageId)
    const mapMarkers = buildGuideMapMarkers(villageId, atlas, routeStops, currentStop)
    const points = routeStops
      .map((stop) => getSpotCoordinates(villageId, stop.spotId))
      .filter(Boolean)
    const mapPolyline = points.length > 1 ? [{
      points,
      color: '#1686d9',
      width: 5,
      dottedLine: false,
      arrowLine: true
    }] : []
    const mapPolygons = buildMapPolygons(villageId)
    const villageTheme = villageSceneThemes[villageId] || (primaryVillage && villageSceneThemes[primaryVillage.id])
    const scene = buildGuideScenePoints(
      villageId,
      routeStops,
      currentStop,
      overrides.nearestStopName || this.data.nearestStopName,
      userLocation
    )
    const guideSceneStats = buildNarrativeStats(atlas, routeStops, servicePoints)
    this.setData({
      mapLatitude: center.latitude,
      mapLongitude: center.longitude,
      mapScale: userLocation ? 17 : 16,
      mapMarkers,
      mapPolyline,
      mapPolygons,
      guideSceneTheme: villageTheme,
      guideSceneNarrative: atlas,
      guideScenePoints: scene.points,
      guideSceneLinks: scene.links,
      guideSceneStats,
      guideSceneCurrentPoint: scene.currentPoint,
      guideSceneHint: currentStop
        ? `${currentStop.spotName || currentStop.title} 为当前讲解点，底图展示真实位置，叠加层补充人物、文化与服务信息。`
        : '当前已切换到真实地图底图，可结合叠加节点快速理解灵山路线与文化脉络。'
    })
  },
  handleGuideLocation(userLocation) {
    const routeStops = this.data.routeStops || []
    if (!routeStops.length) return
    const rankedStops = routeStops
      .map((stop, index) => ({
        stop,
        index,
        distance: getDistanceMeters(userLocation, getSpotCoordinates(this.data.activeVillageId, stop.spotId))
      }))
      .sort((a, b) => a.distance - b.distance)
    const nearest = rankedStops[0]
    if (!nearest) return
    const nearestStop = nearest.stop
    const distanceText = formatDistance(nearest.distance)
    const shouldSwitchStop = nearest.index !== this.data.activeStopIndex && nearest.distance < 260
    this.setData({
      nearestStopName: nearestStop.spotName || nearestStop.title,
      nearestStopDistance: distanceText,
      guideStatusText: `距离最近点位 ${nearestStop.spotName || nearestStop.title} 约 ${distanceText}，正在为你规划下一步导览。`,
      guideBroadcastStatus: this.data.guideAutoBroadcast
        ? `进入 ${GUIDE_BROADCAST_TRIGGER_METERS} 米范围将自动播报`
        : '导览自动播报已关闭'
    })
    if (shouldSwitchStop) {
      this.setData({
        activeStopIndex: nearest.index,
        currentStop: nearestStop,
        robotImage: robotPoses.walk
      })
      this.updateMapState({
        nearestStopName: nearestStop.spotName || nearestStop.title,
        userLocation
      })
    } else {
      this.updateMapState({
        nearestStopName: nearestStop.spotName || nearestStop.title,
        userLocation
      })
    }
    const now = Date.now()
    if (
      this.data.guideAutoBroadcast
      && nearest.distance < GUIDE_BROADCAST_TRIGGER_METERS
      && this.data.lastBroadcastStopId !== nearestStop.spotId
      && now - lastGuideBroadcastAt > GUIDE_BROADCAST_COOLDOWN_MS
    ) {
      lastGuideBroadcastAt = now
      const activeMediaSpot = getSpotById(nearestStop.spotId)
      this.setData({
        lastBroadcastStopId: nearestStop.spotId,
        activeMediaSpot,
        guideBroadcastStatus: `已触发 ${nearestStop.spotName || nearestStop.title} 自动播报`
      })
      const text = `我已接近${this.data.activeVillageName}的${nearestStop.spotName || nearestStop.title}。请用10秒内的语音导览口吻播报这里的文化历史、参观重点和下一步提示。`
      this.sendMessage(text, {
        autoSpeak: true,
        showUserBubble: false,
        speechPriority: globalVoice.PRIORITIES.GUIDE_ARRIVAL,
        interruptSpeech: false
      })
    }
  },
  tapRobot() {
    this.replayLastReply()
  },
  toggleAutoSpeak() {
    const event = arguments[0]
    const chatAutoSpeak = event && event.detail && typeof event.detail.value === 'boolean'
      ? event.detail.value
      : !this.data.chatAutoSpeak
    this.saveAssistantSettings({ chatAutoSpeak })
    if (!chatAutoSpeak) this.stopSpeaking()
    this.setData({
      chatAutoSpeak,
      voiceTip: chatAutoSpeak
        ? '自动播报已开启，回复会直接朗读。'
        : '自动播报已关闭，你仍可点击重播回复。'
    })
    this.updateSpeechStatus(this.getIdleSpeechStatus())
  },
  toggleGlobalVoice() {
    const muted = globalVoice.toggle()
    this.setData({
      globallyMuted: muted,
      voiceTip: muted ? '小景语音已关闭' : '小景语音已开启'
    })
    this.updateSpeechStatus(this.getIdleSpeechStatus(), muted ? '全局语音已关闭，可继续阅读文字。' : '')
    wx.showToast({ title: muted ? '小景语音已关闭' : '小景语音已开启', icon: 'none' })
  },
  toggleGlobalVoiceSwitch(event) {
    const muted = !Boolean(event && event.detail && event.detail.value)
    globalVoice.setMuted(muted)
    this.setData({ globallyMuted: muted })
    this.updateSpeechStatus(this.getIdleSpeechStatus(), muted ? '全局语音已关闭，可继续阅读文字。' : '')
  },
  toggleGuideAutoBroadcast(event) {
    const guideAutoBroadcast = Boolean(event && event.detail && event.detail.value)
    this.saveAssistantSettings({ guideAutoBroadcast })
    this.setData({
      guideAutoBroadcast,
      guideBroadcastStatus: guideAutoBroadcast ? '到达点位时自动播报' : '导览自动播报已关闭'
    })
  },
  toggleRecording() {
    if (this.data.transcribing || this.recordingStopPending) return
    if (this.data.recording) {
      this.stopRecording()
      return
    }
    if (this.data.loading) return
    if (typeof wx.getRecorderManager !== 'function' || typeof wx.getFileSystemManager !== 'function') {
      this.setData({ voiceTip: '当前设备暂无法录音，可继续输入文字。' })
      return
    }
    try {
      if (!this.recorder) {
        this.recorder = wx.getRecorderManager()
        this.recorder.onStop((result) => this.acceptRecording(result))
        this.recorder.onError(() => {
          this.recordingStopPending = false
          if (!this.data.recording) return
          this.setData({ recording: false, voiceTip: '录音失败，请检查麦克风权限。' })
          this.updateSpeechStatus(this.getIdleSpeechStatus())
        })
      }
      this.stopSpeaking()
      this.setData({ recording: true, voiceTip: '请说，讲完点「结束」。' })
      this.updateSpeechStatus('listening')
      this.recorder.start({ duration: 15000, format: 'mp3', sampleRate: 16000, numberOfChannels: 1 })
    } catch (_) {
      this.setData({ recording: false, voiceTip: '无法开启录音，请检查麦克风权限。' })
      this.updateSpeechStatus(this.getIdleSpeechStatus())
    }
  },
  stopRecording() {
    if (this.recordingStopPending) return
    this.recordingStopPending = true
    try {
      this.recorder.stop()
    } catch (_) {
      this.recordingStopPending = false
      this.setData({ recording: false, voiceTip: '无法结束录音，可继续输入文字。' })
      this.updateSpeechStatus(this.getIdleSpeechStatus())
    }
  },
  cancelRecording() {
    this.recordingGeneration = (this.recordingGeneration || 0) + 1
    if (this.data.recording) {
      this.setData({ recording: false })
      this.stopRecording()
    }
    if (this.data.transcribing) this.setData({ transcribing: false, voiceTip: '' })
  },
  async acceptRecording({ tempFilePath } = {}) {
    this.recordingStopPending = false
    if (!this.data.recording) {
      removeAudioFile(tempFilePath)
      return
    }
    const generation = this.recordingGeneration || 0
    this.setData({ recording: false, transcribing: true, voiceTip: '正在把你说的话转成文字…' })
    try {
      const audioBase64 = await new Promise((resolve, reject) => wx.getFileSystemManager().readFile({
        filePath: tempFilePath, encoding: 'base64', success: ({ data }) => resolve(data), fail: reject
      }))
      const response = await transcribeSpeech({ audioBase64, fileName: 'visitor.mp3' })
      if ((this.recordingGeneration || 0) !== generation) return
      this._lastAsrTiming = response.timing
      this.setData(response.text
        ? { inputValue: [this.data.inputValue.trim(), response.text.trim()].filter(Boolean).join(' '), voiceTip: '可以编辑这段话，再点发送。' }
        : { voiceTip: '未识别到文字，请重试或直接输入。' })
    } catch (_) {
      if ((this.recordingGeneration || 0) === generation) this.setData({ voiceTip: '录音识别暂不可用，可继续输入文字。' })
    } finally {
      removeAudioFile(tempFilePath)
      if ((this.recordingGeneration || 0) === generation) {
        this.setData({ transcribing: false })
        this.updateSpeechStatus(this.getIdleSpeechStatus())
      }
    }
  },
  playBundledGuide() {
    if (!innerAudio || globalVoice.isMuted()) {
      this.setData({ voiceTip: '当前无法播放，请检查语音设置。' })
      return
    }
    if (!globalVoice.claim('assistant-voice', globalVoice.PRIORITIES.USER_ACTION)) return
    innerAudio.stop()
    innerAudio.src = '/assets/audio/lingshan/route-intro.mp3'
    innerAudio.play()
    this.setData({ voiceTip: '已请求播放随包路线讲解' })
  },
  replayLastReply() {
    const message = this.data.messages.slice().reverse().find((item) => item.role !== 'user' && !item.pending && !item.failed)
    if (!message) {
      wx.showToast({
        title: '暂无可重播内容',
        icon: 'none'
      })
      return
    }
    this.replayMessage({ currentTarget: { dataset: { messageId: message.id } } })
  },
  replayMessage(event) {
    const messageId = event && event.currentTarget && event.currentTarget.dataset && event.currentTarget.dataset.messageId
    const message = this.data.messages.find((item) => item.id === messageId && item.role !== 'user')
    if (!message || !message.content || message.pending || message.failed || this.data.recording || this.data.transcribing) return
    const playbackId = message.responseId || message.id
    if (playbackId === this.data.activePlayingResponseId) return this.stopSpeaking()
    if (this.data.loading) return
    this.speak(message.content, {
      force: true,
      allowSilentRetry: true,
      interrupt: true,
      priority: globalVoice.PRIORITIES.USER_ACTION,
      responseId: playbackId
    })
  },
  stopSpeaking() {
    assistantPlaybackToken += 1
    clearSpeechQueue()
    currentSpeechPriority = -1
    previewingVoice = false
    previewVoiceEndTip = ''
    activeSpeechResponseId = ''
    if (this._speechRetryTimer) clearTimeout(this._speechRetryTimer)
    this._speechRetryTimer = null
    if (innerAudio && (innerAudio.paused === false || currentAudioFile)) {
      const previousAudio = innerAudio
      innerAudio = null
      previousAudio.destroy()
      clearCurrentAudioFile()
      this.initializeAudio()
    }
    speechQueueRunning = false
    globalVoice.release('assistant-voice')
    this.setData({
      activePlayingResponseId: '',
      voiceTip: this.data.activePlayingResponseId ? '已停止播放。' : ''
    })
    this.updateSpeechStatus(this.getIdleSpeechStatus())
  },
  askNearbyService() {
    this.sendMessage('附近哪里能停车、上洗手间或歇脚？')
  },
  chooseRobotMode(event) {
    const activeMode = getRobotMode(event.currentTarget.dataset.id)
    this.setData({
      activeModeId: activeMode.id,
      activeMode,
      robotImage: robotPoses[getModePoseKey(activeMode, this.data.guideMapEnabled)] || robotPoses.talk
    })
  },
  useActiveMode() {
    if (!this.data.activeMode || !this.data.activeMode.prompt) return
    this.sendMessage(this.data.activeMode.prompt)
  },
  sendText(event) {
    const eventValue = event && event.detail && typeof event.detail.value === 'string'
      ? event.detail.value
      : this.data.inputValue
    const text = String(eventValue || '').trim()
    if (!text || this.data.loading || this.data.recording || this.data.transcribing) return
    this.setData({ inputValue: '' })
    this.sendMessage(text)
  },
  async sendMessage(text, options = {}) {
    if (!String(text || '').trim() || this.data.loading || this.data.recording || this.data.transcribing) return
    const interactionStartedAt = Date.now()
    const showUserBubble = options.showUserBubble !== false
    const responseId = `response-${Date.now()}-${++responseSequence}`
    this._activeResponseId = responseId
    // A new question invalidates pending synthesis and playback from the old answer.
    if (showUserBubble) this.stopSpeaking()
    if (showUserBubble) journeyOrchestrator.record('question_asked', { feature: 'assistant', question: String(text || '').slice(0, 120) })
    const speechPriority = globalVoice.getPriority(
      options.speechPriority,
      showUserBubble ? globalVoice.PRIORITIES.CHAT_REPLY : globalVoice.PRIORITIES.GUIDE_ARRIVAL
    )
    const userMsg = showUserBubble ? createMessage('user', text) : null
    const assistantMsg = createMessage('assistant', pendingReply, { responseId, pending: true })
    const messages = trimVisibleMessages(showUserBubble
      ? this.data.messages.concat(userMsg, assistantMsg)
      : this.data.messages.concat(assistantMsg))
    this.setData({
      messages,
      loading: true,
      robotImage: robotPoses.think,
      scrollTarget: assistantMsg.id,
      voiceTip: ''
    })
    this.updateSpeechStatus('thinking')

    const updateAssistantMessage = (content, extra = {}) => {
      const nextMessages = this.data.messages.map((item) => (
        item.id === assistantMsg.id
          ? {
            ...item,
            content,
            ...extra
          }
          : item
      ))
      this.setData({
        messages: nextMessages,
        scrollTarget: assistantMsg.id
      })
    }

    const activeSpotEntity = this.data.currentStop && this.data.currentStop.spotId
      ? getSpotById(this.data.currentStop.spotId)
      : null
    const requestContext = {
      source: 'miniapp-ai-assistant',
      entry: this._sourceEntry || 'assistant',
      mode: this.data.activeModeId,
      role: this.data.selectedRole,
      roleName: this.data.selectedRoleName,
      roleGuideTone: this.data.roleGuideTone,
      village: this.data.activeVillageName,
      villageId: this.data.activeVillageId || (primaryVillage && primaryVillage.id),
      currentStop: {
        ...(this.data.currentStop || {}),
        structured: buildSpotContext(activeSpotEntity, this.data.nearestStopDistance)
      },
      villageSpots: getVillageSpots(this.data.activeVillageId || (primaryVillage && primaryVillage.id))
        .filter((item) => item.villageId === this.data.activeVillageId)
        .map((item) => buildSpotContext(item)),
      services: this.data.servicePoints,
      location: this.data.userLocation,
      locationText: this.data.locationText,
      guideMapEnabled: this.data.guideMapEnabled,
      guideTracking: this.data.guideTracking,
      nearestStopName: this.data.nearestStopName,
      nearestStopDistance: this.data.nearestStopDistance,
      voiceChatEnabled: false,
      chatMemory: store.getChatMemory().slice(-8),
      weather: buildWeatherContext(getLastWeather() || {})
    }

    try {
      const result = await chatWithAssistant({ message: text, context: requestContext, model: this.data.model })

      if (responseId !== this._activeResponseId) return
      const cleanReply = cleanVisitorReply(result && result.reply)
      const finalReply = cleanReply || unavailableReply
      const hasExplicitAction = Boolean(result && result.action && result.action.type)
      const rawAction = hasExplicitAction
        ? result.action
        : inferFrontAction(text, finalReply, requestContext)
      const action = hasExplicitAction
        ? rawAction
        : (rawAction && rawAction.type ? rawAction : { type: 'none', label: '仅回答，不跳转' })
      const actionText = cleanReply && action && action.type !== 'none' ? (cleanVisitorReply(action.label) || '查看详情') : ''
      const actionPoseKey = getActionPoseKey(action)
      const replyMeta = {
        responseId,
        actionText,
        actionType: action && action.type ? action.type : '',
        actionSpotId: action && action.spotId ? action.spotId : '',
        actionUrl: action && action.url ? action.url : '',
        sources: result && result.sources ? result.sources : [],
        answerMode: result && result.answerMode || '',
        pending: false,
        failed: !cleanReply,
        recommendationCards: (result && result.recommendationCards || []).map((place) => ({
          ...place,
          reason: visitorRecommendationReason(place.reason)
        }))
      }
      // The final reply is the single source for both the bubble and TTS.
      updateAssistantMessage(finalReply, replyMeta)
      this.setData({
        loading: false,
        robotImage: actionPoseKey
          ? (robotPoses[actionPoseKey] || robotPoses.talk)
          : (robotPoses[getModePoseKey(this.data.activeMode, this.data.guideMapEnabled)] || robotPoses.talk),
        scrollTarget: assistantMsg.id,
        lastAssistantReply: finalReply
      })
      store.saveChatMemory(this.data.messages.map(item => item.id === assistantMsg.id ? { ...item, content: finalReply } : item))
      if (weChatCloud && showUserBubble) {
        const sources = result && Array.isArray(result.sources) ? result.sources : []
        weChatCloud.callFunction({ name: 'discover', data: {
          action: 'trackInteraction', villageId: this.data.activeVillageId, question: text,
          category: this.data.activeModeId, entry: requestContext.entry,
          sourceCount: sources.length, latencyMs: Date.now() - interactionStartedAt,
          timing: result && result.timing, asrTiming: this._lastAsrTiming
        } }).catch(() => {})
        weChatCloud.callFunction({ name: 'discover', data: { action: 'trackVoiceTiming', villageId: this.data.activeVillageId, timing: { ...(result && result.timing ? result.timing : {}), ...(this._lastAsrTiming || {}), ...(this._lastVoiceTiming || {}), totalMs: Date.now() - interactionStartedAt } } }).catch(() => {})
      }
      if (!cleanReply || !this.shouldSpeakReply(options)) {
        this.updateSpeechStatus(this.getIdleSpeechStatus())
      } else {
        this.speak(finalReply, {
          force: Boolean(options.autoSpeak),
          interrupt: false,
          priority: speechPriority,
          responseId
        })
      }
    } catch (error) {
      if (responseId !== this._activeResponseId) return
      updateAssistantMessage(unavailableReply, { pending: false, failed: true })
      this.setData({
        loading: false,
        robotImage: robotPoses.bow,
        scrollTarget: assistantMsg.id
      })
      store.saveChatMemory(this.data.messages)
      this.updateSpeechStatus('error', '等一下再试试。')
    }
  },
  scrollToHistory() {
    wx.pageScrollTo({ selector: '#chat-history', duration: 300 })
  },
  openMyBookings() {
    wx.navigateTo({ url: '/pages/bookings/index' })
  },
  openAction(event) {
    const { type, spotId, url } = event.currentTarget.dataset
    this.runAction({ type, spotId, url })
  },
  openRecommendationCard(event) {
    const messageId = event.currentTarget.dataset.messageId
    const placeId = event.currentTarget.dataset.placeId
    const message = this.data.messages.find((item) => item.id === messageId)
    const place = message && (message.recommendationCards || []).find((item) => item.id === placeId)
    if (!place) return wx.showToast({ title: '地点信息暂不可用', icon: 'none' })
    if (place.category === 'scenic' && getSpotById(place.id)) {
      return wx.navigateTo({ url: `/pages/scenic-detail/index?id=${encodeURIComponent(place.id)}` })
    }
    const state = store.getState()
    store.saveState({ ...state, placeDetailHandoff: { place, createdAt: Date.now() } })
    wx.navigateTo({ url: `/pages/place-detail/index?id=${encodeURIComponent(place.id)}&source=chat` })
  },
  openRecommendationList(event) {
    const filter = event.currentTarget.dataset.category === 'hotel' ? '酒店' : event.currentTarget.dataset.category === 'food' ? '美食' : '景点'
    const state = store.getState()
    store.saveState({ ...state, discoverHandoff: { filter, createdAt: Date.now() } })
    wx.switchTab({ url: '/pages/memory/index' })
  },
  shouldSpeakReply(options = {}) {
    if (!innerAudio || this._pageHidden || this.data.recording || this.data.transcribing || globalVoice.isMuted()) return false
    if (options.autoSpeak) return true
    return this.data.chatAutoSpeak
  },
  enqueueSpeech(text, options = {}) {
    const normalizedText = String(text || '').replace(/\s+/g, ' ').trim()
    if (!normalizedText) return
    speechQueue.push({
      text: normalizedText,
      voice: options.voice,
      allowSilentRetry: Boolean(options.allowSilentRetry),
      priority: globalVoice.getPriority(options.priority, globalVoice.PRIORITIES.CHAT_REPLY),
      responseId: options.responseId || this._activeResponseId || '',
      sequence: speechSequence++
    })
    speechQueue.sort((a, b) => b.priority - a.priority || a.sequence - b.sequence)
    this.processSpeechQueue()
  },
  prefetchSpeechQueue() {
    const nextItem = speechQueue[0]
    if (!nextItem || nextItem.preparedPromise || nextItem.preparedResult || nextItem.preparedError ||
      this._pageHidden || previewingVoice || globalVoice.isMuted()) return
    const requestToken = speechRequestToken
    nextItem.preparedPromise = (async () => {
      const result = await synthesizeSpeech({
        text: String(nextItem.text).slice(0, 1000),
        responseFormat: isStudioPreview() ? 'wav' : undefined,
        voice: nextItem.voice,
        provider: this.data.ttsProvider,
        speed: this.data.ttsSpeed,
        volume: this.data.ttsVolume
      })
      if (requestToken !== speechRequestToken || nextItem.cancelled) return
      if (!result || !globalVoice.isOwner('assistant-voice')) return
      const filePath = result.audioBase64
        ? await writeAudioFile(result.audioBase64, result.ext, 'jingyisuixing-tts-')
        : ''
      if (requestToken !== speechRequestToken || nextItem.cancelled) {
        if (filePath) removeAudioFile(filePath)
        return
      }
      nextItem.preparedResult = result
      nextItem.preparedFilePath = filePath
    })().catch((error) => {
      if (requestToken === speechRequestToken && !nextItem.cancelled) {
        nextItem.preparedError = error
      }
    }).finally(() => {
      nextItem.preparedPromise = null
    })
  },
  async processSpeechQueue() {
    if (!innerAudio || this._pageHidden || previewingVoice || speechQueueRunning) return
    if (!speechQueue.length) {
      currentSpeechPriority = -1
      globalVoice.release('assistant-voice')
      if (!this.data.loading) {
        this.updateSpeechStatus(this.getIdleSpeechStatus())
      }
      return
    }

    // 先 peek 后 claim：claim 失败时该句保留在队列里等待重试，不再丢失
    const nextItem = speechQueue[0]
    if (!nextItem) return
    if (!globalVoice.claim('assistant-voice', nextItem.priority)) {
      currentSpeechPriority = -1
      if (!this._speechRetryTimer) {
        this._speechRetryTimer = setTimeout(() => {
          this._speechRetryTimer = null
          this.processSpeechQueue()
        }, 800)
      }
      return
    }
    speechQueue.shift()
    speechQueueRunning = true
    currentSpeechPriority = nextItem.priority
    activeSpeechResponseId = nextItem.responseId || ''

    if (this.data.silentMode && !nextItem.allowSilentRetry) {
      speechQueueRunning = false
      currentSpeechPriority = -1
      this.setData({
        voiceTip: '暂时听不了语音，可以先看文字。'
      })
      this.updateSpeechStatus('idle', '可以先看文字。')
      clearSpeechQueue()
      globalVoice.release('assistant-voice')
      return
    }

    const requestToken = speechRequestToken
    try {
      let result
      let preparedFilePath = ''
      if (nextItem.preparedPromise || nextItem.preparedResult || nextItem.preparedError) {
        if (nextItem.preparedPromise) await nextItem.preparedPromise
        if (requestToken !== speechRequestToken) return
        if (nextItem.preparedError) throw nextItem.preparedError
        result = nextItem.preparedResult
        preparedFilePath = nextItem.preparedFilePath || ''
      } else {
        result = await synthesizeSpeech({
          text: String(nextItem.text).slice(0, 1000),
          responseFormat: isStudioPreview() ? 'wav' : undefined,
          voice: nextItem.voice,
          provider: this.data.ttsProvider,
          speed: this.data.ttsSpeed,
          volume: this.data.ttsVolume
        })
      }
      if (requestToken !== speechRequestToken || nextItem.cancelled) return
      if (!result || !globalVoice.isOwner('assistant-voice')) {
        speechQueueRunning = false
        currentSpeechPriority = -1
        this.processSpeechQueue()
        return
      }
      this.clearTtsUnavailable()
      if (result.localPlayback) {
        speechQueueRunning = false
        currentSpeechPriority = -1
        this.processSpeechQueue()
        return
      }
      // 优先使用在线音频，其次读取云端音频文件
      this._lastVoiceTiming = { ...(this._lastVoiceTiming || {}), ...(result.timing || {}) }
      if (result.audioBase64) {
        const filePath = preparedFilePath || await writeAudioFile(result.audioBase64, result.ext, 'jingyisuixing-tts-')
        nextItem.preparedFilePath = ''
        if (requestToken !== speechRequestToken || !globalVoice.isOwner('assistant-voice')) {
          removeAudioFile(filePath)
          if (requestToken !== speechRequestToken) return
          speechQueueRunning = false
          currentSpeechPriority = -1
          this.processSpeechQueue()
          return
        }
        clearCurrentAudioFile()
        currentAudioFile = filePath
        await playAudioSource(innerAudio, filePath)
      } else {
        const audioSource = result.audioUrl || result.fileID || ''
        if (audioSource) {
          clearCurrentAudioFile()
          await playAudioSource(innerAudio, audioSource, result.fileID)
        } else {
          speechQueueRunning = false
          currentSpeechPriority = -1
          this.processSpeechQueue()
          return
        }
      }
    } catch (error) {
      if (requestToken !== speechRequestToken) return
      speechQueueRunning = false
      currentSpeechPriority = -1
      speechRequestToken += 1
      clearSpeechQueue()
      globalVoice.release('assistant-voice')
      this.setData({ activePlayingResponseId: '' })
      if (error && error.error === 'global_muted') {
        this.updateSpeechStatus('idle', '全局语音已关闭')
        return
      }
      console.warn('Voice playback failed:', error)
      const detailText = extractTtsErrorMessage(error)
      if (shouldMuteTtsFromError(error, detailText)) {
        this.markTtsUnavailable(detailText)
      } else {
        this.setData({
          voiceTip: '这次语音没播出来，可以再点一次播放。'
        })
        this.updateSpeechStatus('error', '可以先看文字。')
      }
      wx.showToast({
        title: '语音播报失败',
        icon: 'none'
      })
    }
  },
  getContextVoice(text = '') {
    return resolveVoice(text, {
      ttsVoice: this.data.ttsVoice,
      voiceAutoSwitch: this.data.voiceAutoSwitch
    })
  },
  async speak(text, options = {}) {
    text = cleanVisitorReply(text)
    if (!text || this._pageHidden) return
    if (!innerAudio || globalVoice.isMuted()) {
      this.setData({ voiceTip: globalVoice.isMuted() ? '声音已关闭，可在声音设置里打开。' : '这台设备暂时播不了语音。' })
      return
    }
    if (previewingVoice && options.interrupt === false) return
    if (this.data.silentMode && !options.allowSilentRetry) {
      this.setData({
        voiceTip: '暂时听不了语音，可以先看文字。'
      })
      this.updateSpeechStatus('idle', '可以先看文字。')
      return
    }
    if (!options.force && !this.data.chatAutoSpeak) return
    if (options.interrupt !== false) this.stopSpeaking()
    const places = getVillageSpots(this.data.activeVillageId).map(spot => spot.name)
    const segments = splitAssistantSpeech(text, places)
    const voice = this.getContextVoice(text)
    segments.forEach((segment) => {
      this.enqueueSpeech(segment, {
        voice,
        allowSilentRetry: options.allowSilentRetry,
        priority: options.priority || globalVoice.PRIORITIES.USER_ACTION,
        responseId: options.responseId || this._activeResponseId || ''
      })
    })
  },
  async previewVoiceChange(voiceOption, prefixText = '') {
    if (!voiceOption || this.data.recording || this.data.transcribing) return
    if (!innerAudio) this.initializeAudio()
    if (!innerAudio) {
      this.setData({ voiceTip: '这台设备暂时播不了语音。' })
      return
    }
    if (!globalVoice.claim('assistant-voice', globalVoice.PRIORITIES.VOICE_PREVIEW)) return
    clearSpeechQueue()
    speechRequestToken += 1
    const requestToken = speechRequestToken
    innerAudio.stop()
    previewingVoice = true
    previewVoiceEndTip = '音色切换试听结束，可以继续文字提问。'
    try {
      const previewText = `${prefixText ? `${prefixText}。` : ''}我是小景。这是${voiceOption.name}的声音。咱们一起逛逛吧。`
      const result = await synthesizeSpeech({
        text: previewText,
        responseFormat: isStudioPreview() ? 'wav' : undefined,
        voice: voiceOption.voiceKey || voiceOption.glmVoice || this.data.ttsVoice,
        provider: this.data.ttsProvider,
        strictProvider: true,
        speed: this.data.ttsSpeed,
        volume: this.data.ttsVolume
      })
      if (requestToken !== speechRequestToken || this._pageHidden) return
      if (!result) {
        previewingVoice = false
        globalVoice.release('assistant-voice')
        return
      }
      if (!globalVoice.claim('assistant-voice', globalVoice.PRIORITIES.VOICE_PREVIEW)) {
        previewingVoice = false
        return
      }
      this.clearTtsUnavailable()
      if (result.audioBase64) {
        const filePath = await writeAudioFile(result.audioBase64, result.ext, 'jingyisuixing-tts-')
        if (requestToken !== speechRequestToken || !previewingVoice || !globalVoice.isOwner('assistant-voice')) {
          removeAudioFile(filePath)
          return
        }
        clearCurrentAudioFile()
        currentAudioFile = filePath
        await playAudioSource(innerAudio, filePath)
      } else {
        const previewAudioSource = result.audioUrl || result.fileID || ''
        if (previewAudioSource) {
          clearCurrentAudioFile()
          await playAudioSource(innerAudio, previewAudioSource, result.fileID)
        } else if (result.localPlayback) {
          previewingVoice = false
          this.updateSpeechStatus(this.getIdleSpeechStatus())
        } else {
        previewingVoice = false
        throw new Error('试听语音没有可播放的音频')
        }
      }
      this.setData({
        voiceTip: prefixText || `${voiceOption.name}切换成功`
      })
      wx.showToast({
        title: prefixText ? '设置已更新' : '音色已切换',
        icon: 'success'
      })
    } catch (error) {
      if (requestToken !== speechRequestToken || this._pageHidden) return
      previewingVoice = false
      previewVoiceEndTip = ''
      speechQueueRunning = false
      currentSpeechPriority = -1
    clearSpeechQueue()
      globalVoice.release('assistant-voice')
      console.warn('Voice preview failed:', error)
      const detailText = extractTtsErrorMessage(error) || '语音服务暂不可用'
      if (shouldMuteTtsFromError(error, detailText)) {
        this.markTtsUnavailable(detailText)
      }
      this.setData({
        voiceTip: '这次试听没播出来，可以等一下再试。'
      })
      wx.showToast({ title: '音色试听失败，请稍后重试', icon: 'none' })
    }
  },
  runAction(action) {
    const tabRoutes = {
      open_home: '/pages/index/index',
      open_memory: '/pages/memory/index'
    }
    const normalRoutes = {
      open_story: '/pages/story/index',
      open_task: '/pages/task-engine/index',
      open_npc: '/pages/ai-assistant/index?mode=guide',
      open_villages: '/pages/village-list/index',
      open_routes: '/pages/route-list/index',
      open_senior: '/pages/senior-guide/index'
    }
    if (action.type === 'open_spot' && action.spotId) {
      wx.navigateTo({
        url: `/pages/scenic-detail/index?id=${action.spotId}`,
        fail: () => this.showActionFallback()
      })
      return
    }
    if (tabRoutes[action.type]) {
      wx.switchTab({
        url: tabRoutes[action.type],
        fail: () => this.showActionFallback()
      })
      return
    }
    if (action.type === 'open_npc') {
      const activeMode = getRobotMode('guide')
      this.setData({
        activeModeId: activeMode.id,
        activeMode,
        robotImage: robotPoses[getModePoseKey(activeMode, this.data.guideMapEnabled)]
      })
      return
    }
    if (normalRoutes[action.type]) {
      wx.navigateTo({
        url: normalRoutes[action.type],
        fail: () => this.showActionFallback()
      })
      return
    }
    if (action.url) {
      const target = String(action.url).split('?')[0]
      if (['/pages/index/index', '/pages/memory/index', '/pages/ai-assistant/index', '/pages/profile/index'].includes(target)) {
        wx.switchTab({ url: target, fail: () => this.showActionFallback() })
        return
      }
      wx.navigateTo({
        url: action.url,
        fail: () => this.showActionFallback()
      })
      return
    }
    this.showActionFallback()
  },
  showActionFallback() {
    wx.showToast({
      title: '暂未找到对应入口',
      icon: 'none'
    })
  }
})

function getGroupIdFromVoiceOption(optionId) {
  const selectedOptionId = String(optionId || '').trim()
  const group = voicePresetGroups.find((item) => (item.variants || []).some((variant) => variant.id === selectedOptionId))
  return group ? group.id : voicePresetGroups[0].id
}

function getAssistantSettings(state) {
  return {
    ...assistantSettingDefaults,
    ...(state && state.assistantSettings ? state.assistantSettings : {})
  }
}

function extractTtsErrorMessage(error) {
  if (!error) return ''
  const raw = typeof error === 'string' ? error : `${error.message || ''} ${error.detail || ''}`
  if (/tts_insufficient_balance|insufficient|balance|quota|余额不足/i.test(raw)) {
    return '语音资源暂时不可用，请稍后重试'
  }
  if (/timeout|timed out|超时/i.test(raw)) return '语音生成等待超时，请稍后重试'
  if (/network|request:fail|cloud_function_failed|connection/i.test(raw)) return '网络连接不稳定，请稍后重试'
  if (/no_audio|empty_audio|未返回音频/i.test(raw)) return '本次没有生成可播放的语音，请重试'
  return '语音服务暂时不可用，请稍后重试'
}

function shouldMuteTtsFromError(error, detailText = '') {
  if (!error || error.error === 'network_error') return false
  const text = `${detailText} ${JSON.stringify(error.detail || '')}`.toLowerCase()
  return (
    text.includes('余额不足')
    || text.includes('资源包')
    || text.includes('quota')
    || text.includes('insufficient')
    || text.includes('credit')
  )
}
