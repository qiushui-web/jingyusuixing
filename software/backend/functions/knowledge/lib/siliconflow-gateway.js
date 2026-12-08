const https = require('https')

const keepAliveAgent = new https.Agent({ keepAlive: true, maxSockets: 8, maxFreeSockets: 4, timeout: 30000 })

function wait(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds))
}

function classifyError(statusCode, data) {
  const error = new Error(data && (data.message || data.error && data.error.message) || `siliconflow_http_${statusCode}`)
  error.code = statusCode === 429 ? 'MODEL_RATE_LIMITED' : statusCode >= 500 ? 'MODEL_UPSTREAM_FAILED' : 'MODEL_REQUEST_REJECTED'
  error.statusCode = statusCode
  error.retryable = statusCode === 429 || statusCode >= 500
  return error
}

function requestJson(url, { apiKey, body, timeoutMs = 8000 } = {}) {
  return new Promise((resolve, reject) => {
    const target = new URL(url)
    const payload = Buffer.from(JSON.stringify(body || {}))
    const request = https.request({
      protocol: target.protocol,
      hostname: target.hostname,
      port: target.port || 443,
      path: `${target.pathname}${target.search}`,
      method: 'POST',
      agent: keepAliveAgent,
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
        'Content-Length': payload.length
      },
      timeout: timeoutMs
    }, (response) => {
      const chunks = []
      response.on('data', (chunk) => chunks.push(chunk))
      response.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8')
        let data = null
        try { data = text ? JSON.parse(text) : null } catch (error) { data = { message: text.slice(0, 500) } }
        const statusCode = response.statusCode || 0
        if (statusCode < 200 || statusCode >= 300) return reject(classifyError(statusCode, data))
        resolve({ data, statusCode })
      })
    })
    request.on('error', (error) => {
      error.code = error.code === 'ETIMEDOUT' ? 'MODEL_TIMEOUT' : (error.code || 'MODEL_NETWORK_ERROR')
      error.retryable = true
      reject(error)
    })
    request.on('timeout', () => {
      const error = new Error('siliconflow_timeout')
      error.code = 'MODEL_TIMEOUT'
      error.retryable = true
      request.destroy(error)
    })
    request.write(payload)
    request.end()
  })
}

function parseJsonContent(content) {
  const text = String(content || '').trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '')
  try { return JSON.parse(text) } catch (error) {}
  const match = text.match(/\{[\s\S]*\}|\[[\s\S]*\]/)
  if (!match) return null
  try { return JSON.parse(match[0]) } catch (error) { return null }
}

function createSiliconflowGateway(options = {}) {
  const apiKey = String(options.apiKey || process.env.SILICONFLOW_API_KEY || '')
  const baseUrl = String(options.baseUrl || process.env.SILICONFLOW_BASE_URL || 'https://api.siliconflow.cn/v1').replace(/\/+$/, '')

  async function execute(path, body, runtime = {}) {
    if (!apiKey) {
      const error = new Error('SILICONFLOW_API_KEY_not_configured')
      error.code = 'MODEL_NOT_CONFIGURED'
      error.retryable = false
      throw error
    }
    const maxRetries = Math.max(0, Math.min(3, Number(runtime.maxRetries) || 0))
    let lastError = null
    for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
      const startedAt = Date.now()
      try {
        const response = await requestJson(`${baseUrl}${path}`, { apiKey, body, timeoutMs: runtime.timeoutMs || 8000 })
        return { ...response, meta: { durationMs: Date.now() - startedAt, attempts: attempt + 1 } }
      } catch (error) {
        lastError = error
        if (!error.retryable || attempt >= maxRetries) break
        await wait(Math.min(1600, 250 * Math.pow(2, attempt)) + Math.floor(Math.random() * 120))
      }
    }
    throw lastError
  }

  return {
    configured: Boolean(apiKey),
    async chat({ model, messages, temperature = 0.4, maxTokens = 900, timeoutMs, maxRetries } = {}) {
      const response = await execute('/chat/completions', { model, messages, temperature, max_tokens: maxTokens }, { timeoutMs, maxRetries })
      const content = response.data && response.data.choices && response.data.choices[0] && response.data.choices[0].message
        ? response.data.choices[0].message.content
        : ''
      return { content: String(content || ''), usage: response.data && response.data.usage || null, meta: response.meta }
    },
    async embed({ model, inputs, timeoutMs, maxRetries } = {}) {
      const normalized = (Array.isArray(inputs) ? inputs : [inputs]).map((item) => String(item || '').slice(0, 8000))
      const response = await execute('/embeddings', { model, input: normalized, encoding_format: 'float' }, { timeoutMs, maxRetries })
      const vectors = (response.data && response.data.data || []).sort((a, b) => Number(a.index) - Number(b.index)).map((item) => item.embedding || [])
      return { vectors, usage: response.data && response.data.usage || null, meta: response.meta }
    },
    async rerank({ model, query, documents, topN, timeoutMs, maxRetries } = {}) {
      const response = await execute('/rerank', { model, query: String(query || ''), documents, top_n: topN, return_documents: false }, { timeoutMs, maxRetries })
      return { results: response.data && response.data.results || [], meta: response.meta }
    },
    async summarize({ model, chunks, temperature = 0.15, maxTokens = 900, timeoutMs, maxRetries } = {}) {
      const payload = chunks.map((content, index) => ({ index, content: String(content || '').slice(0, 1800) }))
      const messages = [
        { role: 'system', content: '你负责整理景区知识切片。仅依据输入内容，为每项输出简短摘要、2到8个关键词和可识别的景点名称。只输出JSON对象：{"items":[{"index":0,"summary":"","keywords":[],"entities":[]}]}。不得补充输入中不存在的事实。' },
        { role: 'user', content: JSON.stringify(payload) }
      ]
      const result = await this.chat({ model, messages, temperature, maxTokens, timeoutMs, maxRetries })
      const parsed = parseJsonContent(result.content)
      return { items: parsed && Array.isArray(parsed.items) ? parsed.items : [], usage: result.usage, meta: result.meta }
    }
  }
}

module.exports = { createSiliconflowGateway, parseJsonContent, classifyError }
