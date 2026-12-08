const { containsPoint, boundaryToPolygon } = require('./geo-boundary')
const { CATEGORIES, normalizePoi } = require('./poi-taxonomy')
const { getScenicMapManifest } = require('./scenic-map-manifest')

const DEFAULT_ICON_PATH = '/assets/images/map/marker-landmark-blue.png'

function isPoint(poi) {
  return Number.isFinite(Number(poi.latitude)) && Number.isFinite(Number(poi.longitude))
}

function filterInsideBoundary(pois, boundary) {
  return (pois || []).map((poi) => normalizePoi(poi)).filter((poi) => !boundary || !isPoint(poi) || containsPoint(boundary, poi))
}

function dedupePois(pois) {
  const seen = new Set()
  return (pois || []).filter((poi) => {
    const key = poi.providerId || `${poi.category}:${poi.name}:${poi.latitude}:${poi.longitude}`
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

function markerForPoi(poi, index, theme = {}) {
  const iconPath = theme.iconPath || DEFAULT_ICON_PATH
  const isCurrent = poi.category === 'current'
  const marker = {
    // 业务点位 ID 保持稳定，筛选或排序不会改变 marker 身份。
    id: Number.isFinite(Number(poi.markerId)) ? Number(poi.markerId) : stableMarkerId(poi, index),
    poiId: poi.id || poi.providerId || '',
    latitude: Number(poi.latitude),
    longitude: Number(poi.longitude),
    title: poi.name,
    iconPath,
    width: isCurrent ? 38 : 32,
    height: isCurrent ? 45 : 38,
    anchor: { x: 0.5, y: 1 },
    // 核心地标只显示一份名称，其余点位点击后显示，避免双重标签叠加。
    callout: {
      content: theme.shortLabel || poi.name,
      display: isCurrent || theme.showLabel ? 'ALWAYS' : 'BYCLICK',
      color: '#0E2F4A',
      bgColor: '#FFFFFF',
      padding: 6,
      borderRadius: 6,
      fontSize: 11
    }
  }
  return marker
}

function stableMarkerId(poi, index = 0) {
  const key = String(poi.providerId || poi.refSpotId || poi.id || `${poi.category}:${poi.name}`)
  let hash = 0
  for (let i = 0; i < key.length; i += 1) hash = (hash * 31 + key.charCodeAt(i)) >>> 0
  return 100 + (hash % 800000)
}

function buildGuidePolyline(pois = [], color = '#147BC1') {
  const points = dedupePois(filterInsideBoundary(pois, null))
    .filter(isPoint)
    .map((poi) => ({ latitude: Number(poi.latitude), longitude: Number(poi.longitude) }))
  if (points.length < 2) return []
  return [{
    points,
    color,
    width: 7,
    dottedLine: false,
    arrowLine: true,
    borderColor: '#FFFFFF',
    borderWidth: 2,
    level: 'abovelabels'
  }]
}

function buildScenicMapModel({ manifest = {}, pois = [], route = [], userLocation = null, filters = {}, themeResolver } = {}) {
  const boundary = manifest.boundary || (manifest.bounds ? { bounds: manifest.bounds } : null)
  const mapManifest = getScenicMapManifest(manifest.id)
  const normalized = dedupePois(filterInsideBoundary(pois, boundary))
  const visibleCategories = filters.visibleCategories || null
  const visible = visibleCategories ? normalized.filter((poi) => visibleCategories.includes(poi.category)) : normalized
  const layers = Object.keys(CATEGORIES).reduce((result, category) => {
    result[category] = visible.filter((poi) => poi.category === category)
    return result
  }, {})
  const current = userLocation ? normalizePoi({ ...userLocation, id: 'current', name: '当前位置', category: 'current' }, { scenicAreaId: manifest.id }) : null
  if (current && isPoint(current)) layers.current = [current]
  return {
    scenicAreaId: manifest.id || '',
    name: manifest.name || manifest.displayName || '',
    center: manifest.center || null,
    boundary: boundary ? { ...boundary, polygon: boundaryToPolygon(boundary) } : null,
    boundaryStatus: manifest.boundary?.status || 'estimated',
    boundaryConfidence: manifest.boundary?.confidence ?? null,
    areas: mapManifest.areas || [],
    layers,
    pois: visible,
    markers: visible.filter(isPoint).map((poi, index) => markerForPoi(poi, index, themeResolver ? themeResolver(poi) : {})),
    guidePolyline: buildGuidePolyline(route),
    includePoints: visible.filter(isPoint).map((poi) => ({ latitude: Number(poi.latitude), longitude: Number(poi.longitude) })),
    route,
    legend: Object.values(CATEGORIES).filter((item) => visible.some((poi) => poi.category === item.id)).map((item) => {
      const sample = visible.find((poi) => poi.category === item.id)
      const theme = themeResolver ? themeResolver(sample) : {}
      return { ...item, iconPath: theme.iconPath || DEFAULT_ICON_PATH }
    }),
    sourceVersions: manifest.sourceVersions || {}
  }
}

module.exports = { buildScenicMapModel, filterInsideBoundary, dedupePois, markerForPoi, buildGuidePolyline, stableMarkerId }
