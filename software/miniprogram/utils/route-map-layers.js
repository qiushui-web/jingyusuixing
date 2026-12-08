const SERVICE_CATEGORIES = ['toilet', 'parking', 'shuttle_stop', 'visitor_center', 'first_aid', 'food', 'shop', 'rest_area', 'water']
const SAFETY_CATEGORIES = ['first_aid']

function isServiceFilter(filter) {
  return filter === 'service' || filter === 'safety'
}

function visibleRouteLines(lines = [], filter = 'all') {
  return isServiceFilter(filter) ? [] : lines
}

function matchesServiceFilter(poi, filter) {
  const category = String(poi && (poi.category || poi.type) || '').toLowerCase()
  if (filter === 'safety') return SAFETY_CATEGORIES.includes(category) || /医疗|急救|医务/.test(String(poi && poi.name || ''))
  return SERVICE_CATEGORIES.includes(category) || /服务|卫生间|厕所|停车|观光车|餐饮|休息|饮水|便利店/.test(String(poi && poi.name || ''))
}

function normalizeServicePoint(poi = {}, index = 0) {
  const latitude = Number(poi.latitude)
  const longitude = Number(poi.longitude)
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null
  const id = String(poi.id || poi.providerId || `service-${index + 1}`)
  return {
    id,
    refSpotId: id,
    title: String(poi.name || poi.categoryLabel || '便民服务点'),
    name: String(poi.name || poi.categoryLabel || '便民服务点'),
    latitude,
    longitude,
    category: String(poi.category || 'service'),
    categoryLabel: String(poi.categoryLabel || '便民服务'),
    address: String(poi.address || ''),
    sourceTitle: poi.provenance && poi.provenance.source === 'amap' ? '高德地图' : '景区公开资料',
    verificationStatus: poi.provenance && poi.provenance.verificationStatus || 'unverified',
    isServicePoint: true
  }
}

module.exports = { isServiceFilter, matchesServiceFilter, normalizeServicePoint, visibleRouteLines }
