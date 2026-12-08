const { createServer } = require('node:http')
const { createHash, createHmac, randomBytes, timingSafeEqual } = require('node:crypto')
const fsSync = require('node:fs')
const fs = require('node:fs/promises')
const path = require('node:path')
const performanceMetrics = require('./performance-metrics.cjs')

const localEnvironmentFile = path.join(__dirname, '.local', 'service.env')
try {
  const entries = fsSync.readFileSync(localEnvironmentFile, 'utf8').split(/\r?\n/)
  entries.forEach((entry) => {
    const match = /^([A-Z_][A-Z0-9_]*)=(.*)$/.exec(entry.trim())
    if (match && process.env[match[1]] === undefined) {
      process.env[match[1]] = match[2].replace(/^(['"])(.*)\1$/, '$2')
    }
  })
} catch (error) {
  if (error.code !== 'ENOENT') throw error
}

const cloud = require('./cloud.cjs')

const port = Number(process.env.FINCLIP_PORT || 18967)
const adminToken = String(process.env.FINCLIP_ADMIN_TOKEN || '')
const serviceName = process.env.NODE_ENV === 'production' ? 'jingyu-scenic' : 'jingyu-scenic-local'
const publicActions = {
  collector: ['health'],
  discover: ['health', 'adminProbe', 'adminDashboard', 'orchestrateJourney', 'toolDescribe', 'toolInvoke', 'mcp', 'operationsDemo',
    'trackDiscoverEvent', 'trackInteraction', 'trackVoiceTiming', 'retrieveKnowledge', 'listKnowledgeDocuments',
    'placeDetail', 'submitReview', 'list', 'detail', 'saveProfile', 'createBookingDraft', 'listMyBookings', 'removeMyBooking'],
  integrations: ['nearby', 'walkingRoute', 'weather', 'placeDetail', 'health'],
  knowledge: ['readTopic', 'retrieve', 'retrieveKnowledge', 'retrievalFeedback', 'listDocuments', 'listKnowledgeDocuments', 'listWikiPages', 'readWikiPage', 'health'],
  notices: ['publicSnapshot', 'health'],
  proxy: ['chat', 'chat_stream', 'vision', 'tts', 'asr', 'health'],
  'scenic-map': ['resolveArea', 'fetchPois', 'walkingRoute', 'health']
}

function tokenMatch(received, expected) {
  if (!expected) return false
  const digest = value => createHash('sha256').update(String(value || '')).digest()
  return timingSafeEqual(digest(received), digest(expected))
}

async function readBody(request) {
  const chunks = []
  let size = 0
  for await (const chunk of request) {
    size += chunk.length
    if (size > 12 * 1024 * 1024) throw Object.assign(new Error('PAYLOAD_TOO_LARGE'), { status: 413 })
    chunks.push(chunk)
  }
  const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error('JSON_OBJECT_REQUIRED')
  return body
}

async function signingKey() {
  const filename = path.join(cloud.dataDirectory, 'session-key')
  try { await fs.writeFile(filename, randomBytes(32), { mode: 0o600, flag: 'wx' }) }
  catch (error) { if (error.code !== 'EEXIST') throw error }
  return fs.readFile(filename)
}

async function start() {
  process.env.ADMIN_OPENIDS = cloud.adminId
  await cloud.initialize()
  if (process.env.FINCLIP_SEED_DEMO !== 'false') {
    try {
      await cloud.run(cloud.adminId, 'sim-seed', { action: 'seed_all' })
      console.log('FinClip demo data ready: 100 visitors')
    } catch (error) {
      console.warn('FinClip demo data seed skipped:', error && error.message || error)
    }
  }
  const key = await signingKey()
  const sign = (id) => createHmac('sha256', key).update(id).digest('base64url')
  const server = createServer(async (request, response) => {
    const requestStartedAt = performance.now()
    const send = (code, result) => {
      response.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
      response.end(JSON.stringify(result))
      const pathname = new URL(request.url, 'http://127.0.0.1').pathname
      performanceMetrics.recordDuration(`http.${request.method}.${pathname}.${code}`, performance.now() - requestStartedAt)
    }
    try {
      const host = String(request.headers.host || '')
      if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/i.test(host)) return send(403, { error: 'LOCAL_HOST_REQUIRED' })
      const origin = request.headers.origin
      if (origin && !/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/i.test(origin)) {
        return send(403, { error: 'LOCAL_ORIGIN_REQUIRED' })
      }
      if (origin) {
        response.setHeader('access-control-allow-origin', origin)
        response.setHeader('access-control-allow-headers', 'content-type, x-jingyu-session, x-jingyu-admin')
        response.setHeader('access-control-allow-methods', 'POST, GET, OPTIONS')
      }
      if (request.method === 'OPTIONS') return send(204, {})
      const pathname = new URL(request.url, 'http://127.0.0.1').pathname
      if (request.method === 'GET' && pathname === '/health') return send(200, { ok: true, service: serviceName })
      if (request.method === 'GET' && pathname === '/metrics') {
        const administrator = tokenMatch(request.headers['x-jingyu-admin'], adminToken)
        return send(administrator ? 200 : 403, administrator ? performanceMetrics.snapshot() : { error: 'ADMIN_REQUIRED' })
      }
      if (request.method !== 'POST' || !/^application\/json(?:;|$)/i.test(request.headers['content-type'] || '')) {
        return send(415, { error: 'JSON_POST_REQUIRED' })
      }
      const administrator = tokenMatch(request.headers['x-jingyu-admin'], adminToken)
      if (pathname === '/session') {
        const id = randomBytes(18).toString('base64url')
        return send(200, { session: id + '.' + sign(id) })
      }
      const session = /^([\w-]{24})\.([\w-]{43})$/.exec(String(request.headers['x-jingyu-session'] || ''))
      if (!session || !tokenMatch(session[2], sign(session[1]))) return send(401, { error: 'SESSION_REQUIRED' })
      if (pathname === '/admin/session') {
        return send(administrator ? 200 : 403, { isAdmin: administrator })
      }
      const body = await readBody(request)
      if (pathname === '/files/upload' || pathname === '/files/download') {
        if (!administrator) return send(403, { error: 'ADMIN_REQUIRED' })
        if (pathname.endsWith('/upload')) {
          if (typeof body.base64 !== 'string') return send(400, { error: 'FILE_REQUIRED' })
          return send(200, await cloud.uploadFile({ fileContent: Buffer.from(body.base64, 'base64') }))
        }
        const { fileContent } = await cloud.downloadFile(body)
        return send(200, { base64: fileContent.toString('base64') })
      }
      const name = /^\/functions\/([a-z-]+)$/.exec(pathname)?.[1]
      if (!name) return send(404, { error: 'UNKNOWN_ENDPOINT' })
      const action = String(body.action || '')
      if (!administrator && !publicActions[name]?.includes(action)) {
        return send(403, { error: 'ADMIN_REQUIRED' })
      }
      const result = await cloud.run(administrator ? cloud.adminId : 'finclip:' + session[1], name, body)
      return send(200, result)
    } catch (error) {
      const message = /^[A-Z][A-Z0-9_]+$/.test(error.message) ? error.message : 'LOCAL_SERVICE_FAILED'
      return send(error.status || 500, { error: message })
    }
  })
  server.keepAliveTimeout = 65000
  server.headersTimeout = 66000
  server.listen(port, '127.0.0.1', () => console.log('FinClip local service on 127.0.0.1:' + server.address().port))
  return server
}

if (require.main === module) start().catch(() => { console.error('FinClip local service failed to start'); process.exitCode = 1 })
module.exports = { start }
