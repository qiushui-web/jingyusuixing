const cloud = require('../../cloud.cjs')
const https = require('https')

cloud.init()

const amapKey = process.env.AMAP_WEB_SERVICE_KEY || ''
const cache = new Map()
const manifests = {
  'wuxi-lingshan-scenic-area': {
    id: 'wuxi-lingshan-scenic-area', name: '无锡灵山圣境', city: '无锡', coordinateSystem: 'gcj02',
    center: { latitude: 31.4172, longitude: 120.0925 },
    boundary: { type: 'Polygon', coordinates: [[[120.0880, 31.4125], [120.0960, 31.4125], [120.0960, 31.4220], [120.0880, 31.4220], [120.0880, 31.4125]]], source: 'amap_candidate', status: 'estimated', confidence: 0.45, version: '2026-08' }
  }
}

const categoryQueries = {
  attraction: '景点|寺庙|文化场馆|古建筑', entrance_exit: '景区入口|景区出口|售票处',
  toilet: '公共厕所|卫生间|无障碍卫生间', parking: '停车场', shuttle_stop: '观光车|接驳车站',
  visitor_center: '游客中心|服务中心', first_aid: '医务室|急救站|医疗点', food: '餐饮|饭店|小吃',
  shop: '商店|便利店|文创', rest_area: '休息区|驿站', water: '饮水点', viewpoint: '观景台', bridge: '桥', waterbody: '湖|水域'
}
const categoryLabels = { attraction: '景点', entrance_exit: '出入口', toilet: '卫生间', parking: '停车场', shuttle_stop: '观光车站', visitor_center: '游客中心', first_aid: '医疗急救', food: '餐饮', shop: '商店', rest_area: '休息区', water: '饮水点', viewpoint: '观景台', bridge: '桥', waterbody: '湖泊水域' }

function getJson(url) {
  return new Promise((resolve, reject) => {
    const request = https.get(url, { timeout: 15000 }, (response) => {
      const chunks = []
      response.on('data', (chunk) => chunks.push(chunk))
      response.on('end', () => { try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))) } catch (error) { reject(error) } })
    })
    request.on('timeout', () => request.destroy(new Error('amap_upstream_timeout')))
    request.on('error', reject)
  })
}

function pointInRing(point, ring) {
  let inside = false
  for (let index = 0, previous = ring.length - 1; index < ring.length; previous = index++) {
    const current = ring[index]
    const prior = ring[previous]
    const onSegment = Math.abs((point.longitude - current[0]) * (prior[1] - current[1]) - (point.latitude - current[1]) * (prior[0] - current[0])) < 1e-10
      && point.longitude >= Math.min(current[0], prior[0]) && point.longitude <= Math.max(current[0], prior[0])
      && point.latitude >= Math.min(current[1], prior[1]) && point.latitude <= Math.max(current[1], prior[1])
    if (onSegment) return true
    const intersects = ((current[1] > point.latitude) !== (prior[1] > point.latitude))
      && point.longitude < (prior[0] - current[0]) * (point.latitude - current[1]) / (prior[1] - current[1]) + current[0]
    if (intersects) inside = !inside
  }
  return inside
}

function containsPoint(boundary, point) {
  if (!boundary || !point || !Number.isFinite(point.latitude) || !Number.isFinite(point.longitude)) return false
  if (boundary.type === 'Polygon') return pointInRing(point, boundary.coordinates[0]) && !(boundary.coordinates || []).slice(1).some((ring) => pointInRing(point, ring))
  if (boundary.type === 'MultiPolygon') return boundary.coordinates.some((polygon) => containsPoint({ type: 'Polygon', coordinates: polygon }, point))
  return false
}

function normalizePoi(poi, category, manifest) {
  const [longitude, latitude] = String(poi.location || '').split(',').map(Number)
  return {
    id: `poi:${manifest.id}:${poi.id}`, scenicAreaId: manifest.id, provider: 'amap', providerId: String(poi.id || ''),
    name: String(poi.name || '未命名点位'), aliases: [], category, categoryLabel: categoryLabels[category] || category,
    latitude, longitude, geometry: { type: 'Point', coordinates: [longitude, latitude] }, coordinateSystem: 'gcj02',
    address: Array.isArray(poi.address) ? String(poi.address[0] || '') : String(poi.address || ''), hours: String(poi.biz_ext && poi.biz_ext.open_time || ''),
    status: 'active', provenance: { source: 'amap', verificationStatus: 'third_party', collectedAt: Date.now() }
  }
}

async function mapWithConcurrency(items, worker, concurrency = 4) {
  const results = new Array(items.length)
  let cursor = 0
  async function run() {
    while (cursor < items.length) {
      const index = cursor++
      try { results[index] = await worker(items[index], index) } catch (error) { results[index] = { items: [], error: error.message } }
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, Math.max(1, items.length)) }, run))
  return results
}

async function resolveArea(event) {
  if (!amapKey) return { error: 'AMAP_WEB_SERVICE_KEY_not_configured', candidates: [] }
  const keywords = String(event.name || '无锡灵山圣境').slice(0, 100)
  const city = String(event.city || '无锡').slice(0, 50)
  const url = `https://restapi.amap.com/v3/place/text?key=${encodeURIComponent(amapKey)}&keywords=${encodeURIComponent(keywords)}&city=${encodeURIComponent(city)}&citylimit=true&offset=10&page=1&extensions=all`
  const result = await getJson(url)
  return { source: 'amap', candidates: (result.pois || []).map((poi) => ({ providerId: poi.id, name: poi.name, address: poi.address, location: poi.location, type: poi.type })) }
}

async function fetchCategory(manifest, category) {
  const keyword = categoryQueries[category]
  if (!keyword) return { category, items: [] }
  const { latitude, longitude } = manifest.center
  const url = `https://restapi.amap.com/v3/place/around?key=${encodeURIComponent(amapKey)}&location=${longitude},${latitude}&keywords=${encodeURIComponent(keyword)}&radius=3000&sortrule=distance&offset=25&page=1&extensions=all`
  const result = await getJson(url)
  const items = (result.pois || []).map((poi) => normalizePoi(poi, category, manifest)).filter((poi) => containsPoint(manifest.boundary, poi))
  return { category, items, error: result.status === '1' ? '' : String(result.info || 'amap_request_failed') }
}

async function fetchPois(event) {
  if (!amapKey) return { error: 'AMAP_WEB_SERVICE_KEY_not_configured', items: [] }
  const manifest = manifests[event.scenicAreaId] || manifests['wuxi-lingshan-scenic-area']
  const categories = (Array.isArray(event.categories) && event.categories.length ? event.categories : Object.keys(categoryQueries)).filter((category) => categoryQueries[category])
  const cacheKey = `${manifest.id}:${categories.sort().join(',')}`
  const cached = cache.get(cacheKey)
  if (cached && Date.now() - cached.updatedAt < 5 * 60 * 1000) return cached
  const results = await mapWithConcurrency(categories, (category) => fetchCategory(manifest, category), 4)
  const seen = new Set()
  const items = results.flatMap((result) => result.items || []).filter((poi) => {
    if (seen.has(poi.providerId)) return false
    seen.add(poi.providerId)
    return true
  })
  const response = { source: 'amap', scenicAreaId: manifest.id, boundary: manifest.boundary, items, categoryStatus: results.map(({ category, error, items: list }) => ({ category, error: error || '', count: (list || []).length })), updatedAt: Date.now() }
  cache.set(cacheKey, response)
  return response
}

exports.main = async (event = {}) => {
  if (event.action === 'resolveArea') return resolveArea(event)
  if (event.action === 'getManifest') return { success: true, manifest: manifests[event.scenicAreaId] || manifests['wuxi-lingshan-scenic-area'] }
  if (event.action === 'fetchPois') return fetchPois(event)
  return { error: 'unsupported_action' }
}

exports._test = { containsPoint, normalizePoi, mapWithConcurrency }
