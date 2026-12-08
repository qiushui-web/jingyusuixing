const https = require('https')

const keepAliveAgent = new https.Agent({ keepAlive: true, maxSockets: 8, maxFreeSockets: 4, timeout: 30000 })

function wait(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds))
}

function createSiliconflowGateway(options = {}) {
  const apiKey = String(options.apiKey || process.env.SILICONFLOW_API_KEY || '')
  const baseUrl = String(options.baseUrl || process.env.SILICONFLOW_BASE_URL || 'https://api.siliconflow.cn/v1').replace(/\/+$/, '')

  async function request(path, body, runtime = {}) {
    if (!apiKey) throw Object.assign(new Error('SILICONFLOW_API_KEY_not_configured'), { code: 'MODEL_NOT_CONFIGURED', retryable: false })
    const timeoutMs = Math.max(3000, Math.min(20000, Number(runtime.timeoutMs) || 8000))
    const maxRetries = Math.max(0, Math.min(3, Number(runtime.maxRetries) || 0))
    let lastError = null
    for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
      try {
        const startedAt = Date.now()
        const response = await new Promise((resolve, reject) => {
          const target = new URL(`${baseUrl}${path}`)
          const payload = Buffer.from(JSON.stringify(body || {}))
          const req = https.request({
            protocol: target.protocol,
            hostname: target.hostname,
            port: target.port || 443,
            path: `${target.pathname}${target.search}`,
            method: 'POST',
            agent: keepAliveAgent,
            headers: { Accept: 'application/json', Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json', 'Content-Length': payload.length },
            timeout: timeoutMs
          }, (res) => {
            const chunks = []
            res.on('data', (chunk) => chunks.push(chunk))
            res.on('end', () => {
              const text = Buffer.concat(chunks).toString('utf8')
              let data = null
              try { data = text ? JSON.parse(text) : null } catch (error) { data = { message: text.slice(0, 500) } }
              const statusCode = res.statusCode || 0
              if (statusCode < 200 || statusCode >= 300) {
                const error = new Error(data && (data.message || data.error && data.error.message) || `siliconflow_http_${statusCode}`)
                error.code = statusCode === 429 ? 'MODEL_RATE_LIMITED' : statusCode >= 500 ? 'MODEL_UPSTREAM_FAILED' : 'MODEL_REQUEST_REJECTED'
                error.statusCode = statusCode
                error.retryable = statusCode === 429 || statusCode >= 500
                return reject(error)
              }
              resolve({ data, durationMs: Date.now() - startedAt })
            })
          })
          req.on('error', (error) => { error.retryable = true; reject(error) })
          req.on('timeout', () => req.destroy(Object.assign(new Error('siliconflow_timeout'), { code: 'MODEL_TIMEOUT', retryable: true })))
          req.write(payload)
          req.end()
        })
        return { ...response, attempts: attempt + 1 }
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
    async chat({ model, messages, temperature = 0.55, maxTokens = 900, timeoutMs = 8000, maxRetries = 2, json = false } = {}) {
      const result = await request('/chat/completions', {
        model, messages, temperature, max_tokens: maxTokens,
        ...(json ? { response_format: { type: 'json_object' } } : {})
      }, { timeoutMs, maxRetries })
      const message = result.data && result.data.choices && result.data.choices[0] && result.data.choices[0].message
      return { content: String(message && message.content || ''), usage: result.data && result.data.usage || null, meta: { durationMs: result.durationMs, attempts: result.attempts } }
    }
  }
}

module.exports = { createSiliconflowGateway }
