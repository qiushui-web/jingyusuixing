const { cloud: weChatCloud } = require('./finclip-platform')
const { gatewayOrigin } = require('./finclip-config')
const { ask, answerFromBundle, normalizeSources } = require('./finclip-assistant')
const config = require('./assistant-config')
const { getSpotById: spotById } = require('./village-registry')
const KnowledgeGraph = require('./knowledge-graph')
const store = require('./runtime-store')
const { matchSmalltalk } = require('./smalltalk')
const { matchTrainingDialogue } = require('./training-library')
const globalVoice = require('./global-voice')
const { searchPlaces } = require('./place-service')
const { rankPlaces } = require('./recommendation-engine')
const { getDistanceMeters } = require('./geo')
const { buildServiceContext } = require('./service-context')
const { createVoiceCacheKey } = require('./voice-cache')

let _graphInstance = null
let _graphVillageId = ''
const ttsSessionCache = new Map()
const MAX_TTS_SESSION_CACHE = 24
const TTS_CACHE_REVISION = 'tts-provider-v5'

const LINGSHAN_CENTER = { latitude: 31.4172, longitude: 120.0925 }
const DESTINATION_NEARBY_RADIUS_METERS = 20000

function getKnowledgeGraph(villageId) {
  if (!_graphInstance || _graphVillageId !== villageId) {
    _graphInstance = new KnowledgeGraph()
    _graphInstance.loadFromVillage(villageId || 'wuxi-lingshan-scenic-area')
    _graphVillageId = villageId || 'wuxi-lingshan-scenic-area'
  }
  return _graphInstance
}

function getPlaceCategories(input = '') {
  const categories = []
  const positive = input.replace(/(?:不要|不用|别|不想|排除)(?:给我)?(?:推荐|考虑|看|去|找)?(?:附近的?)?(?:餐馆|饭店|餐厅|美食|小吃|餐饮|住宿|酒店|宾馆|民宿|景点|游览点)/g, '')
  if (/宾馆|酒店|住宿|民宿|客栈|住哪/.test(positive)) categories.push('hotel')
  if (/餐饮|餐馆|饭店|吃饭|吃什么|小吃|美食|餐厅|好吃/.test(positive)) categories.push('food')
  if (/好玩|去哪[儿里]?玩|游玩地点|哪[儿里]逛|逛哪[儿里]?|哪里值得去|(?:附近|周边|周围|推荐|哪些|什么).*?(?:景点|游览点|去处)|景点.*?推荐/.test(positive)) categories.push('scenic')
  return categories
}

function isPlaceRecommendationQuery(input = '') {
  return getPlaceCategories(input).length > 0
}

function resolvePlaceQueryLocation(context = {}) {
  const location = context.location || {}
  const latitude = Number(location.latitude)
  const longitude = Number(location.longitude)
  const hasLocation = Number.isFinite(latitude) && Number.isFinite(longitude)
  if (!hasLocation) {
    return { location: LINGSHAN_CENTER, inDestinationRange: null, distanceToDestination: null, reference: 'destination', locationKnown: false }
  }
  const current = { latitude, longitude }
  const distanceToDestination = getDistanceMeters(current, LINGSHAN_CENTER)
  const inDestinationRange = distanceToDestination <= DESTINATION_NEARBY_RADIUS_METERS
  const simulated = location.source === 'demo'
  return {
    location: inDestinationRange ? current : LINGSHAN_CENTER,
    inDestinationRange,
    distanceToDestination,
    reference: inDestinationRange ? 'current' : 'destination',
    locationKnown: true,
    simulated
  }
}

function callNearbyPlaces(input, context, category) {
  if (category === 'scenic') return Promise.resolve([])
  const queryState = resolvePlaceQueryLocation(context)
  const location = queryState.location
  const latitude = Number(location.latitude)
  const longitude = Number(location.longitude)
  if (!category || !Number.isFinite(latitude) || !Number.isFinite(longitude) || !weChatCloud) return Promise.resolve([])
  const keyword = category === 'hotel' ? '酒店|宾馆|民宿' : '餐饮|饭店|小吃'
  return new Promise((resolve) => weChatCloud.callFunction({
    name: 'integrations',
    data: { action: 'nearby', latitude, longitude, keyword, radius: 5000 },
    success(result) {
      const payload = (result && result.result) || {}
      const places = (payload.items || []).map((place) => ({
        ...place,
        category,
        placeType: category,
        title: place.name,
        summary: `${place.type || (category === 'hotel' ? '住宿' : '餐饮')}，数据来自高德开放平台。`,
        reviewCount: 0,
        distanceReference: queryState.reference,
        inDestinationRange: queryState.inDestinationRange,
        searchableText: [place.name, place.address, place.type].filter(Boolean).join(' ')
      }))
      resolve(rankPlaces(places, { query: input, location, role: context.role || context.selectedRole || 'visitor', maxDistance: 5000 }, 5))
    },
    fail() { resolve([]) }
  }))
}

async function enrichPlaceContext(message, context = {}) {
  if (!isPlaceRecommendationQuery(message)) return context
  const categories = getPlaceCategories(message)
  const queryState = resolvePlaceQueryLocation(context)
  const localPlaces = categories.flatMap((category) => searchPlaces({
    villageId: context.villageId || 'wuxi-lingshan-scenic-area', category, location: queryState.location, role: context.role || context.selectedRole || 'visitor', limit: 5
  }).map((place) => ({ ...place, distanceReference: queryState.reference, inDestinationRange: queryState.inDestinationRange })))
  const liveGroups = await Promise.all(categories.map((category) => callNearbyPlaces(message, context, category)))
  const livePlaces = liveGroups.flat()
  const merged = []
  const names = new Set()
  livePlaces.concat(localPlaces).forEach((place) => {
    const key = String(place.name || '').replace(/\s+/g, '')
    if (!key || names.has(key)) return
    names.add(key)
    merged.push(place)
  })
  return {
    ...context,
    nearbyPlaces: merged.slice(0, 15),
    nearbyPlaceCategories: categories,
    destinationRange: {
      inRange: queryState.inDestinationRange,
      radiusMeters: DESTINATION_NEARBY_RADIUS_METERS,
      distanceMeters: queryState.distanceToDestination,
      reference: queryState.reference,
      locationKnown: queryState.locationKnown,
      simulated: queryState.simulated
    }
  }
}

function formatPlaceDistance(place = {}) {
  if (place.distance) {
    const text = String(place.distance)
    if (text.startsWith('距')) return place.distanceReference === 'destination' ? text.replace(/^距你/, '距景区') : text
    if (/园区|区域|地图|导航/.test(text)) return text
    return `${place.distanceReference === 'destination' ? '距景区约' : '距你约'}${text}`
  }
  const distance = Number(place.distanceMeters)
  if (!Number.isFinite(distance)) return '距离以地图导航为准'
  const prefix = place.distanceReference === 'destination' ? '距景区约' : '距你约'
  return distance < 1000 ? `${prefix}${Math.round(distance)}米` : `${prefix}${(distance / 1000).toFixed(1)}公里`
}

function buildPlaceRecommendationReply(input = '', context = {}) {
  const cards = buildPlaceRecommendationCards(input, context)
  if (!cards.length) return ''
  const firstScenic = cards.find((card) => card.category === 'scenic')
  if (firstScenic) {
    const range = context.destinationRange || resolvePlaceQueryLocation(context)
    const origin = range.simulated ? '距离按演示位置估算。' : range.reference === 'destination' ? '距离按景区中心估算。' : ''
    return `${origin}可以先去${firstScenic.name}。${cards.some((card) => card.category !== 'scenic') ? '你问到的其他地点也列在下面。' : '点开景点卡可以查看详情。'}`
  }
  const categories = [...new Set(cards.map((card) => card.categoryLabel))]
  const range = context.destinationRange || {}
  const locationLead = range.simulated
    ? '距离从模拟位置灵山大照壁附近算起。'
    : range.reference === 'destination'
      ? '距离从灵山景区中心算起。'
      : ''
  return `附近有${cards.length}个${categories.join('、')}选择，你可以点开看看。${locationLead}营业时间和价格可以出发前问一下商家。`
}

function buildPlaceRecommendationCards(input = '', context = {}) {
  const categories = getPlaceCategories(input)
  const location = context.location
  if (!categories.length) return []
  const labels = { hotel: '住宿', food: '用餐', scenic: '景点' }
  const cards = []
  categories.forEach((category) => {
    const candidates = Array.isArray(context.nearbyPlaces) && context.nearbyPlaces.length
      ? context.nearbyPlaces.filter((place) => place.category === category || place.placeType === category)
      : searchPlaces({ villageId: context.villageId || 'wuxi-lingshan-scenic-area', category, location, role: context.role || context.selectedRole || 'visitor', limit: 5 })
    const ranked = candidates.slice(0, 3)
    ranked.forEach((place, index) => {
      const features = (place.features || place.bestFor || []).slice(0, 2).join('、')
      const reason = String(place.recommendationReason || features || place.summary || place.type || '适合结合当天行程比较').replace(/[。；]+$/, '')
      cards.push({
        id: place.id || place.externalId || `${category}-${index}`,
        externalId: place.externalId || '',
        category,
        categoryLabel: labels[category],
        rank: index + 1,
        name: place.name || place.title || '未命名地点',
        image: place.image || place.coverImage || '/assets/images/lingshan/overview.svg',
        hasRealImage: Boolean(place.image || place.coverImage),
        distance: formatPlaceDistance(place),
        rating: Number(place.rating || 0) > 0 ? Number(place.rating).toFixed(1) : '',
        reviewCount: Number(place.reviewCount || 0),
        cost: Number(place.cost || 0),
        reason,
        recommendationScore: Number(place.recommendationScore || 0),
        recommendationFormula: place.recommendationFormula || '',
        address: place.address || '',
        phone: place.phone || '',
        type: place.type || '',
        summary: place.summary || reason,
        features: place.features || [],
        bestFor: place.bestFor || [],
        latitude: Number(place.latitude) || null,
        longitude: Number(place.longitude) || null,
        sourceType: place.sourceType || 'curated',
        sourceLabel: place.sourceType === 'amap' ? '高德实时地点' : (place.sourceTitle || '景区公开资料'),
        dynamicNotice: place.dynamicNotice || '营业、价格、评分和房态请以当天地图平台或商家为准。'
      })
    })
  })
  return cards
}

function getCurrentSpot(context = {}) {
  if (context.currentStop) {
    return context.currentStop
  }
  if (context.spotId) {
    return spotById(context.spotId) || null
  }
  return null
}

function buildLocationPreamble(spot, context) {
  if (!spot) return ''
  const structured = spot.structured || {}
  const parts = []
  if (structured.category) {
    parts.push(`你现在在${spot.name}，这里属于${structured.category}。`)
  } else {
    parts.push(`你现在在${spot.name}。`)
  }
  if (structured.nearbySpots && structured.nearbySpots.length) {
    parts.push(`附近还有${structured.nearbySpots.slice(0, 2).join('和')}。`)
  }
  if (structured.nearbyServices && structured.nearbyServices.length) {
    parts.push(`周边服务有${structured.nearbyServices.slice(0, 2).join('和')}。`)
  }
  if (spot.nextAction) {
    parts.push(`下一步建议：${spot.nextAction}`)
  }
  return parts.join('')
}

function buildStructuredGuideReply(spot, rolePrefix = '') {
  if (!spot) return ''
  const structured = spot.structured || {}
  const lines = []
  
  if (rolePrefix) lines.push(rolePrefix)
  lines.push(`你现在走到的是"${spot.name || '当前点位'}"。`)
  
  if (structured.category) lines.push(`这里属于${structured.category}。`)
  if (structured.audioFocus) lines.push(structured.audioFocus)
  if (structured.routeRole) lines.push(`在这条线里，它是${structured.routeRole}。`)
  if (structured.askable && structured.askable.length) {
    lines.push(`你也可以直接问我${structured.askable.slice(0, 2).join('、')}。`)
  }
  
  if (spot.highlights && spot.highlights.length) {
    lines.push(`先看${spot.highlights.slice(0, 2).join('、')}。`)
  }
  
  if (spot.watchPoints && spot.watchPoints.length) {
    lines.push(`边走边看时，重点留意${spot.watchPoints.slice(0, 2).join('；')}。`)
  }
  
  if (spot.serviceGuide && spot.serviceGuide.length) {
    lines.push(`现场走法上，${spot.serviceGuide.slice(0, 2).join('；')}。`)
  }
  
  if (structured.nearbyServices && structured.nearbyServices.length) {
    lines.push(`附近服务有${structured.nearbyServices.slice(0, 2).join('、')}。`)
  }
  
  if (structured.nearbySpots && structured.nearbySpots.length) {
    lines.push(`接着可以去${structured.nearbySpots.slice(0, 2).join('、')}。`)
  }
  
  if (spot.bestVisitTime) {
    lines.push(`更推荐${spot.bestVisitTime}来。`)
  }
  
  if (spot.address) {
    lines.push(`${spot.address}`)
  }
  
  if (spot.nextAction) lines.push(`接下来${spot.nextAction}`)
  
  return lines.join('')
}

function buildServiceReplyFromContext(input = '', context = {}) {
  const spot = getCurrentSpot(context)
  const spotName = spot && spot.name ? spot.name : ''
  const prefix = spotName
    ? `你现在离${spotName}不远，我先按现场最顺的走法跟你说。`
    : ''

  if (/宾馆|酒店|住宿|民宿|客栈|住哪/.test(input)) {
    const recommendation = buildPlaceRecommendationReply(input, context)
    if (recommendation) return recommendation
    return [
      prefix,
      '住宿建议优先看灵山景区入口、拈花湾及马山镇周边，方便衔接第二天行程。',
      '订房前可以问一下距离和停车是否方便。'
    ].filter(Boolean).join('\n')
  }

  if (/厕所|卫生间|洗手间|洗手间位置/.test(input)) {
    const serviceGuide = spot && spot.serviceGuide ? spot.serviceGuide : []
    const toiletInfo = serviceGuide.find(g => /卫生间|厕所/.test(g)) || serviceGuide[1] || ''
    return [
      prefix,
      '卫生间建议先看游客服务中心周边，进老街前先确认好，会更从容。',
      /休息|歇脚/.test(input) ? '需要休息时可同时查看游客服务中心、室内展馆周边和路线节点的休息区。' : '',
      toiletInfo
    ].filter(Boolean).join('\n')
  }

  if (/停车|停车场|车位|下客/.test(input)) {
    const serviceGuide = spot && spot.serviceGuide ? spot.serviceGuide : []
    const parkingInfo = serviceGuide.find(g => /停车/.test(g)) || serviceGuide[0] || ''
    return [
      prefix,
      '停车建议优先查看灵山圣境入口停车与下客指引，再根据当天客流选择步行或观光车。',
      parkingInfo
    ].filter(Boolean).join('\n')
  }

  if (/游客服务|服务中心|集合|休息|补给/.test(input)) {
    return [
      prefix,
      '游客服务中心适合当起点、集合点和补给点，问路线、找人、临时休整都方便。',
      '如果你时间紧，我也可以直接从这里帮你压成一条短线。'
    ].filter(Boolean).join('\n')
  }

  if (/餐饮|饭店|吃饭|小吃|美食/.test(input)) {
    const recommendation = buildPlaceRecommendationReply(input, context)
    if (recommendation) return recommendation
    return [
      prefix,
      '想吃点清淡的，可以看看景区里的素食和素面，也可以去马山周边找找。出发前可以问一下商家几点营业。'
    ].filter(Boolean).join('\n')
  }

  if (/导航|怎么去|路线|地址/.test(input)) {
    if (spot && spot.address) {
      return `你现在附近是${spot.name}，地址在${spot.address}。需要我帮你打开地图导航吗？`
    }
    return `${prefix}你可以告诉我要去哪个点位，我帮你导航过去。`
  }

  if (/休息|歇脚|坐下/.test(input)) {
    return [
      prefix,
      '老街中段和游客服务中心附近都有休息点，可以先去歇一歇。',
      '如果走累了也可以告诉我，我帮你调整路线节奏。'
    ].filter(Boolean).join('\n')
  }

  return `${prefix}你可以直接问我停车、卫生间、住宿、游客服务中心或集合点，我会按你当前点位继续带。`
}

function matchStandardAnswer(message = '') {
  const input = String(message || '').trim()
  if (/资料来源|出处|数据来源|哪里来的/.test(input)) {
    return '开放和场次看当天公告。店铺几点开门？价格多少？可以直接问店家。'
  }
  if (/坐标|定位/.test(input) && /上线|准确|正式|直接用|复核/.test(input)) {
    return '先看手机地图。进园跟着路牌走。'
  }
  if (/演出|场次|吉祥颂|九龙灌浴/.test(input) && /固定|几点|时间/.test(input)) {
    return '场次可能会调整。先看景区当天公告。给路上留点时间。'
  }
  if ((/灵山大照壁/.test(input) && /下一站|接下来|然后/.test(input)) || (/下一站/.test(input) && /大照壁/.test(input))) {
    return '先过五明桥。再往五智门走。穿过菩提大道。沿中轴线去九龙灌浴。'
  }
  if (/拒绝|不给|关闭|没有/.test(input) && /定位|位置权限/.test(input)) {
    return '可以关定位。路线和讲解都能看。选一站就能听。要看距离或到点提醒，再打开定位就好。'
  }
  if (/断网|没网|网络失败|云函数失败|离线/.test(input)) {
    return '没网也能看路线。景点介绍也能看。天气和营业时间，要联网才能查。'
  }
  if (/门票|营业|价格|库存|房态|场次|天气/.test(input) && /确定|保证|准确|实时|确认/.test(input)) {
    return '当天情况可能会变。票价场次看当日公告。天气看当地预报。营业和余量问店家。'
  }
  if (/手机号|身份证|个人信息|隐私/.test(input)) {
    return '逛景区、问路线都不用提供身份证。行程偏好和足迹默认存在你的设备上。需要用到联系方式时，会先说明用途，再请你确认。'
  }
  if (/照片|外貌|画面/.test(input) && /宗教|民族|身份|敏感属性|判断/.test(input)) {
    return '不能仅凭照片或外貌推断人物的宗教、民族或其他敏感身份。小景只能描述画面中可以直接观察到的内容，无法确认时会明确说明不确定。'
  }
  return ''
}

function buildLocalChatReply(message = '', context = {}) {
  const input = String(message || '').trim()
  const villageName = context.village || context.villageName || '无锡灵山圣境'
  const roleName = context.roleName || '游客'
  const spot = getCurrentSpot(context)
  const roleTone = context.roleGuideTone || ''
  const currentSpot = spot
  
  const rolePrefix = roleName === '长辈模式'
    ? '我会慢一点、短一点讲，优先告诉你怎么走、哪里能休息。'
    : roleName === '研学学生'
      ? '我会边讲边给你观察任务，帮助你理解景区文化。'
      : roleName === '党建团队'
        ? '我会突出精神脉络、现场教学和参观感悟。'
        : roleName === '实践队'
          ? '我会提供文化调研、现场观察和路线参观建议。'
          : '我会用清楚好懂的方式，带你看路线、点位和服务。'

  const preamble = currentSpot ? buildLocationPreamble(currentSpot, context) : ''
  let reply = currentSpot
    ? `${preamble}${buildStructuredGuideReply(currentSpot, roleTone || rolePrefix)}`
    : `${roleTone || rolePrefix}现在从${villageName}开始，可以先听文化讲解、选择路线，或查看演出与服务信息。`

  const graph = getKnowledgeGraph(context.villageId || 'wuxi-lingshan-scenic-area')
  const smalltalk = matchSmalltalk(input)
  const standardAnswer = matchStandardAnswer(input)
  const trainingAnswer = isPlaceRecommendationQuery(input) ? null : matchTrainingDialogue(input, context)
  const isHotelAvailabilityQuestion = /酒店|住宿|房间/.test(input) && /库存|房态|有房|确认|预订/.test(input)
  const isFamilyRouteQuestion = !isPlaceRecommendationQuery(input) && /亲子|带孩子|儿童/.test(input) && /路线|怎么走|怎么玩|适合/.test(input)
  const isServiceIntent = /便民|厕所|卫生间|洗手间|停车|服务|集合|休息|歇脚|观光车/.test(input)
  const isRouteIntent = /下一站|接下来|然后|怎么走|路线|导览|参观顺序/.test(input)
  const graphAnswer = isPlaceRecommendationQuery(input) || isFamilyRouteQuestion || isRouteIntent ? null : graph.answerQuestion(input, currentSpot ? currentSpot.id : null)
  let relatedSpotCard = null

  if (standardAnswer) {
    reply = standardAnswer
  } else if (isHotelAvailabilityQuestion) {
    reply = '我可以帮你挑几家住起来方便的酒店。今天有没有房、多少钱，订之前最好问一下商家。'
  } else if (isFamilyRouteQuestion) {
    reply = '试试亲子轻松互动线。先看九龙灌浴。再去百子戏弥勒。接着逛灵山梵宫。最后去五印坛城。'
  } else if (isPlaceRecommendationQuery(input)) {
    reply = buildPlaceRecommendationReply(input, context) || buildServiceReplyFromContext(input, context)
  } else if (isServiceIntent) {
    reply = buildServiceReplyFromContext(input, context)
  } else if (graphAnswer) {
    reply = graphAnswer
  } else if (trainingAnswer) {
    reply = trainingAnswer.reply
  } else if (smalltalk) {
    reply = smalltalk.reply
  } else if (/演出|场次|吉祥颂|九龙灌浴/.test(input) && /固定|几点|时间|场次/.test(input)) {
    reply = '场次可能会调整。先看景区当天公告。给路上留点时间。'
  } else if (/坐标|定位/.test(input) && /上线|准确|正式|直接用|复核/.test(input)) {
    reply = '当前位置信息用于辅助路线规划，实际通行方向与服务点位置请以地图导航和景区现场指引为准。'
  } else if (/你是谁|你叫什么|自我介绍|你的身份/.test(input)) {
    const locationHint = currentSpot ? buildLocationPreamble(currentSpot, context) : ''
    reply = `我是智能导游助手小景。${locationHint}可以讲解景点、规划路线、提醒演出，并提供便民服务建议。`
    
  } else if (/刚到|第一次来|初次来|到入口|刚来/.test(input)) {
    reply = '第一次到访建议优先选择经典必游线，从九龙灌浴、祥符禅寺到灵山大佛和灵山梵宫，兼顾演艺、历史与建筑艺术。'
    
  } else if (/路线|怎么走|导览|参观|游玩/.test(input)) {
    if (currentSpot) {
      const next = currentSpot.nextAction || '继续按路线往前走，下一站会更精彩。'
      reply = `${currentSpot.name}这一站看完后，${next}`
    } else {
      reply = '无锡灵山圣境可按九龙灌浴、祥符禅寺、灵山大佛、灵山梵宫和五印坛城的顺序参观。演出场次以当日公告为准。'
    }
    
  } else if (/景点|地址|哪里|在哪/.test(input)) {
    if (currentSpot) {
      const highlights = currentSpot.highlights ? currentSpot.highlights.slice(0, 2).join('、') : ''
      const timeHint = currentSpot.bestVisitTime ? `更推荐${currentSpot.bestVisitTime}来。` : ''
      reply = `${currentSpot.name}这一站更适合先看${highlights}。${currentSpot.address || ''}${timeHint}`
    } else {
      reply = `${villageName}重点点位包括灵山大佛、九龙灌浴、祥符禅寺、灵山梵宫、五印坛城和百子戏弥勒。请告诉我具体点位名称。`
    }
    
  } else if (/便民|厕所|卫生间|洗手间|停车|服务|集合|宾馆|酒店|住宿|民宿|客栈|吃饭|餐饮|餐馆|餐厅|饭店|美食|导航|怎么去|休息|歇脚/.test(input)) {
    reply = buildServiceReplyFromContext(input, context)
    
  } else if (/拍照|照片|拍什么|取景/.test(input) && currentSpot) {
    const photoTips = currentSpot.photoAnalysis ? currentSpot.photoAnalysis.slice(0, 2).join('；') : ''
    reply = `${currentSpot.name}这一站拍照更适合这样取景：${photoTips}。`
    
  } else if (/看点|重点|值得看|特色/.test(input) && currentSpot) {
    const highlights = currentSpot.highlights ? currentSpot.highlights.slice(0, 3).join('、') : ''
    reply = `${currentSpot.name}这一站先看${highlights}。${currentSpot.storyValue || ''}`
    
  } else if (/历史|来历|故事|为什么重要/.test(input) && currentSpot) {
    reply = `${currentSpot.name}这站最值得听的，不只是它是什么建筑，更是它为什么会留在${villageName}这条主线上。${currentSpot.storyValue || currentSpot.lectureQuote || ''}`
    
  } else if (/任务|研学|观察/.test(input)) {
    reply = `好，我按${roleName}身份给你安排。建议先查看当前点位的官方讲解，再按任务清单观察建筑、演艺和服务设施。`
    
  } else if (/语音|播报|朗读|声音|播放/.test(input)) {
    reply = '你直接问，我这边就能接着讲；如果你想听现场播报，我也能按当前点位一站一站带下去。'
    
  } else if (/下一站|接下来|然后/.test(input)) {
    if (spot && spot.nextAction) {
      reply = spot.nextAction
    } else {
      reply = '接下来可以继续按路线往前走，我会带你看更多精彩点位。'
    }
    
  } else if (/坐标|位置/.test(input) && currentSpot) {
    reply = `${currentSpot.name}的坐标是${currentSpot.coordinateLabel || 'N31.4172, E120.0925'}。${currentSpot.address || ''}`
    
  } else if (/时间|几点|开放/.test(input) && currentSpot) {
    const time = currentSpot.bestVisitTime || '全天可看'
    const open = currentSpot.openTips || ''
    reply = `${currentSpot.name}更推荐${time}来。${open}`
    
  } else if (/附近|周边/.test(input) && currentSpot) {
    const nearby = currentSpot.structured && currentSpot.structured.nearbySpots ? currentSpot.structured.nearbySpots.slice(0, 2).join('、') : ''
    if (nearby) {
      reply = `${currentSpot.name}附近还有${nearby}，看完这里可以过去看看。`
    } else {
      reply = `${currentSpot.name}附近有其他点位和服务点，我可以带你过去。`
    }
  }

  if (currentSpot && !graphAnswer) {
    const related = graph.queryRelatedSpots(currentSpot.id)
    if (related && related.length > 0) {
      relatedSpotCard = related.slice(0, 3).map(r => ({
        spotId: r.spot.id,
        name: r.spot.name,
        relation: r.relation,
        distance: r.distance
      }))
    }
  }

  return {
    reply,
    action: inferActionFromMessage(input),
    scene: context.guideMapEnabled ? 'guide' : 'qa',
    autoRunAction: false,
    localFallback: true,
      answerMode: '随包知识',
    relatedSpots: relatedSpotCard,
    currentSpotCard: currentSpot ? {
      spotId: currentSpot.id,
      name: currentSpot.name,
      coverImage: currentSpot.coverImage || '',
      intro: currentSpot.intro || ''
    } : null,
    recommendationCards: isPlaceRecommendationQuery(input) ? buildPlaceRecommendationCards(input, context) : []
  }
}

function matchUtilityDialogue(message = '', context = {}) {
  const input = String(message || '').trim()
  const now = new Date()
  const weekNames = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六']
  if (/(今天几号|今天日期|今天是几号|今天星期几|日期是多少)/.test(input)) {
    return `今天是${now.getFullYear()}年${now.getMonth() + 1}月${now.getDate()}日，${weekNames[now.getDay()]}。`
  }
  if (/(现在几点|几点了|当前时间)/.test(input)) {
    return `现在是${String(now.getHours()).padStart(2, '0')}点${String(now.getMinutes()).padStart(2, '0')}分。`
  }
  if (/(推荐景点|有什么好玩|去哪玩|值得去哪里|第一次来去哪)/.test(input)) {
    const village = context.village || context.villageName || '无锡灵山圣境'
    return '先去看九龙灌浴。再去看灵山大佛。最后逛逛灵山梵宫。'
  }
  if (/(你能做什么|你会什么|怎么用|能帮我什么)/.test(input)) {
    return '我能讲故事，也能带路。还能帮你找地方歇脚。想先做什么？'
  }
  return ''
}

function matchProjectPeopleDialogue(message = '') {
  const input = String(message || '').trim()
  if (!/(张栋勋|谁开发|开发者|开发团队)/.test(input)) return ''
  return '张栋勋是北华航天工业学院2024级数据科学与大数据技术专业学生，也是“景域随行”的项目发起人和主要开发者，负责项目构思、产品规划、系统设计、功能开发、知识库建设与整体集成。'
}

function getImmediateDialogue(message, context) {
  // Drafts and revisions need the original wording and the previous turn.
  if (/文案|配文|朋友圈|明信片|起个名|写一句|写一段|改写|润色|改成|太文艺|口语点|再短点|短一点|再来一句|小红书|报平安|游记|打油诗|相册标题/.test(message)) return ''

  if (/哪个|哪一个|哪处|哪一站/.test(message) && /带孩子|小朋友|儿童|亲子/.test(message)) {
    const previous = (context.chatMemory || []).slice().reverse().find(item => item.role === 'assistant')
    const scenic = (previous && previous.recommendationCards || []).filter(card => card.category === 'scenic')
    if (scenic.length) {
      const choice = scenic.find(card => /亲子|儿童|互动|喷水|演出/.test([card.summary, card.bestFor, card.features].join(' '))) || scenic[0]
      return `刚才推荐的景点里，可以先带孩子去${choice.name}。${choice.summary || choice.reason || '可以先听这一站的讲解，再一起找现场对应的景物。'}`
    }
  }
  if (getPlaceCategories(message).includes('scenic') || /附近.*好吃/.test(message)) return ''
  const input = String(message || '')
  const standardAnswer = matchStandardAnswer(input)
  if (standardAnswer) return standardAnswer
  const projectPeopleReply = matchProjectPeopleDialogue(input)
  if (projectPeopleReply) return projectPeopleReply
  const weather = context && context.weather
  if (weather && typeof weather.weather === 'string' && weather.weather.trim() && /(天气|带伞|雨伞|太阳镜|墨镜|防晒|热不热|冷不冷)/.test(input)) {
    const degrees = weather.temperature
    const temperature = degrees != null && String(degrees).trim() && Number.isFinite(Number(degrees)) ? `气温${degrees}摄氏度。` : ''
    return `现在${weather.city || '景区'}是${weather.weather}。${temperature}${weather.advice || '出门记得带水。'}`
  }
  if (/多少|多高|几年|几级|哪年|高度|通高|顺序/.test(input) && answerFromBundle(input).sources.length) return ''
  const training = isPlaceRecommendationQuery(input) ? null : matchTrainingDialogue(message, context)
  if (training) return training.reply
  const utilityReply = matchUtilityDialogue(message, context)
  if (utilityReply) return utilityReply
  return ''
}

function inferActionFromMessage(message = '') {
  const input = String(message || '')
  if (/大照壁|入口|序章/.test(input)) return { type: 'open_spot', spotId: 'ls-001', label: '查看灵山大照壁' }
  if (/九龙|灌浴|演出/.test(input)) return { type: 'open_spot', spotId: 'ls-003', label: '查看九龙灌浴' }
  if (/祥符|禅寺|古刹/.test(input)) return { type: 'open_spot', spotId: 'ls-006', label: '查看祥符禅寺' }
  if (/灵山大佛|大佛|抱佛脚/.test(input)) return { type: 'open_spot', spotId: 'ls-007', label: '查看灵山大佛' }
  if (/梵宫|吉祥颂/.test(input)) return { type: 'open_spot', spotId: 'ls-009', label: '查看灵山梵宫' }
  if (/坛城|五印/.test(input)) return { type: 'open_spot', spotId: 'ls-010', label: '查看五印坛城' }
  if (/游客中心|游客服务|服务中心|停车|卫生间|厕所|休息|住宿|宾馆|酒店/.test(input)) {
    return { type: 'open_spot', spotId: 'ls-001', label: '查看灵山入口服务区域' }
  }
  if (/路线|导览|怎么走|下一站/.test(input)) return { type: 'open_routes', label: '打开路线选择' }
  if (/任务|研学|观察/.test(input)) return { type: 'open_task', label: '打开研学任务' }
  if (/记忆馆|数字记忆/.test(input)) return { type: 'open_memory', label: '打开数字记忆馆' }
  if (/长辈|老人|一键听/.test(input)) return { type: 'open_senior', label: '打开长辈模式' }
  return { type: 'none', label: '仅回答，不跳转' }
}

// ============================================
// 智能服务调用层
// ============================================

/**
 * 调用统一智能服务
 */
function buildFinClipFallback(message, context) {
  const sourced = answerFromBundle(message)
  if (sourced.sources.length) return { ...buildLocalChatReply(message, context), ...sourced, localFallback: true }
  if (/今天|最新|实时|场次|票价|库存|现在几点/.test(message)) return { ...sourced, localFallback: true }
  return { ...buildLocalChatReply(message, context), answerMode: '随包导览' }
}

function callProxy(action, payload) {
  if (action === 'chat' && gatewayOrigin) return ask({ message: payload.message })
  return new Promise((resolve, reject) => {
    if (!weChatCloud) return reject({ error: 'LOCAL_SERVICE_UNAVAILABLE' })
    weChatCloud.callFunction({
      name: 'proxy',
      data: { action, payload },
      success(res) {
        if (res.result && res.result.error) {
          reject(res.result)
          return
        }
        resolve(res.result)
      },
      fail(err) {
        reject({ error: 'cloud_function_failed', message: err.errMsg || String(err) })
      }
    })
  })
}

/**
 * 对话服务不可用时，自动使用本地知识内容继续回答
 */
async function chatWithAssistant({ message, context = {}, model = config.model }) {
  const noticeReply = await require('./notice-service').answerOpeningQuestion(message)
  if (noticeReply) return noticeReply
  context = { ...buildServiceContext(store.getState(), context), ...context }
  const immediateReply = getImmediateDialogue(message, context)
  if (immediateReply) {
    return Promise.resolve({
      reply: immediateReply,
      action: { type: 'none', label: '仅聊天，不跳转' },
      scene: 'smalltalk',
      autoRunAction: false,
      localFallback: true,
      answerMode: '随包知识',
      __baseUrl: 'daily-dialogue-library'
    })
  }
  return enrichPlaceContext(message, context).then((enrichedContext) => {
    const placeReply = buildPlaceRecommendationReply(message, enrichedContext)
    if (placeReply) {
      const recommendationCards = buildPlaceRecommendationCards(message, enrichedContext)
      return {
        reply: placeReply,
        action: { type: 'none', label: '仅回答，不跳转' },
        scene: 'place-recommendation',
        autoRunAction: false,
        localFallback: true,
      answerMode: '随包知识',
        recommendationCards,
        __baseUrl: enrichedContext.nearbyPlaces && enrichedContext.nearbyPlaces.some((place) => place.sourceType === 'amap')
          ? 'amap-ranked'
          : 'curated-ranked'
      }
    }
    return callProxy('chat', { message, context: enrichedContext, model }).then((result) => {
      // 在线问答不可用时使用本地知识
      if (result.no_api_key || result.fallback) {
        return {
          ...buildFinClipFallback(message, enrichedContext),
          __baseUrl: 'local-fallback'
        }
      }
      return {
        reply: result.reply || result.answer || '',
        action: result.action || inferActionFromMessage(message),
        scene: enrichedContext.guideMapEnabled ? 'guide' : 'qa',
        autoRunAction: false,
        relatedSpots: result.relatedSpots || null,
        currentSpotCard: result.currentSpotCard || null,
        sources: normalizeSources(result.sources),
        answerMode: result.answerMode || (Number(result.timing && result.timing.llmMs) > 0 ? '在线模型' : '服务端本地知识'),
        timing: result.timing || null,
        __baseUrl: 'qwen-api'
      }
    })
  })
    .catch(() => {
      // 连接失败时使用本地知识
      return {
        ...buildFinClipFallback(message, context),
        __baseUrl: 'local-fallback'
      }
    })
}

/**
 * 分段输出对话内容
 */
async function streamChatWithAssistant({ message, context = {}, model = config.model, onEvent }) {
  const noticeReply = await require('./notice-service').answerOpeningQuestion(message)
  if (noticeReply) {
    if (typeof onEvent === 'function') { onEvent({ type: 'delta', text: noticeReply.reply }); onEvent({ type: 'done' }) }
    return noticeReply
  }
  context = { ...buildServiceContext(store.getState(), context), ...context }
  const immediateReply = getImmediateDialogue(message, context)
  if (immediateReply) {
    if (typeof onEvent === 'function') {
      onEvent({ type: 'delta', text: immediateReply })
      onEvent({ type: 'done' })
    }
    return Promise.resolve({
      reply: immediateReply,
      action: { type: 'none', label: '仅聊天，不跳转' },
      scene: 'smalltalk',
      autoRunAction: false,
      localFallback: true,
      answerMode: '随包知识',
      __baseUrl: 'daily-dialogue-library'
    })
  }
  return enrichPlaceContext(message, context).then((enrichedContext) => {
    const placeReply = buildPlaceRecommendationReply(message, enrichedContext)
    if (placeReply) {
      const recommendationCards = buildPlaceRecommendationCards(message, enrichedContext)
      if (typeof onEvent === 'function') {
        const chunkSize = 4
        for (let index = 0; index < placeReply.length; index += chunkSize) {
          onEvent({ type: 'delta', text: placeReply.slice(index, index + chunkSize) })
        }
        onEvent({ type: 'done' })
      }
      return {
        reply: placeReply,
        action: { type: 'none', label: '仅回答，不跳转' },
        scene: 'place-recommendation',
        autoRunAction: false,
        localFallback: true,
      answerMode: '随包知识',
        recommendationCards,
        __baseUrl: enrichedContext.nearbyPlaces && enrichedContext.nearbyPlaces.some((place) => place.sourceType === 'amap')
          ? 'amap-ranked'
          : 'curated-ranked'
      }
    }
    return callProxy('chat', { message, context: enrichedContext, model }).then((result) => {
      // 在线问答不可用时使用本地知识
      if (result.no_api_key || result.fallback) {
        const localResult = buildFinClipFallback(message, enrichedContext)
        if (typeof onEvent === 'function' && localResult.reply) {
          const chunkSize = 4
          for (let i = 0; i < localResult.reply.length; i += chunkSize) {
            onEvent({ type: 'delta', text: localResult.reply.slice(i, i + chunkSize) })
          }
          onEvent({ type: 'done' })
        }
        return { ...localResult, timing: null, __baseUrl: 'local-fallback' }
      }
      const reply = result.reply || result.answer || ''
      // 按顺序输出回复文字
      if (typeof onEvent === 'function' && reply) {
        const chunkSize = 4
        for (let i = 0; i < reply.length; i += chunkSize) {
          onEvent({ type: 'delta', text: reply.slice(i, i + chunkSize) })
        }
        onEvent({ type: 'done' })
      }
      return {
        reply,
        action: result.action || inferActionFromMessage(message),
        scene: enrichedContext.guideMapEnabled ? 'guide' : 'qa',
        autoRunAction: false,
        sources: normalizeSources(result.sources),
        answerMode: result.answerMode || (Number(result.timing && result.timing.llmMs) > 0 ? '在线模型' : '服务端本地知识'),
        timing: result.timing || null,
        __baseUrl: 'qwen-api'
      }
    })
  })
    .catch(() => {
      // 连接失败时使用本地知识
      const localResult = buildFinClipFallback(message, context)
      if (typeof onEvent === 'function' && localResult.reply) {
        const chunkSize = 4
        for (let i = 0; i < localResult.reply.length; i += chunkSize) {
          onEvent({ type: 'delta', text: localResult.reply.slice(i, i + chunkSize) })
        }
        onEvent({ type: 'done' })
      }
      return { ...localResult, __baseUrl: 'local-fallback' }
    })
}

/** 将文字转换为可播放语音。 */
function synthesizeSpeech({
  text,
  voice = config.ttsVoice,
  model = config.ttsModel,
  responseFormat = config.ttsResponseFormat,
  provider = '',
  strictProvider = false,
  speed = 1,
  volume = 1,
  cacheKey = '',
  context = {}
}) {
  if (globalVoice.isMuted()) return Promise.reject({ error: 'global_muted', reply: '全局语音已关闭' })
  const content = String(text || '').slice(0, 5000)
  if (!content.trim()) return Promise.reject({ error: 'empty_text', reply: '没有可播报的内容' })
  const resolvedVoice = String(voice || config.ttsVoice || '')
  const resolvedCacheKey = String(cacheKey || `${TTS_CACHE_REVISION}:${createVoiceCacheKey({ text: content, voice: resolvedVoice, speed, volume })}:${responseFormat || 'mp3'}:${provider || 'auto'}:${strictProvider ? 'strict' : 'fallback'}`)
  const cached = ttsSessionCache.get(resolvedCacheKey)
  if (cached) return Promise.resolve({ ...cached, cacheHit: true, timing: { ...(cached.timing || {}), ttsMs: 0, cacheHit: true } })
  return callProxy('tts', {
    text: content,
    voice: resolvedVoice,
    model,
    responseFormat,
    provider: provider && provider !== 'auto' ? provider : '',
    strictProvider: Boolean(strictProvider),
    speed,
    volume,
    returnAudioBase64: true,
    cacheKey: resolvedCacheKey
  }).then((result) => {
    if (globalVoice.isMuted()) throw { error: 'global_muted', reply: '全局语音已关闭' }
    if (!result || (!result.fileID && !result.audioUrl && !result.audioBase64)) throw { error: 'tts_no_audio', reply: '语音合成未返回音频。' }
    const normalized = { ...result, provider: result.provider || 'cloud-tts', timing: result.timing || null, __baseUrl: 'cloud-proxy' }
    ttsSessionCache.set(resolvedCacheKey, normalized)
    if (ttsSessionCache.size > MAX_TTS_SESSION_CACHE) ttsSessionCache.delete(ttsSessionCache.keys().next().value)
    return normalized
  })
}

/** 将游客录音转换为文字。 */
function transcribeSpeech({ audioBase64, fileName = 'audio.mp3', language = 'zh', model = 'FunAudioLLM/SenseVoiceSmall' }) {
  if (!audioBase64) return Promise.reject({ error: 'empty_audio', message: '没有可识别的录音' })
  return callProxy('asr', {
    audioBase64,
    fileName,
    language,
    model
  }).then((result) => ({
    text: String((result && result.text) || '').trim(),
    provider: (result && result.provider) || 'siliconflow',
    model: (result && result.model) || model,
    timing: (result && result.timing) || null
  }))
}

module.exports = {
  chatWithAssistant,
  streamChatWithAssistant,
  synthesizeSpeech,
  transcribeSpeech,
  getKnowledgeGraph,
  buildLocalChatReply,
  buildPlaceRecommendationReply,
  buildPlaceRecommendationCards,
  matchProjectPeopleDialogue,
  config
}
