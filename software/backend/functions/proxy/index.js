const cloud = require('../../cloud.cjs')
const performanceMetrics = require('../../performance-metrics.cjs')
const https = require('https')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { EdgeTTS } = require('node-edge-tts')
const { planAgentTasks, runAgents, createSharedState, AGENT_VERSIONS, summarize } = require('./lib/agent-orchestrator')
const { createSiliconflowGateway } = require('./lib/siliconflow-gateway')
const { selectKnowledgeContext } = require('./lib/knowledge-context')
const {
  UNKNOWN_REPLY, TEMPORARY_REPLY, spokenStyle, buildGuideSystemPrompt,
  promptVersion, interpretGuideQuestion, resolveGuideIntent, normalizeGuideJson, cleanGuideReply
} = require('./lib/dialogue-policy')
const { matchDailyConversation } = require('../knowledge/lib/daily-conversation')
const { normalizeOperationsMetrics, buildOperationsAnalysisMessages, parseOperationsAnalysis } = require('./lib/operations-insights')
const { classifyOperationsAnalysisError } = require('./lib/operations-analysis-error')
const windowsSpeech = require('../../windows-speech.cjs')

cloud.init()
const db = cloud.database()

const siliconflowApiKey = process.env.SILICONFLOW_API_KEY || ''
const siliconflowChatApiUrl = process.env.SILICONFLOW_CHAT_API_URL || 'https://api.siliconflow.cn/v1/chat/completions'
const siliconflowChatModel = process.env.SILICONFLOW_CHAT_MODEL || 'Qwen/Qwen2.5-7B-Instruct'
const siliconflowVisionModel = process.env.SILICONFLOW_VISION_MODEL || 'Qwen/Qwen2.5-VL-72B-Instruct'
const siliconflowAsrApiUrl = process.env.SILICONFLOW_ASR_API_URL || 'https://api.siliconflow.cn/v1/audio/transcriptions'
const siliconflowAsrModel = process.env.SILICONFLOW_ASR_MODEL || 'FunAudioLLM/SenseVoiceSmall'
const siliconflowTtsApiUrl = process.env.SILICONFLOW_TTS_API_URL || 'https://api.siliconflow.cn/v1/audio/speech'
const siliconflowTtsModel = process.env.SILICONFLOW_TTS_MODEL || 'FunAudioLLM/CosyVoice2-0.5B'
const siliconflowTtsVoice = process.env.SILICONFLOW_TTS_VOICE || `${siliconflowTtsModel}:anna`
const siliconflowGateway = createSiliconflowGateway({ apiKey: siliconflowApiKey })
const adminOpenids = new Set(String(process.env.ADMIN_OPENIDS || '').split(',').map((item) => item.trim()).filter(Boolean))
const proxyBuildId = 'siliconflow-tts-cosyvoice-20261128'
const defaultTtsProvider = 'siliconflow-tts'
const configuredTtsProviderOrder = (process.env.TTS_PROVIDER_ORDER || 'siliconflow-tts,edge-tts')
  .split(',')
  .map((item) => item.trim().toLowerCase())
  .filter(Boolean)
const edgeTtsDefaultVoice = process.env.EDGE_TTS_DEFAULT_VOICE || 'zh-CN-XiaoxiaoNeural'
const edgeVoiceAliases = {
  'standard-female': 'zh-CN-XiaoxiaoNeural',
  xiaoxiao: 'zh-CN-XiaoxiaoNeural',
  'warm-guide': 'zh-CN-XiaoyiNeural',
  'steady-male': 'zh-CN-YunxiNeural',
  'story-male': 'zh-CN-YunjianNeural',
  'clear-female': 'zh-CN-XiaohanNeural',
  'shaanxi-female': 'zh-CN-shaanxi-XiaoniNeural',
  'northeast-female': 'zh-CN-liaoning-XiaobeiNeural',
  'sichuan-style': 'zh-CN-XiaoyiNeural'
}
const siliconflowVoiceAliases = {
  'standard-female': `${siliconflowTtsModel}:anna`,
  'warm-guide': `${siliconflowTtsModel}:bella`,
  'steady-male': `${siliconflowTtsModel}:alex`,
  'story-male': `${siliconflowTtsModel}:david`,
  'clear-female': `${siliconflowTtsModel}:claire`,
  'shaanxi-female': `${siliconflowTtsModel}:anna`,
  'northeast-female': `${siliconflowTtsModel}:bella`,
  'sichuan-style': `${siliconflowTtsModel}:bella`
}

function resolveEdgeVoice(voice) {
  const selected = String(voice || '').trim()
  return edgeVoiceAliases[selected] || (selected.startsWith('zh-') ? selected : edgeTtsDefaultVoice)
}

function normalizeEdgeRate(speed) {
  const value = Number(speed)
  if (!Number.isFinite(value) || value <= 0 || value === 1) return 'default'
  return `${value > 1 ? '+' : ''}${Math.round((value - 1) * 100)}%`
}

function wait(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds))
}

async function ttsWithEdge(payload = {}) {
  const text = String(payload.text || '').trim()
  if (!text) throw new Error('edge_tts_text_required')
  const requestedVoice = resolveEdgeVoice(payload.voice)
  const voiceCandidates = [requestedVoice, edgeTtsDefaultVoice]
    .filter((voice, index, list) => voice && list.indexOf(voice) === index)
  let lastError = null
  for (const voice of voiceCandidates) {
    const outputPath = path.join(os.tmpdir(), `jingyu-edge-${Date.now()}-${Math.random().toString(36).slice(2)}.mp3`)
    try {
      for (let attempt = 0; attempt < 2; attempt += 1) {
        try {
          const tts = new EdgeTTS({ voice, lang: 'zh-CN', outputFormat: 'audio-24khz-48kbitrate-mono-mp3', rate: normalizeEdgeRate(payload.speed), timeout: 30000 })
          await tts.ttsPromise(text.slice(0, 1000), outputPath)
          const buffer = fs.readFileSync(outputPath)
          if (!buffer.length) throw new Error('edge_tts_empty_audio')
          return {
            audioBase64: buffer.toString('base64'),
            ext: 'mp3',
            provider: 'edge-tts',
            model: 'edge-tts',
            voice,
            requestedVoice,
            fallbackUsed: voice !== requestedVoice,
            delivery: 'base64'
          }
        } catch (error) {
          lastError = error
          console.warn('edge_tts_attempt_failed', {
            attempt: attempt + 1, voice, code: error && error.code || '',
            name: error && error.name || '',
            causes: Array.isArray(error && error.errors) ? error.errors.map(cause => ({ code: cause.code || '', syscall: cause.syscall || '' })) : []
          })
          if (attempt === 0) await wait(120)
        }
      }
    } finally {
      fs.rmSync(outputPath, { force: true })
    }
  }
  throw lastError || new Error('edge_tts_all_voices_failed')
}

async function ttsWithSiliconflow(payload = {}) {
  if (!siliconflowApiKey) throw new Error('SILICONFLOW_API_KEY_not_configured')
  const text = String(payload.text || '').trim()
  if (!text) throw new Error('siliconflow_tts_text_required')
  const requestedVoice = String(payload.voice || '').trim()
  const voice = siliconflowVoiceAliases[requestedVoice] || siliconflowTtsVoice
  const responseFormat = String(payload.responseFormat || 'mp3').toLowerCase() === 'wav' ? 'wav' : 'mp3'
  const response = await request(siliconflowTtsApiUrl, {
    headers: { Authorization: `Bearer ${siliconflowApiKey}` },
    body: {
      model: siliconflowTtsModel,
      input: text.slice(0, 1000),
      voice,
      response_format: responseFormat,
      speed: Math.max(0.5, Math.min(2, Number(payload.speed) || 1))
    }
  }, true)
  if (response.statusCode < 200 || response.statusCode >= 300 || !response.buffer.length) {
    const detail = response.data && (response.data.message || response.data.error && response.data.error.message)
    throw new Error(detail || `siliconflow_tts_http_${response.statusCode}`)
  }
  return {
    audioBase64: response.buffer.toString('base64'),
    ext: responseFormat,
    provider: 'siliconflow-tts',
    model: siliconflowTtsModel,
    voice,
    requestedVoice,
    delivery: 'base64'
  }
}

function request(url, options = {}, binary = false) {
  return new Promise((resolve, reject) => {
    const target = new URL(url)
    const body = options.body === undefined ? null : Buffer.from(JSON.stringify(options.body))
    const req = https.request({
      hostname: target.hostname,
      port: target.port || 443,
      path: target.pathname + target.search,
      method: options.method || 'POST',
      headers: {
        Accept: binary ? 'audio/mpeg, application/json' : 'application/json',
        ...(body ? { 'Content-Type': 'application/json', 'Content-Length': body.length } : {}),
        ...(options.headers || {})
      },
      timeout: 45000
    }, (res) => {
      const chunks = []
      res.on('data', (chunk) => chunks.push(chunk))
      res.on('end', () => {
        const buffer = Buffer.concat(chunks)
        if (binary) {
          const contentType = res.headers['content-type'] || ''
          let data = null
          if (contentType.includes('application/json')) {
            try { data = JSON.parse(buffer.toString('utf8')) } catch (error) {}
          }
          resolve({ statusCode: res.statusCode || 0, contentType, buffer, data })
          return
        }
        const text = buffer.toString('utf8')
        let data = text
        try { data = text ? JSON.parse(text) : null } catch (error) {}
        resolve({ statusCode: res.statusCode || 0, data })
      })
    })
    req.on('error', reject)
    req.on('timeout', () => req.destroy(new Error('upstream_timeout')))
    if (body) req.write(body)
    req.end()
  })
}

function requestMultipart(url, fields = {}, file = {}) {
  return new Promise((resolve, reject) => {
    const target = new URL(url)
    const boundary = `----jingyusuixing-${Date.now().toString(16)}`
    const parts = []
    Object.keys(fields).forEach((key) => {
      parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${key}"\r\n\r\n${String(fields[key])}\r\n`))
    })
    parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${file.name || 'audio.mp3'}"\r\nContent-Type: ${file.type || 'audio/mpeg'}\r\n\r\n`))
    parts.push(file.buffer)
    parts.push(Buffer.from(`\r\n--${boundary}--\r\n`))
    const body = Buffer.concat(parts)
    const req = https.request({
      hostname: target.hostname,
      port: target.port || 443,
      path: target.pathname + target.search,
      method: 'POST',
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${siliconflowApiKey}`,
        'Content-Type': `multipart/form-data; boundary=${boundary}`,
        'Content-Length': body.length
      },
      timeout: 45000
    }, (res) => {
      const chunks = []
      res.on('data', (chunk) => chunks.push(chunk))
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8')
        let data = text
        try { data = text ? JSON.parse(text) : null } catch (error) {}
        resolve({ statusCode: res.statusCode || 0, data })
      })
    })
    req.on('error', reject)
    req.on('timeout', () => req.destroy(new Error('upstream_timeout')))
    req.write(body)
    req.end()
  })
}

function fallbackReply(message) {
  const temporary = /演出|场次|今天|现在|开放|闭园|票价|营业/.test(message)
  return {
    reply: temporary ? TEMPORARY_REPLY : UNKNOWN_REPLY,
    action: { type: 'none', label: '仅回答，不跳转' },
    scene: 'qa',
    autoRunAction: false,
    no_api_key: !siliconflowApiKey,
    fallback: true
  }
}

function logAgentRun(data = {}) {
  return db.collection('agent_runs').add({ data: {
    traceId: data.traceId || '',
    requestId: data.requestId || '',
    intent: data.intent || '',
    graphVersion: 'dag-v1',
    stateVersion: 'shared-state-v1',
    agents: data.agents || [],
    nodes: data.nodes || [],
    completed: data.completed || [],
    failed: data.failed || [],
    inputSummary: summarize(data.inputSummary || '', 1200),
    outputSummary: summarize(data.outputSummary || '', 1600),
    durationMs: Number(data.durationMs || 0),
    model: data.model || '',
    tokenUsage: data.tokenUsage || null,
    createdAt: Date.now()
  } }).catch(() => {})
}

async function getPublishedRuntimeControls() {
  try {
    const result = await db.collection('ai_runtime_configs').where({ status: 'published' }).orderBy('publishedAt', 'desc').limit(1).get()
    const config = result.data && result.data[0] && result.data[0].config || {}
    return {
      agentConcurrency: Math.max(1, Math.min(3, Number(config.agentConcurrency) || 3)),
      // Keep this boundary aligned with the model gateway and the model-center
      // control (3-20s). The 5s SLA is measured separately, not enforced by
      // silently overriding the administrator's published value.
      requestTimeoutMs: Math.max(3000, Math.min(20000, Number(config.requestTimeoutMs) || 3000)),
      maxRetries: Math.max(0, Math.min(3, Number(config.maxRetries) || 2)),
      temperature: Number.isFinite(Number(config.temperature)) ? Number(config.temperature) : 0.55,
      maxTokens: Math.max(256, Math.min(1600, Number(config.maxTokens) || 900)),
      chatModel: String(config.chatModel || ''),
      verifyModel: String(config.verifyModel || config.chatModel || ''),
      verifierEnabled: config.verifierEnabled !== false
    }
  } catch (error) {
    return { agentConcurrency: 3, requestTimeoutMs: 3000, maxRetries: 2, temperature: 0.55, maxTokens: 900, chatModel: '', verifyModel: '', verifierEnabled: true }
  }
}

function parseModelJson(content, message) {
  const parsed = normalizeGuideJson(content)
  const reply = cleanGuideReply(parsed?.reply)
  if (!reply) return fallbackReply(message)
  return { ...parsed, reply }
}

const { guideBoundary, groundedReply, focusedAdvice, missesRouteEvidence, hasUnsupportedQuotation, assumesUnknownOrigin } = require('./lib/answer-grounding')
async function chat(payload = {}) {
  const chatStartedAt = Date.now()
  const message = String(payload.message || '').trim()
  const context = payload.context || {}
  if (!message) throw new Error('message_required')
  if (message.length > 2000) throw new Error('message_too_long')
  const interpreted = interpretGuideQuestion(message, context)
  const { query, previousReply, clarification } = interpreted
  if (clarification) {
    performanceMetrics.recordDuration('assistant.chat.clarification', Date.now() - chatStartedAt)
    return { reply: clarification, scene: 'qa', sources: [], autoRunAction: false, action: { type: 'none' } }
  }
  const matchedDaily = matchDailyConversation(message, previousReply)
  const intent = resolveGuideIntent(interpreted.intent, matchedDaily)
  const daily = matchedDaily && !siliconflowApiKey ? matchedDaily : null
  if (daily) {
    performanceMetrics.recordDuration('assistant.chat.offline_smalltalk', Date.now() - chatStartedAt)
    return {
      reply: daily.reply, action: { type: 'none', label: '仅回答，不跳转' },
      scene: 'smalltalk', autoRunAction: false, sources: [],
      orchestration: { intent: 'smalltalk', agents: [] },
      timing: { retrievalMs: 0, llmMs: 0, totalMs: Date.now() - chatStartedAt }
    }
  }
  if (!siliconflowApiKey) {
    performanceMetrics.recordDuration('assistant.chat.offline_fallback', Date.now() - chatStartedAt)
    return fallbackReply(query)
  }
  const village = context.villageName || context.village || '无锡灵山圣境'
  const agentNames = planAgentTasks({ intent, message })
  const orchestrationConfig = await getPublishedRuntimeControls()
  const handlers = {
    knowledge: async () => {
      try {
        const response = await cloud.callFunction({ name: 'knowledge', data: { action: 'retrieve', query, villageId: context.villageId, spotId: context.spotId, requesterRole: 'visitor', topK: 10 } })
        const result = response && response.result || {}
        if (result.success) return result
      } catch (error) {
        console.warn('knowledge v2 unavailable', error.message || error)
      }
      const legacy = await cloud.callFunction({ name: 'discover', data: { action: 'retrieveKnowledge', query, villageId: context.villageId, spotId: context.spotId, requesterRole: 'visitor', topK: 10 } })
      const chunks = legacy && legacy.result && legacy.result.chunks || []
      return { success: true, chunks, items: chunks, meta: { fallback: 'keyword-v1' } }
    },
    journey: async () => ({
      role: context.role || context.selectedRole || 'visitor',
      routeId: context.routeId || context.activeRouteId || '',
      routeName: context.routeName || '',
      currentSpotId: context.spotId || context.currentSpotId || '',
      currentSpotName: context.currentSpotName || '',
      completedSpotIds: Array.isArray(context.completedSpotIds) ? context.completedSpotIds.slice(0, 20) : []
    }),
    service: async () => ({
      weather: context.weather || null,
      nearbyPlaces: Array.isArray(context.nearbyPlaces) ? context.nearbyPlaces.slice(0, 5) : [],
      location: context.location || null
    })
  }
  const orchestrationStartedAt = Date.now()
  const sharedState = createSharedState({ message, context, intent, traceId: context.traceId })
  const orchestration = await runAgents(agentNames, handlers, {
    state: sharedState,
    message,
    context,
    intent,
    traceId: context.traceId,
    concurrency: orchestrationConfig.agentConcurrency,
    timeoutMs: orchestrationConfig.requestTimeoutMs
  })
  const knowledgeAgent = orchestration.completed.find((item) => item.name === 'knowledge')
  let knowledgeResult = knowledgeAgent?.result || {}
  if (agentNames.includes('knowledge')) {
    const local = await cloud.callFunction({ name: 'knowledge', data: {
      action: 'retrieve', query, villageId: context.villageId, spotId: context.spotId,
      topK: 10, lexicalOnly: true
    } })
    if (local.result?.success) {
      const lexical = local.result.items || []
      const targeted = focusedAdvice(query, lexical)
      const ordered = [targeted, lexical[0], ...(knowledgeResult.items || []), ...lexical].filter(Boolean)
      knowledgeResult = { ...local.result, ...knowledgeResult,
        items: [...new Map(ordered.map(item => [item._id, item])).values()] }
    }
  }
  const contextSelection = selectKnowledgeContext(knowledgeResult.items || knowledgeResult.chunks || [], {
    maxItems: 5,
    maxPerDocument: 2,
    maxChars: 5600
  })
  const knowledgeSources = contextSelection.items
  const runtime = { ...orchestrationConfig, ...(knowledgeResult.meta && knowledgeResult.meta.runtime || {}) }
  const agentEvidence = orchestration.completed.filter((item) => item.name !== 'knowledge').reduce((result, item) => ({ ...result, [item.name]: item.result }), {})
  const advice = focusedAdvice(query, knowledgeSources)
  const routeEvidence = advice || (intent === 'route' || intent === 'route_weather'
    ? knowledgeSources.find(item => item.topic === 'route' && item.documentId?.startsWith('visitor-library:'))
    : null)
  const boundary = guideBoundary(query, context, knowledgeSources) || (advice?.topic === 'service' && advice.content)
  if (boundary || (agentNames.includes('knowledge') && !knowledgeSources.length)) {
    return { reply: boundary || '这个细节我还不能确认。', sources: advice ? [{ chunkId: advice._id, title: advice.title, source: advice.source, section: advice.headingPath, excerpt: advice.content }] : [], scene: 'qa',
      action: { type: 'none' }, autoRunAction: false, answerMode: '服务端导览',
      verifierStatus: 'guarded', timing: { llmMs: 0, totalMs: Date.now() - chatStartedAt } }
  }
  const knowledgeContext = advice ? advice.content : contextSelection.context
  const system = buildGuideSystemPrompt({ message, village, context, knowledgeContext, agentEvidence, intent, resolvedQuestion: query !== message ? query : '' })
  const llmStartedAt = Date.now()
  let generated
  try {
    generated = await siliconflowGateway.chat({
      model: payload.model || runtime.chatModel || siliconflowChatModel,
      temperature: Number.isFinite(Number(runtime.temperature)) ? Number(runtime.temperature) : 0.55,
      maxTokens: Number(runtime.maxTokens) || 900,
      json: true,
      timeoutMs: Number(runtime.requestTimeoutMs) || 8000,
      maxRetries: Number(runtime.maxRetries) || 2,
      messages: [{ role: 'system', content: system }, { role: 'user', content: message }]
    })
  } catch (error) {
    console.warn('chat model unavailable', error.message || error)
    performanceMetrics.recordDuration('assistant.chat.model_failure_fallback', Date.now() - chatStartedAt)
    if (routeEvidence) return { reply: routeEvidence.content, answerMode: '服务端导览', scene: 'qa', sources: [{ title: routeEvidence.title, chunkId: routeEvidence._id }], verifierStatus: 'evidence_fallback' }
    return { ...fallbackReply(query), sources: knowledgeSources.map((item) => ({ title: item.title, source: item.source, section: item.headingPath || item.sectionPath, page: item.page, score: item.rerankScore || item.score, chunkId: item._id })), orchestration: { intent, agents: agentNames, contextSelection: contextSelection.stats, completed: orchestration.completed.map((item) => ({ name: item.name, durationMs: item.durationMs })), failed: orchestration.failed }, timing: { retrievalMs: llmStartedAt - chatStartedAt, llmMs: Date.now() - llmStartedAt, totalMs: Date.now() - chatStartedAt } }
  }
  const parsed = parseModelJson(generated.content, query)
  if (parsed.fallback && routeEvidence) return { reply: routeEvidence.content, answerMode: '服务端导览', scene: 'qa',
    sources: [{ title: routeEvidence.title, chunkId: routeEvidence._id }], verifierStatus: 'evidence_fallback' }
  const llmFinishedAt = Date.now()
  let verifierStatus = 'skipped'
  let verifierMs = 0
  let verifierFailure = null
  if (!parsed.fallback && runtime.verifierEnabled && knowledgeSources.length && intent !== 'smalltalk') {
    const verifierStartedAt = Date.now()
    try {
      const verification = await siliconflowGateway.chat({
        model: runtime.verifyModel || runtime.chatModel || siliconflowChatModel,
        temperature: 0,
        maxTokens: 300,
        json: true,
        timeoutMs: Number(runtime.requestTimeoutMs) || 5000,
        maxRetries: Number(runtime.maxRetries) || 1,
        messages: [
          { role: 'system', content: '逐条核对数量、单位、题字、位置、通行条件、开放与时间。有资料不等于支持每个细节。删去附加猜测、重复路线、无关推荐和不必要字数描述。优先满足游客体力、时间及安全求助。用户提供的经历、主观表达、比喻和创作文案无需景区文献佐证。只输出JSON：{"supported":true,"revisedReply":""}。如有无依据事实，将supported设为false，并在revisedReply中给出删去无依据内容后的自然回答。' + spokenStyle },
          { role: 'user', content: JSON.stringify({ question: query, answer: parsed.reply, sources: advice ? [advice.content] : knowledgeSources.map((item) => item.content || '').slice(0, 5), liveContext: agentEvidence }) }
        ]
      })
      const checked = normalizeGuideJson(verification.content)
      if (typeof checked?.supported !== 'boolean') throw new Error('verifier_response_invalid')
      if (checked.supported === false) parsed.reply = cleanGuideReply(checked.revisedReply) || fallbackReply(query).reply
      verifierStatus = checked.supported === false ? 'revised' : 'supported'
    } catch (error) {
      verifierStatus = error.code || 'unavailable'
      parsed.reply = routeEvidence?.content || groundedReply(query, knowledgeSources)
      verifierFailure = { name: 'verifier', version: AGENT_VERSIONS.verifier, code: verifierStatus, message: String(error.message || error).slice(0, 240) }
    }
    verifierMs = Date.now() - verifierStartedAt
  }
  if (!parsed.fallback && knowledgeSources.length && intent !== 'smalltalk') {
    const evidence = (advice ? [advice.content] : knowledgeSources.map(item => item.content)).join(' ').replace(/\s/g, '')
    const quantities = parsed.reply.match(/\d+(?:\.\d+)?\s*(?:吨|米|级|元|分钟|小时|年|月)/g) || []
    const wrongCount = /[“‘「]([^”’」]+)[”’」]([一二三四五六七八九])个?(?:大字|字)/g
    if (hasUnsupportedQuotation(parsed.reply, advice ? [advice] : knowledgeSources) ||
        quantities.some(value => !new RegExp('(?<![0-9.])' + value.replace(/\s/g, '').replace('.', '\\.')).test(evidence)) ||
        Array.from(parsed.reply.matchAll(wrongCount)).some(match => Array.from(match[1]).length !== '零一二三四五六七八九'.indexOf(match[2]))) {
      parsed.reply = routeEvidence?.content || groundedReply(query, knowledgeSources)
      verifierStatus = 'evidence_fallback'
    }
  }
  const supportedAdvice = advice || knowledgeSources.find(item => item.topic === 'route' && /路线|行程|慢慢逛/.test(query))
  const missingOrigin = !context.location && !context.currentSpotName && !/(?:我在|我现在在|我们在|从.+出发)/.test(query)
  const assumesOrigin = assumesUnknownOrigin(parsed.reply)
  if (supportedAdvice && (missingOrigin && assumesOrigin || missesRouteEvidence(parsed.reply, advice))) {
    parsed.reply = supportedAdvice.content
    verifierStatus = 'evidence_fallback'
  }
  const timing = { retrievalMs: Math.max(0, llmStartedAt - chatStartedAt), orchestrationMs: Math.max(0, llmStartedAt - orchestrationStartedAt), llmMs: Math.max(0, llmFinishedAt - llmStartedAt), verifierMs, totalMs: Math.max(0, Date.now() - chatStartedAt) }
  performanceMetrics.recordDuration('assistant.chat.total', timing.totalMs)
  performanceMetrics.recordDuration('assistant.chat.model', timing.llmMs)
  if (timing.verifierMs) performanceMetrics.recordDuration('assistant.chat.verifier', timing.verifierMs)
  const executionNodes = orchestration.nodes.concat([
    { name: 'answer', version: AGENT_VERSIONS.answer, dependsOn: agentNames.slice(), status: 'completed' },
    ...(runtime.verifierEnabled && knowledgeSources.length && intent !== 'smalltalk'
      ? [{ name: 'verifier', version: AGENT_VERSIONS.verifier, dependsOn: ['answer', 'knowledge'], status: verifierStatus }]
      : [])
  ])
  const executionCompleted = orchestration.completed.map((item) => ({ name: item.name, version: item.version, dependsOn: item.dependsOn, durationMs: item.durationMs, inputSummary: item.inputSummary, outputSummary: item.outputSummary }))
  executionCompleted.push({ name: 'answer', version: AGENT_VERSIONS.answer, dependsOn: agentNames.slice(), durationMs: timing.llmMs, inputSummary: summarize({ message, sources: knowledgeSources.length }, 900), outputSummary: summarize({ reply: parsed.reply }, 1400) })
  if (runtime.verifierEnabled && knowledgeSources.length && intent !== 'smalltalk') {
    executionCompleted.push({ name: 'verifier', version: AGENT_VERSIONS.verifier, dependsOn: ['answer', 'knowledge'], durationMs: verifierMs, inputSummary: summarize({ answer: parsed.reply, sources: knowledgeSources.length }, 900), outputSummary: summarize({ status: verifierStatus }, 500) })
  }
  logAgentRun({
    traceId: context.traceId || '',
    requestId: context.requestId || '',
    intent,
    agents: agentNames,
    nodes: executionNodes,
    completed: executionCompleted,
    failed: orchestration.failed.concat(verifierFailure ? [verifierFailure] : []),
    inputSummary: { message, context: { villageId: context.villageId, spotId: context.spotId, routeId: context.routeId } },
    outputSummary: { reply: parsed.reply, sources: knowledgeSources.length, verifierStatus },
    durationMs: timing.totalMs,
    model: payload.model || runtime.chatModel || siliconflowChatModel,
    tokenUsage: generated.usage || null
  })
  db.collection('model_call_logs').add({ data: {
    task: 'guide_chat', promptVersion, evidenceIds: knowledgeSources.map(item => item._id), model: payload.model || runtime.chatModel || siliconflowChatModel,
    traceId: context.traceId || '', intent, agentCount: agentNames.length, sourceCount: knowledgeSources.length,
    durationMs: timing.llmMs, verifierMs: timing.verifierMs, verifierStatus, totalMs: timing.totalMs, usage: generated.usage || null, maxRetries: Number(runtime.maxRetries) || 2, requestTimeoutMs: Number(runtime.requestTimeoutMs) || 3000, createdAt: Date.now()
  } }).catch(() => {})
  return {
    ...parsed,
    sources: knowledgeSources.map((item) => ({ title: item.title, source: item.source, section: item.headingPath || item.sectionPath, page: item.page, score: item.rerankScore || item.score, chunkId: item._id, excerpt: String(item.content || '').slice(0, 220) })),
    orchestration: { intent, agents: agentNames, contextSelection: contextSelection.stats, nodes: executionNodes, completed: executionCompleted.map((item) => ({ name: item.name, version: item.version, durationMs: item.durationMs })), failed: orchestration.failed.concat(verifierFailure ? [verifierFailure] : []) },
    verifierStatus,
    timing
  }
}

async function vision(payload = {}) {
  if (!siliconflowApiKey) throw new Error('SILICONFLOW_API_KEY_not_configured')
  const imageUrl = String(payload.imageUrl || '').trim()
  if (!/^https:\/\//i.test(imageUrl)) throw new Error('secure_image_url_required')
  const prompt = String(payload.prompt || '请识别画面中的景观、建筑或服务设施，并给出简短导览提示。').trim().slice(0, 1000)
  const context = payload.context || {}
  const village = context.villageName || context.village || '无锡灵山圣境'
  const result = await request(siliconflowChatApiUrl, {
    headers: { Authorization: `Bearer ${siliconflowApiKey}` },
    body: {
      model: payload.model || siliconflowVisionModel,
      temperature: 0.2,
      messages: [
        { role: 'system', content: `你是景区智能导游助手“小景”。当前景区为${village}。只描述画面中可观察到的内容；无法确认具体点位时必须说明不确定，不得根据宗教造像外观推断个人身份或敏感属性。回答控制在120字内。${spokenStyle}` },
        { role: 'user', content: [{ type: 'image_url', image_url: { url: imageUrl } }, { type: 'text', text: prompt }] }
      ]
    }
  })
  if (result.statusCode < 200 || result.statusCode >= 300) throw new Error('vision_upstream_failed')
  const content = result.data && result.data.choices && result.data.choices[0] && result.data.choices[0].message
    ? String(result.data.choices[0].message.content || '').trim()
    : ''
  return { reply: content || '未能从当前画面确认景点，请调整拍摄角度后重试。', provider: 'siliconflow', model: payload.model || siliconflowVisionModel }
}

async function operationsAnalysis(payload = {}, openid = '') {
  if (!openid || !adminOpenids.has(openid)) return { error: 'admin_required', message: '仅管理员可生成运营分析。' }
  if (!siliconflowApiKey) return { error: 'model_not_configured', message: '运营分析模型暂未配置。' }
  const messages = buildOperationsAnalysisMessages(payload)
  const scope = normalizeOperationsMetrics(payload)
  const startedAt = Date.now()
  try {
    const generated = await siliconflowGateway.chat({
      model: siliconflowChatModel,
      messages,
      temperature: 0.2,
      maxTokens: 650,
      timeoutMs: 12000,
      maxRetries: 0
    })
    const analysis = parseOperationsAnalysis(generated.content)
    db.collection('model_call_logs').add({ data: {
      task: 'operations_analysis', model: siliconflowChatModel, section: scope.section,
      dataMode: scope.dataMode, periodDays: scope.periodDays,
      durationMs: Date.now() - startedAt, usage: generated.usage || null, createdAt: Date.now()
    } }).catch(() => {})
    return { success: true, analysis, dataMode: scope.dataMode, periodDays: scope.periodDays, generatedAt: Date.now() }
  } catch (error) {
    const failure = classifyOperationsAnalysisError(error)
    console.warn('operations analysis failed', {
      reason: failure.error,
      model: siliconflowChatModel,
      code: String(error && error.code || '').slice(0, 40),
      statusCode: Number(error && error.statusCode) || 0,
      durationMs: Date.now() - startedAt
    })
    return failure
  }
}

const ttsProviders = {
  'siliconflow-tts': ttsWithSiliconflow,
  'edge-tts': ttsWithEdge
}

const voiceMemoryCache = new Map()

function getTtsProviderOrder(payload = {}) {
  const requestedProvider = String(payload.provider || '').trim().toLowerCase()
  if (payload.strictProvider && requestedProvider && ttsProviders[requestedProvider]) return [requestedProvider]
  const primary = requestedProvider && requestedProvider !== 'auto' && requestedProvider !== 'edge-tts'
    ? requestedProvider
    : defaultTtsProvider
  return [primary].concat(configuredTtsProviderOrder)
    .filter((provider, index, list) => ttsProviders[provider] && list.indexOf(provider) === index)
}

async function tts(payload = {}) {
  const startedAt = Date.now()
  const text = String(payload.text || '').trim()
  if (!text) throw new Error('text_required')
  const useWindows = process.platform === 'win32' && !payload.strictProvider
  const onlineProviders = getTtsProviderOrder(payload)
  const providers = useWindows
    ? onlineProviders.concat('windows-system-voice')
    : onlineProviders
  const cacheKey = String(payload.cacheKey || '').trim()
  if (cacheKey && voiceMemoryCache.has(cacheKey)) {
    return { ...voiceMemoryCache.get(cacheKey), cacheHit: true, timing: { ttsMs: 0 } }
  }
  const failures = []
  for (const provider of providers) {
    try {
      const result = await (provider === 'windows-system-voice' ? windowsSpeech.synthesize(payload) : ttsProviders[provider](payload))
      const response = {
        ...result,
        timing: { ttsMs: Date.now() - startedAt },
        fallbackFrom: failures.map((item) => item.provider),
        attemptedProviders: failures.map((item) => item.provider).concat(provider)
      }
      if (cacheKey && response.audioBase64) {
        voiceMemoryCache.set(cacheKey, response)
        if (voiceMemoryCache.size > 100) voiceMemoryCache.delete(voiceMemoryCache.keys().next().value)
      }
      return response
    } catch (error) {
      failures.push({ provider, message: error.message || String(error) })
      console.warn(`TTS provider ${provider} failed`, error.message || error)
    }
  }
  throw new Error(`tts_all_providers_failed:${failures.map((item) => `${item.provider}:${item.message}`).join('|').slice(0, 500)}`)
}

async function asr(payload = {}) {
  const startedAt = Date.now()
  if (!siliconflowApiKey) throw new Error('SILICONFLOW_API_KEY_not_configured')
  const audioBase64 = String(payload.audioBase64 || '').replace(/^data:[^;]+;base64,/, '')
  if (!audioBase64) throw new Error('audio_required')
  const audioBuffer = Buffer.from(audioBase64, 'base64')
  if (!audioBuffer.length) throw new Error('audio_invalid')
  if (audioBuffer.length > 4 * 1024 * 1024) throw new Error('audio_too_large')
  const fileName = String(payload.fileName || 'audio.mp3').replace(/[^a-zA-Z0-9._-]/g, '') || 'audio.mp3'
  const extension = (fileName.split('.').pop() || 'mp3').toLowerCase()
  const mimeTypes = { mp3: 'audio/mpeg', wav: 'audio/wav', m4a: 'audio/mp4', aac: 'audio/aac', webm: 'audio/webm' }
  const result = await requestMultipart(siliconflowAsrApiUrl, {
    model: payload.model || siliconflowAsrModel
  }, {
    name: fileName,
    type: mimeTypes[extension] || 'application/octet-stream',
    buffer: audioBuffer
  })
  if (result.statusCode < 200 || result.statusCode >= 300) throw new Error('asr_upstream_failed')
  const text = result.data && (result.data.text || result.data.transcript || result.data.result)
  return { text: String(text || '').trim(), provider: 'siliconflow', model: payload.model || siliconflowAsrModel, timing: { asrMs: Date.now() - startedAt } }
}

exports.main = async (event = {}) => {
  const { action, payload = {} } = event
  const context = cloud.getWXContext()
  try {
    if (action === 'chat' || action === 'chat_stream') return { ...(await chat(payload)), openid: context.OPENID }
    if (action === 'operationsAnalysis') return await operationsAnalysis(payload, context.OPENID)
    if (action === 'vision') return { ...(await vision(payload)), openid: context.OPENID }
    if (action === 'tts') return { ...(await tts(payload)), openid: context.OPENID }
    if (action === 'ttsProbe') {
      const startedAt = Date.now()
      const result = await tts({ text: '小景语音探测正常。', voice: payload.voice || 'standard-female' })
      return { ok: true, provider: result.provider, voice: result.voice, bytes: Buffer.from(result.audioBase64 || '', 'base64').length, latencyMs: Date.now() - startedAt, proxyBuildId, openid: context.OPENID }
    }
    if (action === 'asr') return { ...(await asr(payload)), openid: context.OPENID }
    if (action === 'health') {
      const edgeTtsReady = typeof EdgeTTS === 'function'
      const ttsProviderOrder = configuredTtsProviderOrder.filter((provider) => Boolean(ttsProviders[provider]))
      const siliconflowTtsReady = Boolean(siliconflowApiKey)
      const ttsAvailable = siliconflowTtsReady || edgeTtsReady || process.platform === 'win32'
      const provider = siliconflowTtsReady ? 'siliconflow-tts' : (process.platform === 'win32' ? 'windows-system-voice' : 'edge-tts')
      return { status: 200, data: { ok: true, proxyBuildId, chatConfigured: Boolean(siliconflowApiKey), modelGateway: 'siliconflow', agentOrchestration: 'on-demand', visionConfigured: Boolean(siliconflowApiKey), ttsConfigured: ttsAvailable, ttsAvailable, asrConfigured: Boolean(siliconflowApiKey), provider, ttsProvider: provider, ttsProviderOrder: [provider, ...ttsProviderOrder].filter((item, index, list) => list.indexOf(item) === index), ttsFallbackProviders: ttsProviderOrder.filter((item) => item !== provider), edgeTtsReady, siliconflowTtsReady, ttsModel: provider === 'siliconflow-tts' ? siliconflowTtsModel : provider, ttsVoice: provider === 'siliconflow-tts' ? siliconflowTtsVoice : edgeTtsDefaultVoice, ttsApiUrl: provider === 'siliconflow-tts' ? new URL(siliconflowTtsApiUrl).host : 'api.msedgeservices.com', ttsDelivery: 'base64', visionModel: siliconflowVisionModel, asrModel: siliconflowAsrModel }, server: 'wechat-cloud-functions', openid: context.OPENID }
    }
    return { error: 'unknown_action', action }
  } catch (error) {
    console.error('proxy error', error)
    return { error: 'proxy_failed', message: error.message || String(error), action }
  }
}
