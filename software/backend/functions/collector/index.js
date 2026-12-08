const cloud = require('../../cloud.cjs')
const crypto = require('crypto')
const https = require('https')
const { buildObservationMetadata } = require('./lib/observation-metadata')

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })

const db = cloud.database()
const _ = db.command
const amapKey = process.env.AMAP_WEB_SERVICE_KEY || ''
const adminOpenids = String(process.env.ADMIN_OPENIDS || '').split(',').map((item) => item.trim()).filter(Boolean)
const DEFAULT_VILLAGE_ID = 'wuxi-lingshan-scenic-area'
const DEFAULT_VILLAGE_NAME = '无锡灵山圣境'
const DEFAULT_CENTER = { latitude: 31.4172, longitude: 120.0925 }
const COLLECTIONS = ['data_sources', 'collection_jobs', 'collection_errors', 'discover_items']

const defaultSources = [
  { sourceKey: 'lingshan-hotel', name: '灵山周边住宿', category: 'hotel', kind: '酒店', keywords: '酒店|宾馆|民宿', radius: 5000, refreshHours: 12 },
  { sourceKey: 'lingshan-food', name: '灵山周边餐饮', category: 'food', kind: '美食', keywords: '餐饮|饭店|小吃|素食', radius: 5000, refreshHours: 12 },
  { sourceKey: 'lingshan-service', name: '灵山便民服务', category: 'service', kind: '服务', keywords: '停车场|公共厕所|游客中心|医疗|便利店', radius: 5000, refreshHours: 24 },
  { sourceKey: 'lingshan-scenic', name: '灵山文化景点', category: 'scenic', kind: '景点', keywords: '景点|寺庙|博物馆|文化场馆|古建筑', radius: 5000, refreshHours: 24 }
]

function firstText(value) {
  if (Array.isArray(value)) return firstText(value[0])
  if (value && typeof value === 'object') return firstText(value.name || value.value || value.text || '')
  return String(value || '').trim()
}

function getJson(url) {
  return new Promise((resolve, reject) => {
    const request = https.get(url, { timeout: 12000 }, (response) => {
      const chunks = []
      response.on('data', (chunk) => chunks.push(chunk))
      response.on('end', () => {
        try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))) } catch (error) { reject(error) }
      })
    })
    request.on('timeout', () => request.destroy(new Error('upstream_timeout')))
    request.on('error', reject)
  })
}

function downloadImage(url, redirectCount = 0) {
  return new Promise((resolve, reject) => {
    let target
    try { target = new URL(url) } catch (error) { return reject(new Error('invalid_image_url')) }
    if (target.protocol !== 'https:') return reject(new Error('image_must_be_https'))
    const request = https.get(target, { timeout: 12000, headers: { 'User-Agent': 'jingyusuixing-collector/1.0' } }, (response) => {
      if ([301, 302, 303, 307, 308].includes(response.statusCode) && response.headers.location && redirectCount < 3) {
        response.resume()
        resolve(downloadImage(new URL(response.headers.location, target).toString(), redirectCount + 1))
        return
      }
      if (response.statusCode !== 200) {
        response.resume()
        reject(new Error(`image_http_${response.statusCode || 0}`))
        return
      }
      const chunks = []
      let size = 0
      response.on('data', (chunk) => {
        size += chunk.length
        if (size > 4 * 1024 * 1024) return request.destroy(new Error('image_too_large'))
        chunks.push(chunk)
      })
      response.on('end', () => resolve({ buffer: Buffer.concat(chunks), contentType: String(response.headers['content-type'] || '') }))
    })
    request.on('timeout', () => request.destroy(new Error('image_timeout')))
    request.on('error', reject)
  })
}

async function cacheImage(url, externalId, budget) {
  if (!url || budget.remaining <= 0) return ''
  budget.remaining -= 1
  try {
    const downloaded = await downloadImage(url)
    const extension = downloaded.contentType.includes('png') ? 'png' : downloaded.contentType.includes('webp') ? 'webp' : 'jpg'
    const upload = await cloud.uploadFile({
      cloudPath: `discover/amap/${String(externalId).replace(/[^a-zA-Z0-9_-]/g, '_')}.${extension}`,
      fileContent: downloaded.buffer
    })
    return upload.fileID || ''
  } catch (error) {
    return ''
  }
}

function distanceMeters(left, right) {
  const toRadians = (degree) => degree * Math.PI / 180
  const lat1 = toRadians(Number(left.latitude))
  const lat2 = toRadians(Number(right.latitude))
  const deltaLat = lat2 - lat1
  const deltaLng = toRadians(Number(right.longitude) - Number(left.longitude))
  const value = Math.sin(deltaLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(deltaLng / 2) ** 2
  return 6371000 * 2 * Math.atan2(Math.sqrt(value), Math.sqrt(1 - value))
}

function normalizePoi(poi, source) {
  const location = String(poi.location || '').split(',')
  const bizExt = poi.biz_ext && typeof poi.biz_ext === 'object' ? poi.biz_ext : {}
  const photos = (Array.isArray(poi.photos) ? poi.photos : []).map((item) => firstText(item && (item.url || item.image || item.photo))).filter(Boolean).slice(0, 3)
  return {
    externalId: String(poi.id || ''),
    sourceType: 'amap',
    sourceId: source._id || '',
    sourceKey: source.sourceKey,
    villageId: source.villageId || DEFAULT_VILLAGE_ID,
    category: source.category,
    kind: source.kind,
    name: firstText(poi.name),
    title: firstText(poi.name),
    address: firstText(poi.address),
    type: firstText(poi.type),
    typeCode: firstText(poi.typecode),
    phone: firstText(poi.tel).split(';')[0],
    longitude: Number(location[0]) || null,
    latitude: Number(location[1]) || null,
    rating: Number(firstText(bizExt.rating)) || 0,
    cost: Number(firstText(bizExt.cost)) || 0,
    hours: firstText(bizExt.open_time || bizExt.opentime2),
    businessArea: firstText(poi.business_area),
    sourceImageUrl: photos[0] || '',
    sourcePhotos: photos
  }
}

function validatePoi(item, source) {
  const checks = {
    requiredFields: Boolean(item.externalId && item.name),
    coordinateRange: Number.isFinite(item.latitude) && Number.isFinite(item.longitude)
      && item.latitude >= -90 && item.latitude <= 90 && item.longitude >= -180 && item.longitude <= 180,
    sourceScope: Number.isFinite(item.latitude) && Number.isFinite(item.longitude)
      && distanceMeters(source.center || DEFAULT_CENTER, item) <= (Number(source.maxDistanceMeters) || 20000)
  }
  return { valid: Object.values(checks).every(Boolean), checks }
}

function contentHash(item) {
  const value = [item.name, item.address, item.type, item.phone, item.latitude, item.longitude, item.rating, item.cost, item.hours, item.sourceImageUrl].join('|')
  return crypto.createHash('sha1').update(value).digest('hex')
}

async function ensureCollections() {
  if (typeof db.createCollection !== 'function') return
  for (const name of COLLECTIONS) {
    try { await db.createCollection(name) } catch (error) {}
  }
}

async function seedSources() {
  const now = Date.now()
  const results = []
  for (const item of defaultSources) {
    const existing = await db.collection('data_sources').where({ sourceKey: item.sourceKey }).limit(1).get()
    const data = {
      ...item,
      provider: 'amap',
      villageId: DEFAULT_VILLAGE_ID,
      villageName: DEFAULT_VILLAGE_NAME,
      center: DEFAULT_CENTER,
      maxDistanceMeters: 20000,
      pageSize: 20,
      maxPages: 2,
      enabled: true,
      updatedAt: now
    }
    if (existing.data.length) {
      await db.collection('data_sources').doc(existing.data[0]._id).update({ data })
      results.push({ sourceKey: item.sourceKey, status: 'updated' })
    } else {
      await db.collection('data_sources').add({ data: { ...data, createdAt: now } })
      results.push({ sourceKey: item.sourceKey, status: 'created' })
    }
  }
  return results
}

async function fetchAmapPage(source, page) {
  const center = source.center || DEFAULT_CENTER
  const offset = Math.min(25, Math.max(1, Number(source.pageSize) || 20))
  const radius = Math.min(5000, Math.max(100, Number(source.radius) || 3000))
  const url = `https://restapi.amap.com/v3/place/around?key=${encodeURIComponent(amapKey)}&location=${center.longitude},${center.latitude}&keywords=${encodeURIComponent(source.keywords || '')}&radius=${radius}&sortrule=distance&offset=${offset}&page=${page}&extensions=all`
  const result = await getJson(url)
  if (!result || result.status !== '1') throw new Error(`amap_${result && result.info ? result.info : 'request_failed'}`)
  return Array.isArray(result.pois) ? result.pois : []
}

async function recordError(jobId, source, error, context = {}) {
  try {
    await db.collection('collection_errors').add({ data: {
      jobId,
      sourceId: source && source._id || '',
      sourceKey: source && source.sourceKey || '',
      message: String(error && error.message || error || 'unknown_error').slice(0, 500),
      context,
      createdAt: Date.now()
    } })
  } catch (ignored) {}
}

async function upsertItem(rawItem, source, budget, now) {
  const quality = validatePoi(rawItem, source)
  if (!quality.valid) return 'skipped'
  const center = source.center || DEFAULT_CENTER
  if (distanceMeters(center, rawItem) > (Number(source.maxDistanceMeters) || 20000)) return 'skipped'
  const hash = contentHash(rawItem)
  const existingResult = await db.collection('discover_items').where({ sourceType: 'amap', externalId: rawItem.externalId }).limit(1).get()
  const existing = existingResult.data[0] || null
  const observationMetadata = buildObservationMetadata(rawItem, source, existing, now, quality.checks)
  if (existing && existing.contentHash === hash) {
    await db.collection('discover_items').doc(existing._id).update({ data: {
      ...observationMetadata,
      expiresAt: now + Math.max(36, Number(source.refreshHours) * 3 || 36) * 3600000,
      status: existing.status === 'hidden' ? 'hidden' : 'active'
    } })
    return 'unchanged'
  }
  const sourceImageChanged = !existing || existing.sourceImageUrl !== rawItem.sourceImageUrl
  const cachedImage = sourceImageChanged ? await cacheImage(rawItem.sourceImageUrl, rawItem.externalId, budget) : ''
  const image = cachedImage || existing && (existing.image || existing.coverImage) || ''
  const data = {
    ...rawItem,
    image,
    photos: image ? [image] : [],
    contentHash: hash,
    dataVersion: Math.max(1, Number(existing && existing.dataVersion || 0) + 1),
    verificationStatus: 'third_party',
    ...observationMetadata,
    auditStatus: existing && existing.auditStatus || 'approved',
    status: existing && existing.status === 'hidden' ? 'hidden' : 'active',
    summary: `来自高德开放平台的${source.villageName || DEFAULT_VILLAGE_NAME}周边地点，营业情况以商家当天信息为准。`,
    mediaSource: '高德开放平台',
    updatedAt: now,
    expiresAt: now + Math.max(36, Number(source.refreshHours) * 3 || 36) * 3600000
  }
  if (existing) {
    await db.collection('discover_items').doc(existing._id).update({ data })
    return 'updated'
  }
  await db.collection('discover_items').add({ data: { ...data, createdAt: now } })
  return 'created'
}

async function collectSource(source, options = {}) {
  const now = Date.now()
  const jobResult = await db.collection('collection_jobs').add({ data: {
    sourceId: source._id,
    sourceKey: source.sourceKey,
    sourceName: source.name,
    status: 'running',
    trigger: options.trigger || 'manual',
    startedAt: now,
    createdAt: now
  } })
  const jobId = jobResult._id
  const counters = { fetched: 0, created: 0, updated: 0, unchanged: 0, skipped: 0, failed: 0 }
  const maxPages = Math.min(5, Math.max(1, Number(options.maxPages || source.maxPages) || 2))
  const maxItems = Math.min(100, Math.max(1, Number(options.maxItems) || 80))
  const budget = { remaining: Math.min(12, Math.max(0, Number(options.imageLimit) || 6)) }
  try {
    for (let page = 1; page <= maxPages && counters.fetched < maxItems; page += 1) {
      const pois = await fetchAmapPage(source, page)
      if (!pois.length) break
      for (const poi of pois) {
        if (counters.fetched >= maxItems) break
        counters.fetched += 1
        try {
          const status = await upsertItem(normalizePoi(poi, source), source, budget, now)
          counters[status] = (counters[status] || 0) + 1
        } catch (error) {
          counters.failed += 1
          await recordError(jobId, source, error, { externalId: poi.id || '', page })
        }
      }
      if (pois.length < (Number(source.pageSize) || 20)) break
    }
    await db.collection('collection_jobs').doc(jobId).update({ data: { status: 'completed', ...counters, finishedAt: Date.now(), updatedAt: Date.now() } })
    await db.collection('data_sources').doc(source._id).update({ data: { lastRunAt: now, lastSuccessAt: Date.now(), lastStatus: 'completed', lastCounters: counters, updatedAt: Date.now() } })
    return { jobId, sourceKey: source.sourceKey, status: 'completed', ...counters }
  } catch (error) {
    await recordError(jobId, source, error)
    await db.collection('collection_jobs').doc(jobId).update({ data: { status: 'failed', ...counters, errorMessage: String(error.message || error).slice(0, 500), finishedAt: Date.now(), updatedAt: Date.now() } })
    await db.collection('data_sources').doc(source._id).update({ data: { lastRunAt: now, lastStatus: 'failed', lastError: String(error.message || error).slice(0, 500), updatedAt: Date.now() } })
    return { jobId, sourceKey: source.sourceKey, status: 'failed', error: error.message || String(error), ...counters }
  }
}

async function markExpiredItems() {
  const now = Date.now()
  const result = await db.collection('discover_items').where({ sourceType: 'amap', status: 'active', expiresAt: _.lt(now) }).limit(100).get()
  await Promise.all((result.data || []).map((item) => db.collection('discover_items').doc(item._id).update({ data: { status: 'stale', staleReason: '超过有效更新周期', updatedAt: now } })))
  return (result.data || []).length
}

async function runCollection(options = {}) {
  if (!amapKey) return { error: 'AMAP_WEB_SERVICE_KEY_not_configured' }
  await ensureCollections()
  let sources = await db.collection('data_sources').where({ provider: 'amap', enabled: true }).limit(20).get()
  if (!sources.data.length) {
    await seedSources()
    sources = await db.collection('data_sources').where({ provider: 'amap', enabled: true }).limit(20).get()
  }
  const selectedKeys = Array.isArray(options.sourceKeys) ? options.sourceKeys.map(String) : []
  const selected = (sources.data || []).filter((source) => !selectedKeys.length || selectedKeys.includes(source.sourceKey)).slice(0, Math.min(6, Number(options.maxSources) || 4))
  const results = []
  for (const source of selected) results.push(await collectSource(source, options))
  const expiredCount = await markExpiredItems()
  return { success: true, sourceCount: selected.length, expiredCount, results, completedAt: Date.now() }
}

function getAuthorization(event = {}) {
  const wxContext = cloud.getWXContext()
  const isAdmin = Boolean(wxContext.OPENID && adminOpenids.includes(wxContext.OPENID))
  const timerText = `${event.Type || ''} ${event.type || ''} ${event.TriggerName || ''}`.toLowerCase()
  const isTimer = !wxContext.OPENID && /timer|discoverdatarefresh/.test(timerText)
  return { isAdmin, isTimer, openid: wxContext.OPENID || '' }
}

async function getStatus() {
  const [sources, jobs, errors, activeCount, staleCount] = await Promise.all([
    db.collection('data_sources').orderBy('updatedAt', 'desc').limit(20).get(),
    db.collection('collection_jobs').orderBy('createdAt', 'desc').limit(10).get(),
    db.collection('collection_errors').orderBy('createdAt', 'desc').limit(10).get(),
    db.collection('discover_items').where({ sourceType: 'amap', status: 'active' }).count(),
    db.collection('discover_items').where({ sourceType: 'amap', status: 'stale' }).count()
  ])
  return { success: true, sources: sources.data || [], jobs: jobs.data || [], errors: errors.data || [], activeCount: activeCount.total || 0, staleCount: staleCount.total || 0, generatedAt: Date.now() }
}

exports.main = async (event = {}) => {
  const action = String(event.action || '').trim()
  const auth = getAuthorization(event)
  try {
    if (action === 'health') return { ok: true, amapConfigured: Boolean(amapKey), adminConfigured: Boolean(adminOpenids.length), canManage: auth.isAdmin, timerEnabled: true }
    if (auth.isTimer) return runCollection({ trigger: 'timer', maxSources: 4, maxPages: 2, imageLimit: 6 })
    if (!auth.isAdmin) return { error: 'admin_required' }
    if (action === 'bootstrap') {
      await ensureCollections()
      return { success: true, sources: await seedSources() }
    }
    if (action === 'run') return runCollection({ ...event, trigger: 'manual' })
    if (action === 'status') return getStatus()
    if (action === 'cleanup') return { success: true, expiredCount: await markExpiredItems() }
    return { error: 'unknown_action' }
  } catch (error) {
    console.error('collector error', error)
    return { error: 'collector_failed', message: error.message || String(error) }
  }
}
