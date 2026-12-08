const cloud = require('../../cloud.cjs')
const https = require('https')

cloud.init()

const amapKey = process.env.AMAP_WEB_SERVICE_KEY || ''
const adminOpenids = String(process.env.ADMIN_OPENIDS || '').split(',').map((item) => item.trim()).filter(Boolean)
const db = cloud.database()
const weatherCache = new Map()
const pendingWeather = new Map()
const routeCache = new Map()
// 高德步行规划单次最多 16 个途经点：一块 = 起点 + 16 途经点 + 终点 = 18 个点
const WALKING_CHUNK_POINTS = 18

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function getJsonWithRetry(url, retries = 2) {
  let lastError = null
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      const result = await getJson(url)
      const info = String((result && result.info) || '')
      const isRateLimited = result && result.status === '0' && /qps|too frequent|访问超限|conflict/i.test(info)
      if (isRateLimited && attempt < retries) {
        await sleep(450 * (attempt + 1))
        continue
      }
      return result
    } catch (error) {
      lastError = error
      if (attempt < retries) await sleep(450 * (attempt + 1))
    }
  }
  throw lastError || new Error('amap_request_failed')
}

function getJson(url) {
  return new Promise((resolve, reject) => {
    const request = https.get(url, { timeout: 15000 }, (response) => {
      const chunks = []
      response.on('data', (chunk) => chunks.push(chunk))
      response.on('end', () => {
        try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))) } catch (error) { reject(error) }
      })
    })
    request.on('timeout', () => request.destroy(new Error('amap_upstream_timeout')))
    request.on('error', reject)
  })
}

function firstText(value) {
  if (Array.isArray(value)) return firstText(value[0])
  if (value && typeof value === 'object') {
    return firstText(value.name || value.value || value.text || '')
  }
  return String(value || '').trim()
}

function firstPhotoUrl(photos) {
  const list = Array.isArray(photos) ? photos : []
  const photo = list.find((item) => item && (item.url || item.image || item.photo)) || {}
  return firstText(photo.url || photo.image || photo.photo)
}

function downloadImage(url, redirectCount = 0) {
  return new Promise((resolve, reject) => {
    let target
    try { target = new URL(url) } catch (error) { return reject(new Error('invalid_image_url')) }
    if (target.protocol !== 'https:') return reject(new Error('image_url_must_be_https'))
    const request = https.get(target, { timeout: 15000, headers: { 'User-Agent': 'jingyusuixing-cloud-import/1.0' } }, (response) => {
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
        if (size > 4 * 1024 * 1024) {
          request.destroy(new Error('image_too_large'))
          return
        }
        chunks.push(chunk)
      })
      response.on('end', () => resolve({ buffer: Buffer.concat(chunks), contentType: String(response.headers['content-type'] || '') }))
    })
    request.on('timeout', () => request.destroy(new Error('image_download_timeout')))
    request.on('error', reject)
  })
}

async function cachePlaceImage(rawImageUrl, externalId) {
  const imageUrl = firstText(rawImageUrl)
  if (!imageUrl) return ''
  try {
    const downloaded = await downloadImage(imageUrl)
    if (!downloaded.buffer.length) return ''
    const extension = downloaded.contentType.includes('png') ? 'png' : downloaded.contentType.includes('webp') ? 'webp' : 'jpg'
    const upload = await cloud.uploadFile({
      cloudPath: `discover/amap/${String(externalId).replace(/[^a-zA-Z0-9_-]/g, '_')}.${extension}`,
      fileContent: downloaded.buffer
    })
    return upload.fileID || ''
  } catch (error) {
    console.warn('cache amap image failed', externalId, error.message)
    return ''
  }
}

function normalizePoi(poi) {
  const location = String(poi.location || '').split(',')
  const bizExt = poi.biz_ext && typeof poi.biz_ext === 'object' ? poi.biz_ext : {}
  const rating = Number(firstText(bizExt.rating)) || 0
  const cost = Number(firstText(bizExt.cost)) || 0
  return {
    id: `amap:${poi.id}`,
    externalId: poi.id,
    sourceType: 'amap',
    verificationStatus: 'third_party',
    name: firstText(poi.name),
    address: firstText(poi.address),
    type: firstText(poi.type),
    typeCode: firstText(poi.typecode),
    distance: poi.distance ? `${poi.distance}m` : '',
    distanceMeters: Number(poi.distance) || 0,
    phone: firstText(poi.tel).split(';')[0],
    longitude: Number(location[0]) || null,
    latitude: Number(location[1]) || null,
    rating,
    cost,
    hours: firstText(bizExt.open_time || bizExt.opentime2),
    businessArea: firstText(poi.business_area),
    image: firstPhotoUrl(poi.photos),
    photos: (Array.isArray(poi.photos) ? poi.photos : []).map((item) => firstText(item && (item.url || item.image || item.photo))).filter(Boolean).slice(0, 3)
  }
}

async function nearby(event) {
  if (!amapKey) return { error: 'AMAP_WEB_SERVICE_KEY_not_configured', items: [] }
  const latitude = Number(event.latitude)
  const longitude = Number(event.longitude)
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return { error: 'location_required', items: [] }
  const keywords = String(event.keyword || '餐饮|住宿服务').slice(0, 100)
  const radius = Math.min(5000, Math.max(100, Number(event.radius) || 3000))
  const url = `https://restapi.amap.com/v3/place/around?key=${encodeURIComponent(amapKey)}&location=${longitude},${latitude}&keywords=${encodeURIComponent(keywords)}&radius=${radius}&sortrule=distance&offset=20&page=1&extensions=all`
  const result = await getJson(url)
  if (result.status !== '1') return { error: 'amap_request_failed', message: result.info || '', items: [] }
  return {
    source: 'amap',
    updatedAt: Date.now(),
    center: { latitude, longitude },
    items: (result.pois || []).map(normalizePoi)
  }
}

function parseAmapPolyline(polyline) {
  return String(polyline || '').split(';').map((pair) => {
    const [longitude, latitude] = pair.split(',').map(Number)
    return Number.isFinite(latitude) && Number.isFinite(longitude) ? { latitude, longitude } : null
  }).filter(Boolean)
}

function buildWalkingUrl(origin, destination, waypoints) {
  let url = `https://restapi.amap.com/v3/direction/walking?key=${encodeURIComponent(amapKey)}&origin=${origin.longitude},${origin.latitude}&destination=${destination.longitude},${destination.latitude}&output=json`
  if (waypoints.length) {
    url += `&waypoints=${encodeURIComponent(waypoints.map((p) => `${p.longitude},${p.latitude}`).join(';'))}`
  }
  return url
}

function extractWalkingPoints(result) {
  const path = result && result.route && Array.isArray(result.route.paths) ? result.route.paths[0] : null
  const steps = path && Array.isArray(path.steps) ? path.steps : []
  return steps.flatMap((step) => parseAmapPolyline(step.polyline))
}

function buildRouteCacheKey(points) {
  return points.map((p) => `${p.longitude.toFixed(5)},${p.latitude.toFixed(5)}`).join('|')
}

async function walkingRoute(event) {
  if (!amapKey) return { error: 'AMAP_WEB_SERVICE_KEY_not_configured', points: [] }
  const waypoints = (Array.isArray(event.points) ? event.points : []).map((point) => ({
    latitude: Number(point.latitude),
    longitude: Number(point.longitude)
  })).filter((point) => Number.isFinite(point.latitude) && Number.isFinite(point.longitude))
  if (waypoints.length < 2) return { error: 'route_points_required', points: [] }

  const cacheKey = buildRouteCacheKey(waypoints)
  const cached = routeCache.get(cacheKey)
  if (cached && Date.now() - cached.updatedAt < 30 * 60 * 1000) return cached

  // 分块规划：每块一次请求，块与块共享衔接点（前块终点 = 后块起点）
  const chunks = []
  for (let start = 0; start < waypoints.length - 1; start += WALKING_CHUNK_POINTS - 1) {
    const end = Math.min(start + WALKING_CHUNK_POINTS - 1, waypoints.length - 1)
    chunks.push(waypoints.slice(start, end + 1))
  }

  const routePoints = []
  let failedChunks = 0
  for (const chunk of chunks) {
    const origin = chunk[0]
    const destination = chunk[chunk.length - 1]
    const middle = chunk.slice(1, -1)
    try {
      const result = await getJsonWithRetry(buildWalkingUrl(origin, destination, middle))
      const segmentPoints = extractWalkingPoints(result)
      if (segmentPoints.length) {
        routePoints.push(...(routePoints.length ? segmentPoints.slice(1) : segmentPoints))
      } else {
        failedChunks += 1
      }
    } catch (error) {
      failedChunks += 1
    }
  }

  if (routePoints.length < 2) return { error: 'walking_route_unavailable', points: [] }
  const result = { source: 'amap', mode: 'walking', updatedAt: Date.now(), points: routePoints, partial: failedChunks > 0 }
  routeCache.set(cacheKey, result)
  return result
}

function getWeatherAdvice(live = {}, forecast = {}) {
  const weatherText = `${live.weather || ''}${forecast.dayweather || ''}${forecast.nightweather || ''}`
  const temperature = Number(live.temperature)
  const parts = []
  if (/雨|雪|雷/.test(weatherText)) parts.push('建议携带雨具，优先安排梵宫、博览馆等室内点位')
  if (Number.isFinite(temperature) && temperature >= 30) parts.push('注意防晒和补水，中午减少连续户外步行')
  if (Number.isFinite(temperature) && temperature <= 8) parts.push('注意保暖，室内外切换时及时添衣')
  if (/晴|少云/.test(weatherText)) parts.push('日照明显时建议带太阳镜、遮阳帽和防晒用品')
  if (Number(live.windpower) >= 5) parts.push('风力较大，留意景区现场安全提示')
  return parts.slice(0, 2).join('；') || '天气条件较平稳，仍建议根据体感灵活调整路线'
}

async function fetchWeather(latitude, longitude) {
  if (!amapKey) return { error: 'AMAP_WEB_SERVICE_KEY_not_configured' }
  const geocodeUrl = `https://restapi.amap.com/v3/geocode/regeo?key=${encodeURIComponent(amapKey)}&location=${longitude},${latitude}&extensions=base`
  const geocode = await getJson(geocodeUrl)
  const address = geocode.regeocode && geocode.regeocode.addressComponent ? geocode.regeocode.addressComponent : {}
  const adcode = String(address.adcode || '')
  if (!adcode) return { error: 'weather_adcode_unavailable' }
  const [liveResult, forecastResult] = await Promise.all([
    getJson(`https://restapi.amap.com/v3/weather/weatherInfo?key=${encodeURIComponent(amapKey)}&city=${encodeURIComponent(adcode)}&extensions=base`),
    getJson(`https://restapi.amap.com/v3/weather/weatherInfo?key=${encodeURIComponent(amapKey)}&city=${encodeURIComponent(adcode)}&extensions=all`)
  ])
  const live = liveResult.lives && liveResult.lives[0] ? liveResult.lives[0] : null
  const forecastCasts = forecastResult.forecasts && forecastResult.forecasts[0] && forecastResult.forecasts[0].casts
    ? forecastResult.forecasts[0].casts
    : []
  const forecast = forecastCasts[0] || null
  if (!live) return { error: 'weather_request_failed', message: liveResult.info || '' }
  const result = {
    source: 'amap',
    updatedAt: Date.now(),
    city: live.city || address.district || '',
    weather: live.weather || '',
    temperature: live.temperature || '',
    humidity: live.humidity || '',
    windDirection: live.winddirection || '',
    windPower: live.windpower || '',
    reportTime: live.reporttime || '',
    dayWeather: forecast ? forecast.dayweather : '',
    nightWeather: forecast ? forecast.nightweather : '',
    dayTemperature: forecast ? forecast.daytemp : '',
    nightTemperature: forecast ? forecast.nighttemp : '',
    forecasts: forecastCasts.slice(0, 5).map((item) => ({
      date: item.date || '',
      week: item.week || '',
      dayWeather: item.dayweather || '',
      nightWeather: item.nightweather || '',
      dayTemperature: item.daytemp || '',
      nightTemperature: item.nighttemp || '',
      dayWind: item.daywind || '',
      nightWind: item.nightwind || '',
      dayPower: item.daypower || '',
      nightPower: item.nightpower || ''
    })),
    advice: getWeatherAdvice(live, forecast || {})
  }
  return result
}

async function weather(event) {
  const latitude = Number(event.latitude)
  const longitude = Number(event.longitude)
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return { error: 'location_required' }
  const cacheKey = `${latitude.toFixed(2)},${longitude.toFixed(2)}`
  const cached = weatherCache.get(cacheKey)
  if (cached && Date.now() - cached.updatedAt < 10 * 60 * 1000) return cached
  if (pendingWeather.has(cacheKey)) return pendingWeather.get(cacheKey)
  const request = fetchWeather(latitude, longitude).then((result) => {
    if (!result.error) weatherCache.set(cacheKey, result)
    return result
  })
  const trackedRequest = request.finally(() => {
    if (pendingWeather.get(cacheKey) === trackedRequest) pendingWeather.delete(cacheKey)
  })
  pendingWeather.set(cacheKey, trackedRequest)
  return trackedRequest
}

async function importPlaces(event) {
  const wxContext = cloud.getWXContext()
  if (!adminOpenids.length || !adminOpenids.includes(wxContext.OPENID)) return { error: 'admin_required' }
  const items = Array.isArray(event.items) ? event.items.slice(0, 50) : []
  const villageId = String(event.villageId || 'wuxi-lingshan-scenic-area').slice(0, 100)
  const villageName = String(event.villageName || '无锡灵山圣境').slice(0, 100)
  const results = []
  for (const raw of items) {
    const externalId = String(raw.externalId || '').slice(0, 100)
    if (!externalId) continue
    const existing = await db.collection('discover_items').where({ sourceType: 'amap', externalId }).limit(1).get()
    const existingImage = existing.data.length ? firstText(existing.data[0].image || existing.data[0].coverImage) : ''
    const cachedImage = existingImage || await cachePlaceImage(raw.image, externalId)
    const place = {
      externalId,
      sourceType: 'amap',
      verificationStatus: 'third_party',
      villageId,
      category: String(raw.category || 'service').slice(0, 30),
      kind: String(raw.kind || '服务').slice(0, 20),
      name: String(raw.name || '').slice(0, 100),
      title: String(raw.name || '').slice(0, 100),
      address: String(raw.address || '').slice(0, 200),
      type: String(raw.type || '').slice(0, 200),
      phone: String(raw.phone || '').slice(0, 100),
      latitude: Number(raw.latitude) || null,
      longitude: Number(raw.longitude) || null,
      rating: Number(raw.rating) || 0,
      cost: Number(raw.cost) || 0,
      hours: firstText(raw.hours),
      image: cachedImage,
      sourceImageUrl: firstText(raw.image),
      photos: Array.isArray(raw.photos) ? raw.photos.map(firstText).filter(Boolean).slice(0, 3) : [],
      summary: `来源于高德开放平台的${villageName}周边地点，实际营业信息以商家为准。`,
      updatedAt: Date.now()
    }
    if (existing.data.length) {
      await db.collection('discover_items').doc(existing.data[0]._id).update({ data: place })
      results.push({ externalId, status: 'updated' })
    } else {
      await db.collection('discover_items').add({ data: { ...place, createdAt: Date.now() } })
      results.push({ externalId, status: 'created' })
    }
  }
  return { success: true, imported: results.length, results }
}

exports.main = async (event = {}) => {
  try {
    if (event.action === 'nearby') return await nearby(event)
    if (event.action === 'walkingRoute') return await walkingRoute(event)
    if (event.action === 'weather') return await weather(event)
    if (event.action === 'importPlaces') return await importPlaces(event)
    if (event.action === 'health') return { ok: true, amapConfigured: Boolean(amapKey), weatherConfigured: Boolean(amapKey), weatherProvider: 'amap', adminConfigured: Boolean(adminOpenids.length) }
    return { error: 'unknown_action' }
  } catch (error) {
    console.error('integrations error', error)
    return { error: 'integration_failed', message: error.message || String(error) }
  }
}
