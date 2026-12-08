/*
 * 景域随行模拟游客数据生成器
 * 基于固定随机种子生成可复现的 100 位游客、90 天全链路行为数据。
 * 仅用于可视化与演示，不代表真实用户记录。
 */

const DAY_MS = 24 * 60 * 60 * 1000
const CN_OFFSET = 8 * 60 * 60 * 1000
const BATCH_ID = 'sim-users-100-v1'

const ROLES = [
  { key: 'visitor', label: '普通游客', weight: 40 },
  { key: 'family', label: '亲子家庭', weight: 25 },
  { key: 'senior', label: '银发游客', weight: 20 },
  { key: 'student', label: '研学学生', weight: 15 }
]

const CITIES = [
  ['无锡', 30], ['苏州', 15], ['上海', 15], ['南京', 10], ['常州', 8],
  ['杭州', 6], ['合肥', 4], ['扬州', 3], ['镇江', 3], ['泰州', 2], ['其他', 4]
]

const CHANNELS = [
  ['扫码入园', 35], ['微信搜索', 25], ['好友分享', 20], ['公众号', 12], ['小程序历史', 8]
]

const PREFERENCE_TAGS = ['佛教文化', '亲子出游', '摄影打卡', '素食餐饮', '无障碍出行', '演出体验', '研学讲解', '休闲漫步']

const POIS = [
  { id: 'ls-001', name: '灵山大佛', category: '核心景点', weight: 20 },
  { id: 'ls-002', name: '九龙灌浴', category: '演出', weight: 14 },
  { id: 'ls-003', name: '灵山梵宫', category: '核心景点', weight: 14 },
  { id: 'ls-004', name: '五印坛城', category: '核心景点', weight: 10 },
  { id: 'ls-005', name: '百子戏弥勒', category: '文化点位', weight: 6 },
  { id: 'ls-006', name: '祥符禅寺', category: '文化点位', weight: 6 },
  { id: 'ls-007', name: '阿育王柱', category: '文化点位', weight: 5 },
  { id: 'ls-008', name: '天下第一掌', category: '文化点位', weight: 5 },
  { id: 'ls-009', name: '菩提大道', category: '游览路线', weight: 4 },
  { id: 'ls-010', name: '佛手广场', category: '文化点位', weight: 3 },
  { id: 'ls-011', name: '梵宫广场', category: '集散点', weight: 3 },
  { id: 'ls-012', name: '游客中心', category: '服务设施', weight: 4 },
  { id: 'ls-013', name: '灵山蔬食馆', category: '餐饮', weight: 4 },
  { id: 'ls-014', name: '景区东门', category: '集散点', weight: 2 },
  { id: 'ls-015', name: '停车场', category: '服务设施', weight: 2 },
  { id: 'ls-016', name: '医务室', category: '服务设施', weight: 1 },
  { id: 'ls-017', name: '母婴室', category: '服务设施', weight: 1 },
  { id: 'ls-018', name: '灵山精舍', category: '住宿', weight: 1 }
]

// [问题, 类别, 基础情绪, 流程阶段, 关联点位]
const QUESTIONS = [
  ['从景区入口到灵山大佛怎么走？', 'guide', 'neutral', 'route_navigation', 'ls-001'],
  ['我带着老人，能不能推荐少走路的路线？', 'guide', 'positive', 'route_recommendation', ''],
  ['三个小时的经典路线怎么安排？', 'guide', 'positive', 'route_recommendation', ''],
  ['亲子游半天时间，先去哪几个点合适？', 'guide', 'positive', 'route_recommendation', ''],
  ['从大佛到五印坛城步行要多久？', 'guide', 'neutral', 'route_navigation', 'ls-004'],
  ['游客中心到九龙灌浴怎么走最近？', 'guide', 'neutral', 'route_navigation', 'ls-002'],
  ['梵宫出口往停车场怎么走？', 'guide', 'neutral', 'route_navigation', 'ls-015'],
  ['下雨天有没有少淋雨的游览顺序？', 'guide', 'neutral', 'route_recommendation', ''],
  ['我想拍照，路线怎么排比较顺？', 'guide', 'positive', 'route_recommendation', ''],
  ['下午两点进园，晚上闭园前能看完哪些？', 'guide', 'neutral', 'route_recommendation', ''],
  ['九龙灌浴今天有几场，在哪里看？', 'service', 'neutral', 'notice_lookup', 'ls-002'],
  ['下一场九龙灌浴还有多久开始？', 'service', 'neutral', 'notice_lookup', 'ls-002'],
  ['梵宫现在开放吗？', 'service', 'neutral', 'notice_lookup', 'ls-003'],
  ['今天景区几点停止入园？', 'service', 'neutral', 'notice_lookup', ''],
  ['五印坛城今天有讲解场次吗？', 'service', 'neutral', 'notice_lookup', 'ls-004'],
  ['灵山精舍晚上还能办理入住吗？', 'service', 'neutral', 'notice_lookup', 'ls-018'],
  ['灵山大佛的高度是多少？', 'study', 'positive', 'knowledge_qa', 'ls-001'],
  ['大佛建造用了多长时间？', 'study', 'positive', 'knowledge_qa', 'ls-001'],
  ['五印坛城里面主要看什么？', 'study', 'positive', 'knowledge_qa', 'ls-004'],
  ['能不能介绍一下百子戏弥勒？', 'study', 'positive', 'knowledge_qa', 'ls-005'],
  ['祥符禅寺有什么历史？', 'study', 'positive', 'knowledge_qa', 'ls-006'],
  ['阿育王柱代表什么意思？', 'study', 'neutral', 'knowledge_qa', 'ls-007'],
  ['天下第一掌有什么讲究？', 'study', 'positive', 'knowledge_qa', 'ls-008'],
  ['九龙灌浴讲述的是什么故事？', 'study', 'positive', 'knowledge_qa', 'ls-002'],
  ['梵宫里的穹顶和壁画怎么看？', 'study', 'positive', 'knowledge_qa', 'ls-003'],
  ['灵山这个名字是怎么来的？', 'study', 'neutral', 'knowledge_qa', ''],
  ['今天下雨，还适合游览吗？', 'chat', 'neutral', 'weather_advice', ''],
  ['今天适合穿什么鞋，需不需要带伞？', 'chat', 'neutral', 'weather_advice', ''],
  ['下午会不会下雨，演出会受影响吗？', 'chat', 'neutral', 'weather_advice', 'ls-002'],
  ['山上风大吗，老人需要注意什么？', 'chat', 'neutral', 'weather_advice', ''],
  ['明天天气怎么样，适合带孩子来吗？', 'chat', 'positive', 'weather_advice', ''],
  ['附近有没有清淡一点的素食？', 'service', 'positive', 'nearby_search', 'ls-013'],
  ['灵山蔬食馆人均多少钱？', 'service', 'neutral', 'nearby_search', 'ls-013'],
  ['附近有没有价格适中的酒店？', 'service', 'positive', 'nearby_search', 'ls-018'],
  ['景区东门附近有停车场吗？', 'service', 'neutral', 'nearby_search', 'ls-015'],
  ['晚上闭园后附近有什么吃的？', 'service', 'neutral', 'nearby_search', ''],
  ['离景区最近的便利店在哪里？', 'service', 'neutral', 'nearby_search', ''],
  ['景区有没有无障碍卫生间？', 'service', 'neutral', 'accessibility_help', 'ls-012'],
  ['我腿有点疼，最近的休息点在哪里？', 'service', 'negative', 'accessibility_help', ''],
  ['轮椅可以在哪里借？', 'service', 'neutral', 'accessibility_help', 'ls-012'],
  ['带婴儿车走哪条路线比较方便？', 'service', 'neutral', 'accessibility_help', ''],
  ['老人爬台阶累，有没有平缓的路？', 'service', 'negative', 'accessibility_help', ''],
  ['景区里面哪里可以接热水？', 'service', 'neutral', 'service_lookup', 'ls-012'],
  ['行李可以寄存在哪里？', 'service', 'neutral', 'service_lookup', 'ls-012'],
  ['医务室在什么位置？', 'service', 'neutral', 'service_lookup', 'ls-016'],
  ['哪里可以给手机充电？', 'service', 'neutral', 'service_lookup', 'ls-012'],
  ['走散了在哪里集合比较方便？', 'service', 'neutral', 'service_lookup', 'ls-011'],
  ['想拍照，灵山大佛哪个角度比较好？', 'guide', 'positive', 'photo_spot', 'ls-001'],
  ['梵宫广场几点光线最适合拍照？', 'guide', 'positive', 'photo_spot', 'ls-011'],
  ['九龙灌浴喷泉怎么拍不容易糊？', 'guide', 'positive', 'photo_spot', 'ls-002'],
  ['可以用语音给我讲解吗？', 'chat', 'positive', 'voice_guide', ''],
  ['走到大佛脚下能自动讲解吗？', 'chat', 'positive', 'voice_guide', 'ls-001'],
  ['讲解可以暂停后继续吗？', 'chat', 'neutral', 'voice_guide', '']
]

const REVIEW_TEXTS = {
  5: [
    '路线提示很清楚，到点以后小景会继续讲解，体验很顺。',
    '带老人走少走路路线，中间休息点安排得很贴心。',
    '语音讲解内容有层次，孩子也愿意听。',
    '下雨天推荐的室内顺序很实用，基本没淋到雨。',
    '点位之间的步行时间估得比较准，行程没有赶。'
  ],
  4: [
    '整体好用，演出场次如果同步得再及时一点更好。',
    '讲解内容不错，希望能增加更多拍照机位建议。',
    '地点信息比较完整，距离和推荐理由都看得到。',
    '路线规划合理，台阶和坡度提示可以再细一些。',
    '语音播放顺畅，暂停后继续的提示可以更明显。'
  ],
  3: [
    '路线能看懂，但带长辈走还是有点累，希望提前提示体力要求。',
    '找到了观赏位置，不过当天场次还需要问工作人员确认。',
    '功能都有，现场网络一般时加载会慢一些。',
    '讲解内容偏概括，想听更深入的文化背景。'
  ],
  2: [
    '现场网络不好，讲解加载较慢，希望离线内容再丰富一些。',
    '路线推荐和实际路牌对不上，绕了一段路。',
    '问了两遍才找到无障碍卫生间的位置。'
  ],
  1: [
    '关键时刻没有回答清楚，最后还是问了工作人员。',
    '页面一直转圈，演出时间也没查到。'
  ]
}

const REVIEW_TAGS = {
  5: ['路线清晰', '讲解生动', '省时省力', '适合老人', '亲子友好'],
  4: ['路线合理', '信息实用', '语音方便', '餐饮推荐'],
  3: ['基本可用', '加载偏慢', '内容偏浅'],
  2: ['网络卡顿', '路线偏差', '信息不足'],
  1: ['回答失败', '体验受阻']
}

function mulberry32(seed) {
  let a = seed >>> 0
  return function random() {
    a = (a + 0x6D2B79F5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), 1 | t)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function createRandom(seed) {
  const next = mulberry32(seed)
  const int = (min, max) => Math.floor(next() * (max - min + 1)) + min
  const pick = (list) => list[Math.floor(next() * list.length)]
  const weighted = (pairs) => {
    const total = pairs.reduce((sum, item) => sum + item[1], 0)
    let point = next() * total
    for (const [value, weight] of pairs) {
      point -= weight
      if (point <= 0) return value
    }
    return pairs[pairs.length - 1][0]
  }
  const bool = (probability) => next() < probability
  const shuffle = (list) => {
    const copy = list.slice()
    for (let i = copy.length - 1; i > 0; i -= 1) {
      const j = Math.floor(next() * (i + 1))
      const temp = copy[i]
      copy[i] = copy[j]
      copy[j] = temp
    }
    return copy
  }
  return { next, int, pick, weighted, bool, shuffle }
}

function pad(value, width = 2) {
  return String(value).padStart(width, '0')
}

function dateKey(timestamp) {
  const date = new Date(timestamp + CN_OFFSET)
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`
}

function dayStart(timestamp) {
  const date = new Date(timestamp + CN_OFFSET)
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()) - CN_OFFSET
}

function weekdayLabel(timestamp) {
  return ['周日', '周一', '周二', '周三', '周四', '周五', '周六'][new Date(timestamp + CN_OFFSET).getUTCDay()]
}

function weightedPoi(random) {
  return random.weighted(POIS.map((item) => [item, item.weight]))
}

function questionForStage(random, stage) {
  const pool = QUESTIONS.filter((item) => item[3] === stage)
  return random.pick(pool.length ? pool : QUESTIONS)
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value))
}

function buildWeather(endAt, days) {
  const random = createRandom(20260926)
  const map = {}
  for (let index = days - 1; index >= 0; index -= 1) {
    const timestamp = dayStart(endAt) - index * DAY_MS
    const date = new Date(timestamp + CN_OFFSET)
    const month = date.getUTCMonth() + 1
    const baseTemp = { 8: 30, 9: 26, 10: 21, 11: 15 }[month] || 20
    const condition = random.weighted([['晴', 38], ['多云', 30], ['阴', 16], ['小雨', 12], ['中雨', 4]])
    const rainy = condition.includes('雨')
    const temperature = baseTemp + random.int(-4, 3) - (rainy ? 2 : 0)
    map[dateKey(timestamp)] = {
      condition,
      temperature,
      rain: rainy,
      wind: random.weighted([['微风', 70], ['3级风', 25], ['4级风', 5]])
    }
  }
  return map
}

function buildUserPool(random, userCount, firstDayTs, lastDayTs) {
  const users = []
  for (let index = 1; index <= userCount; index += 1) {
    const role = random.weighted(ROLES.map((item) => [item, item.weight]))
    const ageGroup = role.key === 'student'
      ? random.weighted([['13-17岁', 55], ['18-22岁', 45]])
      : role.key === 'senior'
        ? random.weighted([['51-60岁', 40], ['61-70岁', 45], ['70岁以上', 15]])
        : role.key === 'family'
          ? random.weighted([['26-35岁', 55], ['36-45岁', 45]])
          : random.weighted([['18-25岁', 30], ['26-35岁', 38], ['36-50岁', 25], ['51-65岁', 7]])
    const city = random.weighted(CITIES)
    const gender = random.weighted([['男', 46], ['女', 51], ['未知', 3]])
    const device = random.weighted([['iOS', 45], ['Android', 55]])
    const channel = random.weighted(CHANNELS)
    const visitDays = random.weighted([[1, 12], [2, 28], [3, 26], [4, 20], [5, 14]])
    const tagCount = random.int(1, 3)
    const preferences = random.shuffle(PREFERENCE_TAGS).slice(0, tagCount)
    const firstVisitAt = firstDayTs + random.int(0, Math.max(1, Math.floor((lastDayTs - firstDayTs) / DAY_MS) - 10)) * DAY_MS
      + random.int(8, 15) * 3600 * 1000 + random.int(0, 59) * 60000
    users.push({
      _id: `sim-u${pad(index, 3)}`,
      userId: `sim-u${pad(index, 3)}`,
      nickname: `模拟游客${pad(index, 3)}`,
      role: role.key,
      roleLabel: role.label,
      ageGroup,
      gender,
      city,
      device,
      channel,
      visitDays,
      isMember: random.bool(0.08),
      preferences,
      firstVisitAt,
      lastActiveAt: firstVisitAt,
      totalSessions: 0,
      totalDurationMin: 0,
      simulated: true,
      experienceData: true,
      batchId: BATCH_ID
    })
  }
  return users
}

function buildDateWeights(firstDayTs, lastDayTs) {
  const weights = []
  for (let timestamp = firstDayTs; timestamp <= lastDayTs; timestamp += DAY_MS) {
    const date = new Date(timestamp + CN_OFFSET)
    const month = date.getUTCMonth() + 1
    const day = date.getUTCDate()
    const weekday = date.getUTCDay()
    let weight = 1
    if (weekday === 0 || weekday === 6) weight *= 1.7
    if (month === 10 && day >= 1 && day <= 7) weight *= 2.1
    if (month === 9 && day >= 24 && day <= 26) weight *= 1.5
    if (timestamp > lastDayTs - 30 * DAY_MS) weight *= 1.25
    weights.push([timestamp, weight])
  }
  return weights
}

function buildSessionsAndEvents(random, users, weather, dateWeights, endAt) {
  const sessions = []
  const events = []
  let sessionIndex = 0
  let eventIndex = 0

  const pushEvent = (session, payload) => {
    eventIndex += 1
    events.push({
      _id: `sim-e${String(eventIndex).padStart(5, '0')}`,
      eventId: `sim-e${String(eventIndex).padStart(5, '0')}`,
      userId: session.userId,
      sessionId: session.sessionId,
      createdAt: payload.createdAt,
      date: dateKey(payload.createdAt),
      page: payload.page,
      action: payload.action,
      inputMode: payload.inputMode || '',
      flowStage: payload.flowStage || '',
      question: payload.question || '',
      category: payload.category || '',
      sentiment: payload.sentiment || 'neutral',
      latencyMs: payload.latencyMs == null ? 0 : payload.latencyMs,
      responseStatus: payload.responseStatus || 'success',
      hasKnowledgeSource: Boolean(payload.hasKnowledgeSource),
      sourceCount: payload.sourceCount || 0,
      poiId: payload.poiId || '',
      poiName: payload.poiName || '',
      staySeconds: payload.staySeconds || 0,
      rating: payload.rating || 0,
      shareChannel: payload.shareChannel || '',
      network: session.network,
      weather: session.weather,
      simulated: true,
      experienceData: true,
      batchId: BATCH_ID
    })
  }

  const pickSentiment = (base) => {
    const roll = random.next()
    if (roll < 0.68) return base
    if (roll < 0.9) return 'neutral'
    return base === 'negative' ? 'neutral' : 'negative'
  }

  const questionLatency = (stage) => {
    const base = {
      knowledge_qa: [1100, 2600],
      route_recommendation: [900, 1900],
      route_navigation: [800, 1700],
      notice_lookup: [700, 1500],
      weather_advice: [600, 1200],
      nearby_search: [800, 1600],
      accessibility_help: [900, 1800],
      service_lookup: [700, 1400],
      photo_spot: [700, 1500],
      voice_guide: [900, 2000]
    }[stage] || [800, 1800]
    let latency = random.int(base[0], base[1])
    if (random.bool(0.08)) latency += random.int(2200, 4200)
    return latency
  }

  for (const user of users) {
    const chosenDates = []
    for (let visit = 0; visit < user.visitDays; visit += 1) {
      let candidate = random.weighted(dateWeights)
      let guard = 0
      while (chosenDates.includes(candidate) && guard < 30) {
        candidate = random.weighted(dateWeights)
        guard += 1
      }
      chosenDates.push(candidate)
    }
    chosenDates.sort((a, b) => a - b)

    for (const dayTs of chosenDates) {
      sessionIndex += 1
      const sessionId = `sim-s${String(sessionIndex).padStart(4, '0')}`
      const date = dateKey(dayTs)
      const currentWeather = weather[date]
      const startHour = random.weighted([[8, 5], [9, 20], [10, 25], [11, 15], [12, 8], [13, 10], [14, 8], [15, 5], [16, 4]])
      const startedAt = dayTs + startHour * 3600 * 1000 + random.int(0, 59) * 60000
      if (startedAt > endAt) continue
      const entryPage = random.weighted([['home', 42], ['discover', 26], ['route', 16], ['assistant', 12], ['profile', 4]])
      const network = random.weighted([['WiFi', 45], ['4G', 32], ['5G', 20], ['弱网', 3]])
      const withElderly = user.role === 'senior' || random.bool(user.role === 'family' ? 0.3 : 0.12)
      const withChild = user.role === 'family' || user.role === 'student' || random.bool(0.12)
      const partySize = withChild || withElderly ? random.int(2, 5) : random.int(1, 3)

      const session = {
        _id: `sim-s${String(sessionIndex).padStart(4, '0')}`,
        sessionId,
        userId: user.userId,
        nickname: user.nickname,
        role: user.role,
        roleLabel: user.roleLabel,
        startedAt,
        date,
        weekday: weekdayLabel(startedAt),
        entryPage,
        weather: currentWeather.condition,
        temperature: currentWeather.temperature,
        network,
        partySize,
        withElderly,
        withChild,
        device: user.device,
        city: user.city,
        pageViews: 0,
        interactionCount: 0,
        completedJourney: false,
        endedAt: startedAt,
        durationMin: 0,
        simulated: true,
        experienceData: true,
        batchId: BATCH_ID
      }

      let offsetSeconds = 0
      const nextOffset = (min, max) => {
        offsetSeconds += random.int(min, max)
        return startedAt + offsetSeconds * 1000
      }

      if (user.channel === '扫码入园' || random.bool(0.25)) {
        pushEvent(session, {
          createdAt: startedAt,
          page: 'entry',
          action: 'scan',
          flowStage: 'entry',
          category: 'navigate',
          latencyMs: random.int(180, 420)
        })
      }

      session.pageViews += 1
      pushEvent(session, {
        createdAt: nextOffset(0, 1),
        page: entryPage,
        action: 'page_view',
        flowStage: 'page_browse',
        category: 'navigate',
        latencyMs: random.int(120, 380),
        staySeconds: random.int(20, 110)
      })

      const interactionCount = random.int(6, 12)
      for (let step = 0; step < interactionCount; step += 1) {
        if (random.bool(0.55)) {
          session.pageViews += 1
          pushEvent(session, {
            createdAt: nextOffset(90, 240),
            page: random.pick(['home', 'discover', 'route', 'scenic_detail', 'assistant']),
            action: 'page_view',
            flowStage: 'page_browse',
            category: 'navigate',
            latencyMs: random.int(120, 480),
            staySeconds: random.int(25, 120)
          })
        }
        const action = random.weighted([
          ['question', 26], ['voice_input', 12], ['route_query', 12], ['poi_view', 17],
          ['tts_play', 12], ['nearby_search', 7], ['service_lookup', 5],
          ['share', 3], ['favorite', 2], ['review', 5]
        ])
        const at = nextOffset(240, 780)

        if (action === 'question' || action === 'voice_input') {
          const stagePool = ['route_recommendation', 'route_navigation', 'notice_lookup', 'knowledge_qa',
            'weather_advice', 'nearby_search', 'accessibility_help', 'service_lookup', 'photo_spot', 'voice_guide']
          const stage = random.pick(stagePool)
          const template = questionForStage(random, stage)
          const latencyMs = questionLatency(template[3])
          const failed = random.bool(0.025)
          const timeout = failed || latencyMs > 5000
          pushEvent(session, {
            createdAt: at,
            page: random.pick(['assistant', 'home', 'discover', 'route', 'scenic_detail']),
            action,
            inputMode: action === 'voice_input' ? 'voice' : 'text',
            flowStage: template[3],
            question: template[0],
            category: template[1],
            sentiment: pickSentiment(template[2]),
            latencyMs,
            responseStatus: failed ? 'failed' : timeout ? 'slow' : 'success',
            hasKnowledgeSource: !failed && !['nearby_search', 'service_lookup'].includes(template[3]),
            sourceCount: !failed && !['nearby_search', 'service_lookup'].includes(template[3]) ? random.int(1, 3) : 0,
            poiId: template[4],
            poiName: template[4] ? (POIS.find((item) => item.id === template[4]) || {}).name : ''
          })
          session.interactionCount += 1
          continue
        }

        if (action === 'route_query') {
          const stage = random.weighted([['route_recommendation', 55], ['route_navigation', 45]])
          const template = questionForStage(random, stage)
          const latencyMs = questionLatency(stage)
          pushEvent(session, {
            createdAt: at,
            page: 'route',
            action,
            flowStage: stage,
            question: template[0],
            category: 'guide',
            sentiment: pickSentiment(template[2]),
            latencyMs,
            responseStatus: latencyMs > 5000 ? 'slow' : 'success',
            hasKnowledgeSource: true,
            sourceCount: random.int(2, 3),
            poiId: template[4],
            poiName: template[4] ? (POIS.find((item) => item.id === template[4]) || {}).name : ''
          })
          session.interactionCount += 1
          continue
        }

        if (action === 'poi_view') {
          const poi = weightedPoi(random)
          session.pageViews += 1
          pushEvent(session, {
            createdAt: at,
            page: 'scenic_detail',
            action,
            flowStage: 'poi_detail',
            category: 'navigate',
            latencyMs: random.int(180, 620),
            staySeconds: random.int(45, 210),
            poiId: poi.id,
            poiName: poi.name
          })
          continue
        }

        if (action === 'tts_play') {
          const poi = weightedPoi(random)
          pushEvent(session, {
            createdAt: at,
            page: 'scenic_detail',
            action,
            inputMode: 'voice',
            flowStage: 'voice_guide',
            category: 'chat',
            latencyMs: random.int(260, 980),
            staySeconds: random.int(30, 150),
            poiId: poi.id,
            poiName: poi.name
          })
          continue
        }

        if (action === 'nearby_search') {
          const template = questionForStage(random, 'nearby_search')
          pushEvent(session, {
            createdAt: at,
            page: 'discover',
            action,
            flowStage: 'nearby_search',
            question: template[0],
            category: 'service',
            sentiment: pickSentiment(template[2]),
            latencyMs: questionLatency('nearby_search'),
            responseStatus: 'success',
            hasKnowledgeSource: false,
            sourceCount: 0
          })
          session.interactionCount += 1
          continue
        }

        if (action === 'service_lookup') {
          const template = questionForStage(random, 'service_lookup')
          pushEvent(session, {
            createdAt: at,
            page: random.pick(['discover', 'home', 'profile']),
            action,
            flowStage: 'service_lookup',
            question: template[0],
            category: 'service',
            sentiment: pickSentiment(template[2]),
            latencyMs: questionLatency('service_lookup'),
            responseStatus: 'success',
            hasKnowledgeSource: false,
            sourceCount: 0
          })
          session.interactionCount += 1
          continue
        }

        if (action === 'share') {
          pushEvent(session, {
            createdAt: at,
            page: random.pick(['scenic_detail', 'route', 'home']),
            action,
            flowStage: 'share',
            category: 'social',
            latencyMs: random.int(80, 220),
            shareChannel: random.pick(['微信好友', '朋友圈', '群聊'])
          })
          continue
        }

        if (action === 'favorite') {
          const poi = weightedPoi(random)
          pushEvent(session, {
            createdAt: at,
            page: 'scenic_detail',
            action,
            flowStage: 'favorite',
            category: 'social',
            latencyMs: random.int(90, 240),
            poiId: poi.id,
            poiName: poi.name
          })
          continue
        }

        const rating = random.weighted([[5, 45], [4, 35], [3, 12], [2, 5], [1, 3]])
        const poi = weightedPoi(random)
        pushEvent(session, {
          createdAt: at,
          page: 'review',
          action: 'review',
          flowStage: 'review',
          category: 'feedback',
          sentiment: rating >= 4 ? 'positive' : rating === 3 ? 'neutral' : 'negative',
          latencyMs: random.int(150, 500),
          rating,
          poiId: poi.id,
          poiName: poi.name
        })
        session.interactionCount += 1
      }

      const lastEvent = events[events.length - 1]
      session.endedAt = lastEvent.createdAt + random.int(3, 12) * 60000
      session.durationMin = Math.max(25, Math.round((session.endedAt - session.startedAt) / 60000))
      session.completedJourney = session.durationMin >= 90 && random.bool(0.72)
      sessions.push(session)
      user.lastActiveAt = Math.max(user.lastActiveAt, session.startedAt)
      user.totalSessions += 1
      user.totalDurationMin += session.durationMin
    }
  }

  return { sessions, events }
}

function buildReviews(random, sessions, events, users) {
  const userMap = new Map(users.map((item) => [item.userId, item]))
  const reviews = []
  let index = 0
  for (const session of sessions) {
    const reviewEvent = events.find((item) => item.sessionId === session.sessionId && item.action === 'review')
    if (!reviewEvent) continue
    index += 1
    const rating = reviewEvent.rating
    const tags = random.shuffle(REVIEW_TAGS[rating] || REVIEW_TAGS[4]).slice(0, random.int(1, 3))
    reviews.push({
      _id: `sim-r${String(index).padStart(3, '0')}`,
      reviewId: `sim-r${String(index).padStart(3, '0')}`,
      userId: session.userId,
      nickname: session.nickname,
      role: session.role,
      roleLabel: session.roleLabel,
      sessionId: session.sessionId,
      poiId: reviewEvent.poiId,
      poiName: reviewEvent.poiName,
      rating,
      text: random.pick(REVIEW_TEXTS[rating] || REVIEW_TEXTS[4]),
      sentiment: rating >= 4 ? 'positive' : rating === 3 ? 'neutral' : 'negative',
      tags,
      status: 'published',
      createdAt: reviewEvent.createdAt,
      date: reviewEvent.date,
      simulated: true,
      experienceData: true,
      batchId: BATCH_ID
    })
  }
  return reviews
}

function buildDailyStats(sessions, events, reviews, firstDayTs, lastDayTs, weather) {
  const map = new Map()
  const ensure = (date) => {
    if (!map.has(date)) {
      map.set(date, {
        _id: `sim-d-${date}`,
        date,
        weekday: '',
        sessions: 0,
        activeUsers: new Set(),
        events: 0,
        questions: 0,
        pageViews: 0,
        shares: 0,
        reviews: 0,
        ratingSum: 0,
        latencySum: 0,
        latencyCount: 0,
        under5s: 0,
        flowStages: {},
        weather: '',
        temperature: 0
      })
    }
    return map.get(date)
  }
  for (const session of sessions) {
    const item = ensure(session.date)
    item.weekday = session.weekday
    item.sessions += 1
    item.activeUsers.add(session.userId)
    item.weather = session.weather
    item.temperature = session.temperature
  }
  for (const event of events) {
    const item = ensure(event.date)
    item.events += 1
    if (event.action === 'page_view') item.pageViews += 1
    if (event.action === 'share') item.shares += 1
    if (event.action === 'question' || event.action === 'voice_input' || event.action === 'route_query') {
      item.questions += 1
      item.latencySum += event.latencyMs
      item.latencyCount += 1
      if (event.latencyMs <= 5000) item.under5s += 1
      if (event.flowStage) item.flowStages[event.flowStage] = (item.flowStages[event.flowStage] || 0) + 1
    }
  }
  for (const review of reviews) {
    const item = ensure(review.date)
    item.reviews += 1
    item.ratingSum += review.rating
  }
  for (let timestamp = firstDayTs; timestamp <= lastDayTs; timestamp += DAY_MS) {
    const date = dateKey(timestamp)
    if (!map.has(date)) {
      const current = weather[date] || {}
      map.set(date, {
        _id: `sim-d-${date}`,
        date,
        weekday: weekdayLabel(timestamp),
        sessions: 0,
        activeUsers: new Set(),
        events: 0,
        questions: 0,
        pageViews: 0,
        shares: 0,
        reviews: 0,
        ratingSum: 0,
        latencySum: 0,
        latencyCount: 0,
        under5s: 0,
        flowStages: {},
        weather: current.condition || '',
        temperature: current.temperature || 0
      })
    }
  }
  return Array.from(map.values())
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((item) => {
      const topFlowStage = Object.entries(item.flowStages).sort((a, b) => b[1] - a[1])[0]
      return {
        _id: item._id,
        date: item.date,
        weekday: item.weekday,
        sessions: item.sessions,
        activeUsers: item.activeUsers.size,
        events: item.events,
        questions: item.questions,
        pageViews: item.pageViews,
        shares: item.shares,
        reviews: item.reviews,
        avgLatencyMs: item.latencyCount ? Math.round(item.latencySum / item.latencyCount) : 0,
        under5sRate: item.latencyCount ? Math.round(item.under5s / item.latencyCount * 1000) / 10 : 0,
        satisfaction: item.reviews ? Math.round(item.ratingSum / item.reviews * 10) / 10 : 0,
        topFlowStage: topFlowStage ? topFlowStage[0] : '',
        weather: item.weather,
        temperature: item.temperature,
        simulated: true,
        experienceData: true,
        batchId: BATCH_ID
      }
    })
}

function buildPoiStats(events, reviews) {
  const map = new Map()
  const ensure = (poi) => {
    if (!map.has(poi.id)) {
      map.set(poi.id, {
        _id: `sim-poi-${poi.id}`,
        poiId: poi.id,
        poiName: poi.name,
        category: poi.category,
        views: 0,
        questions: 0,
        ttsPlays: 0,
        favorites: 0,
        staySum: 0,
        stayCount: 0,
        ratingSum: 0,
        reviewCount: 0
      })
    }
    return map.get(poi.id)
  }
  for (const event of events) {
    if (!event.poiId) continue
    const poi = POIS.find((item) => item.id === event.poiId)
    if (!poi) continue
    const item = ensure(poi)
    if (event.action === 'poi_view') item.views += 1
    if (event.action === 'question' || event.action === 'voice_input' || event.action === 'route_query') item.questions += 1
    if (event.action === 'tts_play') item.ttsPlays += 1
    if (event.action === 'favorite') item.favorites += 1
    if (event.staySeconds) {
      item.staySum += event.staySeconds
      item.stayCount += 1
    }
  }
  for (const review of reviews) {
    if (!review.poiId) continue
    const poi = POIS.find((item) => item.id === review.poiId)
    if (!poi) continue
    const item = ensure(poi)
    item.ratingSum += review.rating
    item.reviewCount += 1
  }
  return POIS.map((poi) => {
    const item = ensure(poi)
    return {
      _id: item._id,
      poiId: item.poiId,
      poiName: item.poiName,
      category: item.category,
      views: item.views,
      questions: item.questions,
      ttsPlays: item.ttsPlays,
      favorites: item.favorites,
      avgStaySeconds: item.stayCount ? Math.round(item.staySum / item.stayCount) : 0,
      reviewCount: item.reviewCount,
      avgRating: item.reviewCount ? Math.round(item.ratingSum / item.reviewCount * 10) / 10 : 0,
      simulated: true,
      experienceData: true,
      batchId: BATCH_ID
    }
  })
}

function buildSimulatedDataset(options = {}) {
  const userCount = options.userCount || 100
  const days = options.days || 90
  const endAt = options.endAt || Date.now()
  const seed = options.seed || 20261123
  const random = createRandom(seed)

  const lastDayTs = dayStart(endAt)
  const firstDayTs = lastDayTs - (days - 1) * DAY_MS
  const weather = buildWeather(endAt, days)
  const users = buildUserPool(random, userCount, firstDayTs, lastDayTs)
  const dateWeights = buildDateWeights(firstDayTs, lastDayTs)
  const { sessions, events } = buildSessionsAndEvents(random, users, weather, dateWeights, endAt)
  const reviews = buildReviews(random, sessions, events, users)
  const dailyStats = buildDailyStats(sessions, events, reviews, firstDayTs, lastDayTs, weather)
  const poiStats = buildPoiStats(events, reviews)

  users.sort((a, b) => a.userId.localeCompare(b.userId))
  sessions.sort((a, b) => a.startedAt - b.startedAt)
  events.sort((a, b) => a.createdAt - b.createdAt)
  reviews.sort((a, b) => b.createdAt - a.createdAt)

  const meta = {
    _id: `sim-meta-${BATCH_ID}`,
    batchId: BATCH_ID,
    generatedAt: Date.now(),
    endAt,
    startDate: dateKey(firstDayTs),
    endDate: dateKey(lastDayTs),
    days,
    userCount: users.length,
    sessionCount: sessions.length,
    eventCount: events.length,
    reviewCount: reviews.length,
    dailyStatCount: dailyStats.length,
    poiStatCount: poiStats.length,
    totalVisits: users.reduce((sum, item) => sum + item.visitDays, 0),
    avgSessionsPerUser: Math.round(sessions.length / users.length * 10) / 10,
    avgDurationMin: Math.round(sessions.reduce((sum, item) => sum + item.durationMin, 0) / sessions.length),
    dataNote: '模拟数据，仅用于功能演示与可视化，不代表真实游客记录。',
    simulated: true,
    experienceData: true
  }

  return { meta, users, sessions, events, reviews, dailyStats, poiStats }
}

module.exports = {
  BATCH_ID,
  POIS,
  QUESTIONS,
  buildSimulatedDataset
}
