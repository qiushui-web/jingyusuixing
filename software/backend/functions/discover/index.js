const { knowledgeAccessReason } = require('../knowledge/lib/hybrid-retriever')
/**
 * discover 云函数 — 推荐流查询（直接读云数据库）
 */
const cloud = require('../../cloud.cjs')
const crypto = require('crypto')
const JourneyFlowService = require('./lib/journey-flow-service')
const { rankKnowledgeChunks } = require('./lib/knowledge-ranker')
const { chunkDocument, contentHash } = require('./lib/knowledge-chunker')
const { createBatches, mapWithConcurrency } = require('./lib/knowledge-indexer')
const { createToolRegistry } = require('./lib/tool-protocol')
const { getDocumentChunkStats } = require('./lib/knowledge-chunk-stats')
const { buildAdminDashboardAnalytics, buildHotDemandDistribution } = require('./lib/admin-dashboard-analytics')
const { buildVisitorJourneyFixtures } = require('./lib/visitor-journey-fixtures')
cloud.init()

const db = cloud.database()
const _ = db.command
const adminOpenids = String(process.env.ADMIN_OPENIDS || '').split(',').map((item) => item.trim()).filter(Boolean)
const journeyFlowService = new JourneyFlowService()

function isAdmin(openid) {
  return adminOpenids.includes(openid)
}

function anonymousUserId(openid) {
  const salt = process.env.ANALYTICS_SALT || 'jingyu-anonymous-analytics'
  return crypto.createHash('sha256').update(`${salt}:${openid}`).digest('hex').slice(0, 24)
}

async function recordAdminAudit({ action, entityType, entityId, status, detail, openid }) {
  try {
    await db.collection('admin_audit_logs').add({ data: {
      action: String(action || '').slice(0, 80), entityType: String(entityType || '').slice(0, 50),
      entityId: String(entityId || '').slice(0, 120), status: String(status || 'success').slice(0, 30),
      detail: String(detail || '').slice(0, 500), operatorId: anonymousUserId(openid || 'anonymous'), createdAt: Date.now()
    } })
  } catch (error) {
    console.warn('admin_audit_log_failed', error && error.message)
  }
}

const DAY_MS = 24 * 60 * 60 * 1000
const DISCOVER_EVENT_TYPES = new Set([
  'discover_opened', 'discover_view_switched', 'discover_filter_changed',
  'discover_marker_selected', 'discover_place_opened', 'discover_guide_started',
  'discover_assistant_opened'
])
const INTERACTION_ENTRIES = new Set(['home', 'discover', 'route', 'assistant', 'scenic_detail', 'service_hub', 'bookings', 'other'])
const INTERACTION_ENTRY_ALIASES = {
  'home-weather': 'home',
  'service-hub': 'service_hub',
  'place-detail': 'scenic_detail',
  'scenic-detail': 'scenic_detail',
  'journey-orchestrator': 'route'
}
const knownPlaceNames = {
  'ls-001': '灵山大照壁',
  'ls-002': '五智门与菩提大道',
  'ls-003': '九龙灌浴',
  'ls-004': '降魔浮雕与阿育王柱',
  'ls-005': '百子戏弥勒',
  'ls-006': '祥符禅寺',
  'ls-007': '灵山大佛',
  'ls-008': '佛教文化博览馆',
  'ls-009': '灵山梵宫',
  'ls-010': '五印坛城',
  'ls-011': '天下第一掌',
  'ls-012': '曼飞龙塔'
}

function round(value, digits = 0) {
  const base = Math.pow(10, digits)
  return Math.round(Number(value || 0) * base) / base
}

function normalizeInteractionEntry(value) {
  const entry = String(value || '').trim().slice(0, 40)
  const normalized = INTERACTION_ENTRY_ALIASES[entry] || entry
  return INTERACTION_ENTRIES.has(normalized) ? normalized : 'other'
}

function classifyInteractionStage(question, category) {
  const text = String(question || '')
  if (/怎么走|路线|步行|导航|少走路/.test(text)) return /推荐|安排|规划/.test(text) ? 'route_recommendation' : 'route_navigation'
  if (/演出|场次|开放|几点|关闭|公告/.test(text)) return 'notice_lookup'
  if (/天气|下雨|穿什么|带伞/.test(text)) return 'weather_advice'
  if (/餐|吃|酒店|住宿|停车|附近/.test(text)) return 'nearby_search'
  if (/无障碍|休息|卫生间|厕所|热水|观光车|医务|寄存/.test(text)) return 'accessibility_help'
  if (/语音|朗读|讲解/.test(text)) return 'voice_guide'
  if (category === 'study' || /介绍|文化|历史|寓意|典故|看什么/.test(text)) return 'knowledge_qa'
  return category === 'service' ? 'service_lookup' : 'general_qa'
}

function readDashboardSource(label, read, fallback, warnings) {
  return Promise.resolve()
    .then(read)
    .then((value) => ({ value, available: true }))
    .catch((error) => {
      console.warn(`adminDashboard ${label} unavailable:`, error && error.message || error)
      warnings.push(label)
      return { value: fallback, available: false }
    })
}

async function retrieveKnowledgeChunks({ query, villageId, spotId, requesterRole = 'visitor', topK = 5 }) {
  const result = await db.collection('knowledge_chunks').where({ villageId: String(villageId || 'wuxi-lingshan-scenic-area'), indexStatus: 'indexed' }).limit(500).get()
  return rankKnowledgeChunks(result.data || [], { query, villageId, spotId, requesterRole, topK })
}

function toolContext(openid) {
  return { userId: openid, roles: isAdmin(openid) ? ['user', 'operator', 'admin'] : ['user'] }
}

const toolRegistry = createToolRegistry()
toolRegistry
  .register({
    name: 'knowledge.search', version: '2.0.0', permission: 'user', description: '检索当前景区知识资料', timeoutMs: 6000, cacheTtlSeconds: 600,
    inputSchema: { type: 'object', required: ['query'], properties: { query: { type: 'string', minLength: 1, maxLength: 500 }, villageId: { type: 'string', maxLength: 100 }, spotId: { type: 'string', maxLength: 100 }, topK: { type: 'integer', minimum: 1, maximum: 10 } } },
    handler: async (input) => {
      try {
        const response = await cloud.callFunction({ name: 'knowledge', data: { action: 'retrieve', ...input } })
        if (response && response.result && response.result.success) return response.result
      } catch (error) {}
      const chunks = await retrieveKnowledgeChunks(input)
      return { success: true, chunks, items: chunks, meta: { fallback: 'keyword-v1' } }
    }
  })
  .register({
    name: 'knowledge.feedback', version: '2.0.0', permission: 'user', description: '提交匿名化知识检索反馈', timeoutMs: 3000, idempotent: false,
    inputSchema: { type: 'object', properties: { query: { type: 'string', maxLength: 500 }, traceId: { type: 'string', maxLength: 100 }, chunkIds: { type: 'array', maxItems: 10, items: { type: 'string', maxLength: 100 } }, helpful: { type: 'boolean' }, reason: { type: 'string', maxLength: 80 }, configVersion: { type: 'string', maxLength: 100 } } },
    handler: async (input) => {
      const response = await cloud.callFunction({ name: 'knowledge', data: { action: 'retrievalFeedback', ...input } })
      return response && response.result || {}
    }
  })
  .register({
    name: 'route.current', version: '2.0.0', permission: 'user', description: '读取当前导览路线状态', timeoutMs: 1000,
    inputSchema: { type: 'object', properties: { routeId: { type: 'string', maxLength: 100 }, routeName: { type: 'string', maxLength: 200 }, currentSpotId: { type: 'string', maxLength: 100 }, completedSpotIds: { type: 'array' } } },
    handler: async (input) => ({ routeId: input.routeId || '', routeName: input.routeName || '', currentSpotId: input.currentSpotId || '', completedSpotIds: Array.isArray(input.completedSpotIds) ? input.completedSpotIds.slice(0, 50) : [] })
  })
  .register({
    name: 'route.recommend', version: '2.0.0', permission: 'user', description: '按游客类型推荐灵山导览路线', timeoutMs: 1000,
    inputSchema: { type: 'object', properties: { role: { type: 'string', maxLength: 30 }, availableHours: { type: 'number', minimum: 1, maximum: 12 } } },
    handler: async (input) => {
      const role = String(input.role || 'visitor')
      const routeId = role === 'senior' || Number(input.availableHours || 4) <= 3 ? 'ls-route-family' : (role === 'student' || role === 'team' || role === 'party' ? 'ls-route-culture' : 'ls-route-classic')
      const names = { 'ls-route-family': '亲子轻松互动线', 'ls-route-culture': '历史文化深度线', 'ls-route-classic': '灵山经典必游线' }
      return { routeId, routeName: names[routeId], reason: routeId === 'ls-route-family' ? '减少连续步行并优先安排室内与互动点位' : routeId === 'ls-route-culture' ? '适合深入了解建筑、造像与文化脉络' : '覆盖灵山核心景点，适合首次到访' }
    }
  })
  .register({
    name: 'weather.get', version: '2.0.0', permission: 'user', description: '查询景区当前天气和出行建议', timeoutMs: 5000, cacheTtlSeconds: 600,
    inputSchema: { type: 'object', required: ['latitude', 'longitude'], properties: { latitude: { type: 'number', minimum: -90, maximum: 90 }, longitude: { type: 'number', minimum: -180, maximum: 180 } } },
    handler: async (input) => {
      const response = await cloud.callFunction({ name: 'integrations', data: { action: 'weather', ...input } })
      return response && response.result || {}
    }
  })
  .register({
    name: 'places.search', version: '2.0.0', permission: 'user', description: '查询景区周边地点', timeoutMs: 6000, cacheTtlSeconds: 300,
    inputSchema: { type: 'object', required: ['latitude', 'longitude'], properties: { latitude: { type: 'number', minimum: -90, maximum: 90 }, longitude: { type: 'number', minimum: -180, maximum: 180 }, keyword: { type: 'string', maxLength: 100 }, radius: { type: 'integer', minimum: 100, maximum: 10000 } } },
    handler: async (input) => {
      const response = await cloud.callFunction({ name: 'integrations', data: { action: 'nearby', ...input } })
      return response && response.result || {}
    }
  })
  .register({ name: 'service.nearby', version: '2.0.0', permission: 'user', description: '查询附近便民服务', timeoutMs: 6000, cacheTtlSeconds: 300, inputSchema: { type: 'object', required: ['latitude', 'longitude'], properties: { latitude: { type: 'number', minimum: -90, maximum: 90 }, longitude: { type: 'number', minimum: -180, maximum: 180 }, keyword: { type: 'string', maxLength: 100 } } }, handler: async (input) => {
    const response = await cloud.callFunction({ name: 'integrations', data: { action: 'nearby', keyword: input.keyword || '游客服务', ...input } })
    return response && response.result || {}
  } })
  .register({ name: 'booking.list', version: '2.0.0', permission: 'user', description: '查询当前用户的服务意向', timeoutMs: 3000, inputSchema: { type: 'object', properties: { limit: { type: 'integer', minimum: 1, maximum: 50 } } }, handler: async (input, context) => {
    const result = await db.collection('bookings').where({ userId: context.userId }).orderBy('updatedAt', 'desc').limit(Math.min(50, Number(input.limit) || 50)).get()
    return { items: result.data || [] }
  } })
  .register({ name: 'booking.create', version: '2.0.0', permission: 'user', description: '保存当前用户的服务意向', timeoutMs: 3000, idempotent: true, inputSchema: { type: 'object', required: ['itemId'], properties: { itemId: { type: 'string', minLength: 1, maxLength: 100 }, itemType: { type: 'string', maxLength: 30 }, itemName: { type: 'string', maxLength: 200 }, note: { type: 'string', maxLength: 500 } } }, handler: async (input, context) => db.runTransaction(async (transaction) => {
    const itemId = String(input.itemId || '').slice(0, 100)
    if (!itemId) { const error = new Error('缺少地点信息'); error.code = 'BOOKING_ITEM_REQUIRED'; error.retryable = false; throw error }
    const bookings = transaction.collection('bookings')
    const existing = await bookings.where({ userId: context.userId, itemId, status: 'draft' }).limit(1).get()
    if (existing.data && existing.data.length) return { success: true, bookingId: existing.data[0]._id, status: 'draft', alreadySaved: true }
    const now = Date.now()
    const result = await bookings.add({ data: {
      userId: context.userId,
      itemId,
      itemType: String(input.itemType || '').slice(0, 30),
      itemName: String(input.itemName || '').slice(0, 200),
      status: 'draft',
      note: String(input.note || '').slice(0, 500),
      createdAt: now,
      updatedAt: now
    } })
    return { success: true, bookingId: result._id, status: 'draft' }
  }) })
  .register({ name: 'booking.remove', version: '2.0.0', permission: 'user', description: '移除当前用户的服务意向', timeoutMs: 3000, idempotent: true, inputSchema: { type: 'object', required: ['bookingId'], properties: { bookingId: { type: 'string', minLength: 1, maxLength: 100 } } }, handler: async (input, context) => {
    const id = String(input.bookingId || '')
    const found = await db.collection('bookings').doc(id).get()
    if (!found.data || found.data.userId !== context.userId) { const error = new Error('记录不存在或无权操作'); error.code = 'BOOKING_NOT_FOUND'; throw error }
    await db.collection('bookings').doc(id).remove()
    return { success: true }
  } })
  .registerResource({
    uri: 'knowledge://documents/wuxi-lingshan-scenic-area', name: '灵山知识文档目录', description: '可检索知识文档的版本与索引状态',
    version: '2.0.0', permission: 'user', timeoutMs: 3000,
    reader: async () => {
      const result = await db.collection('knowledge_documents').where({ villageId: 'wuxi-lingshan-scenic-area' }).orderBy('updatedAt', 'desc').limit(100).get()
      return { documents: (result.data || []).filter(item => !knowledgeAccessReason(item)).map((item) => ({ id: item._id, title: item.title, version: item.version, status: item.status, chunkCount: item.chunkCount || 0, indexedChunkCount: item.indexedChunkCount || 0, updatedAt: item.updatedAt })) }
    }
  })
  .registerResource({
    uri: 'knowledge://jobs/recent', name: '最近知识处理任务', description: '管理员查看知识入库任务进度',
    version: '2.0.0', permission: 'admin', timeoutMs: 3000,
    reader: async () => {
      const result = await db.collection('knowledge_jobs').orderBy('updatedAt', 'desc').limit(20).get()
      return { jobs: (result.data || []).map((item) => ({ id: item._id, documentId: item.documentId, stage: item.stage, status: item.status, processedChunks: item.processedChunks || 0, totalChunks: item.totalChunks || 0, updatedAt: item.updatedAt })) }
    }
  })

function getDayKey(timestamp) {
  const date = new Date(Number(timestamp) || Date.now())
  const pad = (value) => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

function buildDailyTrend(logs, feedback, now = Date.now()) {
  const days = []
  for (let offset = 6; offset >= 0; offset -= 1) {
    const date = new Date(now - offset * DAY_MS)
    const key = getDayKey(date.getTime())
    const dayLogs = logs.filter((item) => getDayKey(item.createdAt) === key)
    const dayFeedback = feedback.filter((item) => getDayKey(item.createdAt) === key)
    const validLatencyLogs = dayLogs.filter((item) => Number(item.latencyMs || 0) > 0)
    const avgLatencyMs = validLatencyLogs.length
      ? round(validLatencyLogs.reduce((sum, item) => sum + Number(item.latencyMs), 0) / validLatencyLogs.length)
      : 0
    const satisfaction = dayFeedback.length
      ? round(dayFeedback.reduce((sum, item) => sum + Number(item.score || 0), 0) / dayFeedback.length, 1)
      : 0
    days.push({ key, label: `${date.getMonth() + 1}/${date.getDate()}`, count: dayLogs.length, avgLatencyMs, satisfaction })
  }
  return days
}

async function getReviewSummary(placeId) {
  const result = await db.collection('reviews').where(_.or([{ placeId }, { itemId: placeId }])).limit(100).get()
  const reviews = (result.data || []).filter((review) => review.status !== 'hidden')
  const rating = reviews.length
    ? Math.round(reviews.reduce((sum, review) => sum + Number(review.rating || 0), 0) / reviews.length * 10) / 10
    : 0
  return { rating, reviewCount: reviews.length }
}

exports.main = async (event) => {
  const { action = 'list', category, villageId, page = 1, pageSize = 10, keyword, itemId } = event

  try {
    if (action === 'health') return { success: true, service: 'discover', build: 'discover-deps-20261024' }

    if (action === 'orchestrateJourney') {
      return journeyFlowService.orchestrate(event)
    }

    if (action === 'toolDescribe') return { success: true, protocol: 'jingyu-tools/1.0', tools: toolRegistry.describe() }
    if (action === 'toolInvoke') {
      const wxContext = cloud.getWXContext()
      return toolRegistry.invoke(event.request || {}, toolContext(wxContext.OPENID))
    }
    if (action === 'mcp') {
      const wxContext = cloud.getWXContext()
      const request = event.request || {}
      const baseContext = toolContext(wxContext.OPENID)
      return toolRegistry.handle(request, { ...baseContext, traceId: request.context && request.context.traceId || '' })
    }

    if (action === 'adminProbe') {
      const wxContext = cloud.getWXContext()
      return { isAdmin: isAdmin(wxContext.OPENID), userScopeId: anonymousUserId(wxContext.OPENID) }
    }

    if (action === 'operationsDemo') {
      return { error: 'local_demo_only', message: '运营演示数据仅在客户端本地生成。' }
    }

    if (action === 'trackDiscoverEvent') {
      const wxContext = cloud.getWXContext()
      const eventType = String(event.eventType || '').trim()
      if (!DISCOVER_EVENT_TYPES.has(eventType)) return { error: 'discover_event_type_invalid' }
      const payload = event.payload && typeof event.payload === 'object' ? event.payload : {}
      const safePayload = {
        placeId: String(payload.placeId || '').slice(0, 120),
        category: String(payload.category || '').slice(0, 40),
        viewMode: String(payload.viewMode || '').slice(0, 20),
        sourceType: String(payload.sourceType || '').slice(0, 40),
        filter: String(payload.filter || '').slice(0, 40),
        hasLocation: Boolean(payload.hasLocation)
      }
      await db.collection('discover_events').add({ data: {
        eventType,
        payload: safePayload,
        anonymousUserId: anonymousUserId(wxContext.OPENID),
        villageId: String(event.villageId || 'wuxi-lingshan-scenic-area').slice(0, 100),
        clientAt: Number(event.clientAt) || 0,
        createdAt: Date.now()
      } })
      return { success: true }
    }

    if (action === 'trackInteraction') {
      const wxContext = cloud.getWXContext()
      const question = String(event.question || '').trim().slice(0, 500)
      if (!question) return { error: 'question_required' }
      const positiveWords = /喜欢|满意|不错|很好|方便|清楚|有帮助/
      const negativeWords = /不满|失望|太慢|错误|没用|拥挤|找不到|听不清/
      const sentiment = negativeWords.test(question) ? 'negative' : positiveWords.test(question) ? 'positive' : 'neutral'
      const category = ['guide', 'service', 'study', 'chat'].includes(String(event.category || '')) ? String(event.category) : 'general'
      const sourceCount = Math.max(0, Math.min(10, Number(event.sourceCount) || 0))
      const latencyMs = Math.max(0, Number(event.latencyMs) || 0)
      await db.collection('interaction_logs').add({ data: {
        anonymousUserId: anonymousUserId(wxContext.OPENID), villageId: String(event.villageId || '').slice(0, 100),
        question, category, sentiment,
        entry: normalizeInteractionEntry(event.entry),
        flowStage: classifyInteractionStage(question, category),
        hasKnowledgeSource: sourceCount > 0,
        sourceCount,
        responseStatus: latencyMs > 5000 ? 'slow' : 'success',
        latencyMs, timing: event.timing || null, asrTiming: event.asrTiming || null, createdAt: Date.now()
      } })
      return { success: true, sentiment }
    }

    if (action === 'trackVoiceTiming') {
      const wxContext = cloud.getWXContext()
      const timing = event.timing || {}
      await db.collection('voice_timing_logs').add({ data: {
        anonymousUserId: anonymousUserId(wxContext.OPENID), villageId: String(event.villageId || '').slice(0, 100),
        asrMs: Math.max(0, Number(timing.asrMs) || 0), llmMs: Math.max(0, Number(timing.llmMs) || 0),
        ttsMs: Math.max(0, Number(timing.ttsMs) || 0), downloadMs: Math.max(0, Number(timing.downloadMs) || 0),
        firstFrameMs: Math.max(0, Number(timing.firstFrameMs) || 0), totalMs: Math.max(0, Number(timing.totalMs) || 0), createdAt: Date.now()
      } })
      return { success: true }
    }

    if (action === 'retrieveKnowledge') {
      const chunks = await retrieveKnowledgeChunks(event)
      return { success: true, chunks }
    }

    if (action === 'testKeywordSearch') {
      const startedAt = Date.now()
      const query = String(event.query || '').trim().slice(0, 500)
      if (!query) return { error: 'query_required', results: [], timing: 0 }
      const villageId = String(event.villageId || 'wuxi-lingshan-scenic-area')
      const result = await db.collection('knowledge_chunks').where({ villageId, active: _.neq(false) }).limit(500).get()
      const chunks = result.data || []
      const normalized = query.toLowerCase().replace(/\s+/g, '')
      const terms = new Set()
      if (normalized.length >= 2) terms.add(normalized)
      for (let size = Math.min(4, normalized.length); size >= 2; size -= 1) {
        for (let i = 0; i <= normalized.length - size; i++) terms.add(normalized.slice(i, i + size))
      }
      const scored = chunks.map((chunk) => {
        const haystack = `${chunk.title || ''} ${chunk.headingPath || ''} ${chunk.content || ''} ${(chunk.keywords || []).toString()}`.toLowerCase().replace(/\s+/g, '')
        let score = 0
        terms.forEach((term) => { if (haystack.includes(term)) score += term.length * term.length })
        if (haystack.includes(normalized)) score += 24
        return { ...chunk, score, embedding: undefined }
      }).filter((item) => item.score > 0)
        .sort((a, b) => b.score - a.score)
        .slice(0, 10)
        .map((item) => ({ ...item, matchReasons: ['关键词匹配'] }))
      return { success: true, results: scored, timing: Date.now() - startedAt }
    }

    if (action === 'listKnowledgeDocuments') {
      const villageId = String(event.villageId || 'wuxi-lingshan-scenic-area').slice(0, 100)
      const result = await db.collection('knowledge_documents').where({ villageId }).orderBy('updatedAt', 'desc').limit(50).get()
      const canSeeDemo = isAdmin(cloud.getWXContext().OPENID)
      const visibleDocuments = (result.data || []).filter(document => canSeeDemo || !knowledgeAccessReason(document))
      const documents = await Promise.all(visibleDocuments.map(async (document) => {
        const chunks = await db.collection('knowledge_chunks').where({ documentId: document._id }).limit(200).get()
        const items = chunks.data || []
        return {
          _id: document._id,
          title: document.title,
          version: document.version,
          status: document.status,
          updatedAt: document.updatedAt,
          createdAt: document.createdAt,
          chunkCount: items.length,
          indexedChunkCount: items.filter((item) => item.indexStatus === 'indexed').length
        }
      }))
      return { success: true, documents }
    }

    if (action === 'indexKnowledgeChunks') {
      const wxContext = cloud.getWXContext()
      if (!isAdmin(wxContext.OPENID)) return { error: 'admin_required' }
      const documentId = String(event.documentId || '').trim()
      const suppliedChunks = Array.isArray(event.chunks) ? event.chunks.slice(0, 200) : []
      const chunks = suppliedChunks.length
        ? suppliedChunks
        : chunkDocument({ title: event.title, content: event.content, spotId: event.spotId, sectionPath: event.sectionPath })
      if (!documentId || !chunks.length) return { error: 'chunks_required' }
      const now = Date.now()
      const villageId = String(event.villageId || 'wuxi-lingshan-scenic-area')
      const version = String(event.version || '1.0')
      const normalized = chunks.map((item, index) => {
        const content = String(item.content || '').slice(0, 6000)
        const hash = String(item.contentHash || contentHash([event.title, item.sectionPath, item.spotId, content].filter(Boolean).join('\n')))
        return {
          documentId, villageId, spotId: String(item.spotId || ''), title: String(item.title || event.title || '').slice(0, 200),
          sectionPath: String(item.sectionPath || '').slice(0, 300), content, embeddingText: String(item.embeddingText || content).slice(0, 7000),
          contentHash: hash, chunkerVersion: String(item.chunkerVersion || 'semantic-v1'), source: String(item.source || event.title || '').slice(0, 300),
          page: Number(item.page || 0), version, embeddingStatus: 'unavailable', indexStatus: 'pending', chunkIndex: Number(item.chunkIndex ?? index),
          visibility: ['public', 'internal', 'admin'].includes(String(event.visibility || '').toLowerCase()) ? String(event.visibility).toLowerCase() : 'public',
          accessScope: Array.isArray(event.accessScope) ? event.accessScope.map(String).slice(0, 10) : ['public'],
          validFrom: Number(event.validFrom) || now, validUntil: Number(event.validUntil) || 0,
          active: false, verificationStatus: 'pending', verifiedAt: 0, createdAt: now, updatedAt: now
        }
      })
      let inserted = 0
      const failures = []
      for (const batch of createBatches(normalized, 20)) {
        const results = await mapWithConcurrency(batch, async (data) => {
          const existing = await db.collection('knowledge_chunks').where({ documentId, contentHash: data.contentHash, version }).limit(1).get()
          if (existing.data && existing.data.length) return { skipped: true }
          await db.collection('knowledge_chunks').add({ data: { ...data, indexStatus: 'indexed', updatedAt: Date.now() } })
          return { inserted: true }
        }, 3)
        results.forEach((result) => {
          if (result.status === 'fulfilled' && result.value && result.value.inserted) inserted += 1
          if (result.status === 'rejected') failures.push(String(result.reason && result.reason.message || result.reason))
        })
      }
      const status = failures.length ? 'partial_indexed' : 'indexed'
      await db.collection('knowledge_documents').doc(documentId).update({ data: { status, ingestionStatus: failures.length ? 'failed_index' : 'ready', activeVersion: false, verificationStatus: 'pending', verifiedAt: 0, chunkCount: normalized.length, indexedChunkCount: inserted, indexedAt: now, updatedAt: now, lastError: failures[0] || '' } })
      const jobs = await db.collection('ingestion_jobs').where({ documentId }).limit(1).get()
      if (jobs.data && jobs.data[0]) {
        await db.collection('ingestion_jobs').doc(jobs.data[0]._id).update({ data: { status: failures.length ? 'failed_index' : 'ready', stage: failures.length ? 'indexing' : 'ready', checkpoint: normalized.length, lastError: failures[0] || '', updatedAt: Date.now() } })
      }
      return { success: !failures.length, documentId, chunkCount: normalized.length, inserted, skipped: normalized.length - inserted - failures.length, failures, status }
    }

    if (action === 'adminDashboard') {
      const wxContext = cloud.getWXContext()
      const canManage = isAdmin(wxContext.OPENID)
      const now = Date.now()
      const periodDays = Number(event.periodDays) === 30 ? 30 : 7
      const since = now - periodDays * DAY_MS
      const previousSince = now - periodDays * 2 * DAY_MS
      const dataWarnings = []
      const [
        logsResult,
        feedbackResult,
        documentsResult,
        placeCountResult,
        reviewCountResult,
        bookingCountResult,
        reviewsResult,
        logCountResult,
        previousLogCountResult
      ] = await Promise.all([
        readDashboardSource('游客服务记录', () => db.collection('interaction_logs').where({ createdAt: _.gte(since) }).limit(500).get(), { data: [] }, dataWarnings),
        readDashboardSource('游客反馈', () => db.collection('visitor_feedback').where({ createdAt: _.gte(since) }).limit(500).get(), { data: [] }, dataWarnings),
        readDashboardSource('知识资料', () => db.collection('knowledge_documents').orderBy('updatedAt', 'desc').limit(50).get(), { data: [] }, dataWarnings),
        readDashboardSource('景区点位', () => db.collection('discover_items').count(), { total: 0 }, dataWarnings),
        readDashboardSource('游客评价', () => db.collection('reviews').count(), { total: 0 }, dataWarnings),
        readDashboardSource('预约记录', () => db.collection('bookings').where({ status: 'draft' }).count(), { total: 0 }, dataWarnings),
        readDashboardSource('游客评价', () => db.collection('reviews').where({ createdAt: _.gte(since) }).limit(500).get(), { data: [] }, dataWarnings),
        readDashboardSource('游客服务记录', () => db.collection('interaction_logs').where({ createdAt: _.gte(since) }).count(), { total: 0 }, dataWarnings),
        readDashboardSource('游客服务记录', () => db.collection('interaction_logs').where(_.and([
          { createdAt: _.gte(previousSince) },
          { createdAt: _.lt(since) }
        ])).count(), { total: 0 }, dataWarnings)
      ])
      const [simEventsResult, simReviewsResult] = await Promise.all([
        readDashboardSource('演示服务记录', () => db.collection('sim_events').where({ simulated: true, createdAt: _.gte(previousSince) }).limit(5000).get(), { data: [] }, dataWarnings),
        readDashboardSource('演示游客评价', () => db.collection('sim_reviews').where({ simulated: true, createdAt: _.gte(since) }).limit(5000).get(), { data: [] }, dataWarnings)
      ])
      const serviceActions = new Set(['question', 'voice_input', 'route_query', 'nearby_search', 'service_lookup', 'tts_play'])
      const simulatedEvents = (simEventsResult.value.data || []).filter((item) => serviceActions.has(item.action)).map((item) => ({
        ...item,
        entry: item.page,
        anonymousUserId: `sim:${item.userId}`,
        experienceData: true
      }))
      const recordedLogs = (logsResult.value.data || []).concat(simulatedEvents.filter((item) => item.createdAt >= since))
      const feedback = feedbackResult.value.data || []
      const recordedReviews = (reviewsResult.value.data || []).concat(simReviewsResult.value.data || [])
      const demoFixtures = recordedLogs.length ? null : buildVisitorJourneyFixtures(now)
      const logs = demoFixtures ? demoFixtures.logs : recordedLogs
      const reviews = demoFixtures ? demoFixtures.reviews : recordedReviews
      const simulatedPreviousCount = simulatedEvents.filter((item) => item.createdAt < since).length
      const documents = documentsResult.value.data || []
      const experienceSampleCount = logs.filter((item) => item.experienceData === true || item.simulated === true).length
      let chunkStats
      try {
        chunkStats = await getDocumentChunkStats(db, documents)
      } catch (error) {
        console.warn('adminDashboard knowledge chunk stats unavailable:', error && error.message || error)
        dataWarnings.push('知识分块统计')
        chunkStats = {
          available: false,
          stats: documents.map((document) => ({ documentId: document._id, chunkCount: 0, indexedChunkCount: 0 }))
        }
      }
      const documentChunkStats = chunkStats.stats
      const analytics = buildAdminDashboardAnalytics({ logs, feedback, reviews, now, periodDays })
      const feedbackScores = feedback.map((item) => Number(item.score || 0)).filter((score) => score >= 1 && score <= 5)
      const reviewScores = reviews.filter((item) => item.status !== 'hidden').map((item) => Number(item.rating || 0)).filter((score) => score >= 1 && score <= 5)
      const satisfactionScores = feedbackScores.length ? feedbackScores : reviewScores
      const satisfaction = satisfactionScores.length
        ? round(satisfactionScores.reduce((sum, score) => sum + score, 0) / satisfactionScores.length, 1)
        : 0
      const sentiment = logs.reduce((result, item) => ({ ...result, [item.sentiment || 'neutral']: (result[item.sentiment || 'neutral'] || 0) + 1 }), { positive: 0, neutral: 0, negative: 0 })
      const validLatencyLogs = logs.filter((item) => Number(item.latencyMs || 0) > 0)
      const avgLatencyMs = validLatencyLogs.length
        ? round(validLatencyLogs.reduce((sum, item) => sum + Number(item.latencyMs), 0) / validLatencyLogs.length)
        : 0
      const under5sCount = validLatencyLogs.filter((item) => Number(item.latencyMs || 0) <= 5000).length
      const activeUsers = new Set(logs.map((item) => item.anonymousUserId).filter(Boolean)).size
      const negativeRate = logs.length ? round(sentiment.negative / logs.length * 100, 1) : 0
      const serviceCount = logs.length
      const previousServiceCount = (previousLogCountResult.value.total || 0) + simulatedPreviousCount
      const serviceChangeRate = previousServiceCount
        ? round((serviceCount - previousServiceCount) / previousServiceCount * 100, 1)
        : (serviceCount ? 100 : 0)
      const indexedKnowledgeCount = documents.filter((item) => ['indexed', 'published', 'ready'].includes(item.status)).length
      const pendingKnowledgeCount = documents.length - indexedKnowledgeCount
      const categoryCounts = logs.reduce((result, item) => {
        const key = String(item.category || 'general')
        result[key] = (result[key] || 0) + 1
        return result
      }, {})
      const suggestions = []
      const hotQuestions = buildHotDemandDistribution(logs)
      const topQuestion = hotQuestions[0]
      if (topQuestion && topQuestion.count >= 3) suggestions.push(`高频问题“${topQuestion.name}”已出现 ${topQuestion.count} 次，建议补充对应路线或点位说明。`)
      if (negativeRate >= 20) suggestions.push('负面咨询占比较高，优先复核最近负面记录及对应回答。')
      if (avgLatencyMs > 5000) suggestions.push('平均响应时间偏长，建议优化知识检索范围与智能服务响应流程。')
      if (pendingKnowledgeCount) suggestions.push(`有 ${pendingKnowledgeCount} 份知识文档待索引或复核。`)
      if (!suggestions.length) suggestions.push('当前服务指标平稳，建议继续补充演出、开放与无障碍信息的时效校验。')
      return {
        canManage,
        dataMode: demoFixtures ? 'demo' : 'live',
        dataModeLabel: demoFixtures ? '演示样本' : '云端运营数据',
        dataModeNote: demoFixtures ? demoFixtures.dataModeNote : `统计近 ${periodDays} 天的运营记录`,
        generatedAt: now,
        dataWarnings: [...new Set(dataWarnings)],
        dataComplete: dataWarnings.length === 0,
        periodDays,
        serviceCount,
        analyticsSampleSize: logs.length,
        experienceSampleCount,
        serviceChangeRate,
        satisfaction,
        sentiment,
        avgLatencyMs,
        responseUnder5sRate: validLatencyLogs.length ? round(under5sCount / validLatencyLogs.length * 100, 1) : 0,
        activeUsers,
        negativeRate,
        hotQuestions,
        dailyTrend: analytics.dailyTrend,
        categoryDistribution: Object.entries(categoryCounts).sort((a, b) => b[1] - a[1]).map(([name, count]) => ({ name, count })),
        entryDistribution: analytics.entryDistribution,
        latencyDistribution: analytics.latencyDistribution,
        knowledgeCoverageDistribution: analytics.knowledgeCoverageDistribution,
        reviewAnalytics: analytics.reviewAnalytics,
        feedbackCount: analytics.feedbackCount,
        feedbackStatusDistribution: analytics.feedbackStatusDistribution,
        documents: documents.map((document) => ({ ...document, ...(documentChunkStats.find((item) => item.documentId === document._id) || { chunkCount: 0, indexedChunkCount: 0 }) })),
        knowledgeChunkStatsAvailable: chunkStats.available,
        indexedKnowledgeCount,
        pendingKnowledgeCount,
        builtinKnowledgeCount: 6,
        cloudDocumentCount: documents.length,
        placeCount: placeCountResult.value.total || 0,
        reviewCount: reviewCountResult.value.total || 0,
        bookingCount: bookingCountResult.value.total || 0,
        suggestions,
        pendingTasks: suggestions.map((text, index) => ({
          id: `live-suggestion-${index + 1}`,
          tone: index === 0 && negativeRate >= 20 ? 'warn' : 'info',
          title: `运营建议 ${index + 1}`,
          detail: text,
          action: pendingKnowledgeCount ? 'knowledge' : 'overview'
        })),
        alertItems: [
          ...(negativeRate >= 20 ? [{ id: 'negative-rate', tone: 'warn', title: '负面咨询比例偏高', detail: `最近 ${periodDays} 天负面咨询占比 ${negativeRate}%` }] : []),
          ...(pendingKnowledgeCount ? [{ id: 'knowledge-pending', tone: 'info', title: '知识文档待处理', detail: `${pendingKnowledgeCount} 份文档待索引或复核` }] : []),
          ...(avgLatencyMs > 5000 ? [{ id: 'latency-slow', tone: 'warn', title: '平均响应超过目标', detail: `当前平均响应 ${avgLatencyMs}ms，目标为 5000ms 内` }] : [])
        ],
        qualityEvidence: {
          responseTargetMs: 5000,
          responseUnder5sRate: validLatencyLogs.length ? round(under5sCount / validLatencyLogs.length * 100, 1) : 0,
          accuracyTarget: 90,
          accuracyStatus: '持续监测',
          migrationDestinations: 0,
          privacyMode: '匿名哈希',
          evidenceNote: `近 ${periodDays} 天有效样本 ${logs.length} 条；动态信息以景区当日公告为准。`,
          metricNotes: {
            latency: 'interaction_logs.latencyMs，统计有效延迟记录',
            accuracy: '当前仅展示目标值，准确率来自离线评测与反馈复核',
            sample: `近 ${periodDays} 天 ${logs.length} 条交互记录`
          }
        }
      }
    }

    if (action === 'adminUpdateReview') {
      const wxContext = cloud.getWXContext()
      if (!isAdmin(wxContext.OPENID)) return { error: 'admin_required' }
      const reviewId = String(event.reviewId || '').trim()
      const status = ['published', 'hidden'].includes(event.status) ? event.status : ''
      if (!reviewId || !status) return { error: 'review_status_required' }
      await db.collection('reviews').doc(reviewId).update({ data: { status, updatedAt: Date.now(), moderatedBy: wxContext.OPENID } })
      await recordAdminAudit({ action: 'review_status_update', entityType: 'review', entityId: reviewId, status, detail: `评论状态更新为 ${status}`, openid: wxContext.OPENID })
      return { success: true, reviewId, status }
    }

    if (action === 'adminAgentRuns') {
      const wxContext = cloud.getWXContext()
      if (!isAdmin(wxContext.OPENID)) return { error: 'admin_required' }
      const traceId = String(event.traceId || '').trim().slice(0, 120)
      const limit = Math.max(1, Math.min(30, Number(event.limit) || 10))
      const query = traceId ? db.collection('agent_runs').where({ traceId }) : db.collection('agent_runs')
      const runsResult = await query.orderBy('createdAt', 'desc').limit(limit).get()
      const runs = (runsResult.data || []).map((run) => ({
        _id: run._id,
        traceId: run.traceId || '',
        requestId: run.requestId || '',
        intent: run.intent || 'knowledge',
        graphVersion: run.graphVersion || 'dag-v1',
        stateVersion: run.stateVersion || 'shared-state-v1',
        agents: Array.isArray(run.agents) ? run.agents : [],
        nodes: Array.isArray(run.nodes) ? run.nodes : [],
        completed: Array.isArray(run.completed) ? run.completed : [],
        failed: Array.isArray(run.failed) ? run.failed : [],
        inputSummary: String(run.inputSummary || '').slice(0, 800),
        outputSummary: String(run.outputSummary || '').slice(0, 1000),
        durationMs: Number(run.durationMs || 0),
        model: run.model || '',
        tokenUsage: run.tokenUsage || null,
        createdAt: Number(run.createdAt || 0)
      }))
      return { canManage: true, generatedAt: Date.now(), runs }
    }

    if (action === 'registerKnowledgeDocument') {
      const wxContext = cloud.getWXContext()
      if (!isAdmin(wxContext.OPENID)) return { error: 'admin_required' }
      const document = {
        title: String(event.title || '').trim().slice(0, 200), fileID: String(event.fileID || '').slice(0, 500),
        villageId: String(event.villageId || 'wuxi-lingshan-scenic-area').slice(0, 100), status: 'pending_index',
        version: String(event.version || '1.0').slice(0, 30), fileType: String(event.fileType || '').slice(0, 20), fileSize: Math.max(0, Number(event.fileSize || 0)),
        visibility: ['public', 'internal', 'admin'].includes(String(event.visibility || '').toLowerCase()) ? String(event.visibility).toLowerCase() : 'public',
        accessScope: Array.isArray(event.accessScope) ? event.accessScope.map(String).slice(0, 10) : ['public'],
        validFrom: Number(event.validFrom) || Date.now(), validUntil: Number(event.validUntil) || 0, verificationStatus: 'pending',
        ingestionStatus: 'uploaded', activeVersion: '', updatedAt: Date.now(), updatedBy: wxContext.OPENID
      }
      if (!document.title || !document.fileID) return { error: 'document_required' }
      const result = await db.collection('knowledge_documents').add({ data: { ...document, createdAt: Date.now() } })
      const job = await db.collection('ingestion_jobs').add({ data: {
        documentId: result._id, villageId: document.villageId, version: document.version, status: 'uploaded',
        stage: 'extracting', attempt: 0, maxAttempts: 3, nextRetryAt: 0, leaseUntil: 0, checkpoint: 0,
        createdAt: Date.now(), updatedAt: Date.now(), lastError: ''
      } })
      await recordAdminAudit({ action: 'knowledge_document_register', entityType: 'knowledge_document', entityId: result._id, status: 'created', detail: document.title, openid: wxContext.OPENID })
      return { success: true, documentId: result._id, jobId: job._id, status: 'uploaded' }
    }
    if (action === 'placeDetail' && itemId) {
      const summary = await getReviewSummary(String(itemId))
      const reviews = await db.collection('reviews')
        .where(_.or([{ placeId: String(itemId) }, { itemId: String(itemId) }]))
        .orderBy('createdAt', 'desc')
        .limit(20)
        .get()
      return { placeId: String(itemId), ...summary, reviews: (reviews.data || []).filter((review) => review.status !== 'hidden') }
    }

    if (action === 'submitReview') {
      const wxContext = cloud.getWXContext()
      const reviewItemId = String(event.itemId || '').trim().slice(0, 120)
      const rating = Math.round(Number(event.rating || 0))
      const content = String(event.content || '').trim().slice(0, 300)
      const clientReviewId = String(event.clientReviewId || '').trim().slice(0, 100)
      if (!reviewItemId || rating < 1 || rating > 5 || content.length < 2) return { error: 'review_required' }
      if (clientReviewId) {
        const existing = await db.collection('reviews').where({ anonymousUserId: anonymousUserId(wxContext.OPENID), clientReviewId }).limit(1).get()
        if (existing.data && existing.data.length) return { success: true, reviewId: existing.data[0]._id, alreadySubmitted: true }
      }
      const review = {
        itemId: reviewItemId,
        placeId: reviewItemId,
        placeName: String(event.placeName || '').trim().slice(0, 120),
        rating,
        content,
        anonymousUserId: anonymousUserId(wxContext.OPENID),
        clientReviewId,
        status: 'published',
        createdAt: Date.now(),
        updatedAt: Date.now()
      }
      const result = await db.collection('reviews').add({ data: review })
      return { success: true, reviewId: result._id }
    }

    // ---- 列表查询 ----
    if (action === 'list') {
      let query = {}
      if (category && category !== 'all') query.category = category
      if (villageId) query.villageId = String(villageId).slice(0, 100)
      if (keyword) query.title = db.Regexp({ regexp: keyword, options: 'i' })

      const countResult = await db.collection('discover_items').where(query).count()
      const total = countResult.total

      const list = await db.collection('discover_items')
        .where(query)
        .orderBy('rating', 'desc')
        .skip((page - 1) * pageSize)
        .limit(pageSize)
        .get()

      // 批量查询每条的评论摘要
      const itemsWithStats = await Promise.all(list.data.map(async (item) => {
        const reviewCount = await db.collection('reviews')
          .where({ itemId: item._id })
          .count()
        const topReviews = await db.collection('reviews')
          .where({ itemId: item._id })
          .orderBy('createdAt', 'desc')
          .limit(3)
          .get()
        return {
          ...item,
          reviewCount: reviewCount.total,
          topReviews: topReviews.data
        }
      }))

      return { items: itemsWithStats, total, page, pageSize }
    }

    // ---- 详情查询 ----
    if (action === 'detail' && itemId) {
      const item = await db.collection('discover_items').doc(itemId).get()
      const reviews = await db.collection('reviews')
        .where({ itemId })
        .orderBy('createdAt', 'desc')
        .limit(20)
        .get()
      return { item: item.data, reviews: reviews.data }
    }

    if (action === 'saveProfile') {
      const wxContext = cloud.getWXContext()
      const profile = {
        userId: wxContext.OPENID,
        updatedAt: Date.now(),
        travelParty: String(event.travelParty || '').slice(0, 50),
        budget: String(event.budget || '').slice(0, 50),
        foodPreference: String(event.foodPreference || '').slice(0, 100),
        stayPreference: String(event.stayPreference || '').slice(0, 100),
        travelPurpose: String(event.travelPurpose || '').slice(0, 100)
      }
      const existing = await db.collection('user_profiles').where({ userId: wxContext.OPENID }).limit(1).get()
      if (existing.data.length) {
        await db.collection('user_profiles').doc(existing.data[0]._id).update({ data: profile })
        return { success: true, profileId: existing.data[0]._id }
      }
      const result = await db.collection('user_profiles').add({ data: profile })
      return { success: true, profileId: result._id }
    }

    if (action === 'createBookingDraft') {
      const wxContext = cloud.getWXContext()
      const response = await toolRegistry.invoke({ protocol: 'jingyu-tools/1.0', requestId: `booking-${Date.now()}`, tool: 'booking.create', input: event }, toolContext(wxContext.OPENID))
      return response.ok ? response.result : { error: response.error.code, message: response.error.message }
    }

    if (action === 'listMyBookings') {
      const wxContext = cloud.getWXContext()
      const result = await db.collection('bookings')
        .where({ userId: wxContext.OPENID })
        .orderBy('updatedAt', 'desc')
        .limit(50)
        .get()
      return { items: result.data || [] }
    }

    if (action === 'removeMyBooking') {
      const wxContext = cloud.getWXContext()
      return toolRegistry.invoke({ protocol: 'jingyu-tools/1.0', requestId: `booking-${Date.now()}`, tool: 'booking.remove', input: { bookingId: event.bookingId } }, toolContext(wxContext.OPENID))
    }

    return { error: 'unknown_action' }
  } catch (err) {
    console.error('discover error:', err)
    return { error: 'discover_failed', message: err.message }
  }
}
