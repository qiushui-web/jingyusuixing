const contentDb = require('./content-database')
const { getDistanceMeters } = require('./geo')
const { rankPlaces } = require('./recommendation-engine')
const { nearbyPlaces } = require('./lingshan-nearby-places')

const CATEGORY_MAP = {
  '游客中心': 'service',
  '停车场': 'parking',
  '卫生间': 'toilet',
  '休息区': 'service',
  '住宿': 'hotel',
  '餐饮': 'food'
}

const CATEGORY_LABELS = {
  scenic: '景点',
  culture: '文化',
  hotel: '酒店住宿',
  food: '餐馆美食',
  parking: '停车场',
  toilet: '卫生间',
  service: '游客服务'
}

function normalizeSpot(spot) {
  const structured = spot.structured || {}
  return {
    ...spot,
    placeType: 'scenic',
    category: structured.category || 'culture',
    categoryLabel: structured.category || CATEGORY_LABELS.scenic,
    title: spot.name,
    summary: spot.storyValue || spot.intro || '',
    image: spot.cloudImage || spot.coverImage || '',
    mediaSource: spot.mediaSource || spot.sourceTitle || '景区资料',
    mediaUpdatedAt: spot.mediaUpdatedAt || '',
    sourceType: 'curated',
    verificationStatus: 'content_verified',
    rating: Number(spot.rating || 0),
    reviewCount: Number(spot.reviewCount || 0),
    searchableText: [spot.name, spot.intro, spot.storyValue, structured.category].filter(Boolean).join(' ')
  }
}

function normalizeService(service) {
  const category = CATEGORY_MAP[service.type] || 'service'
  return {
    ...service,
    placeType: category,
    category,
    categoryLabel: CATEGORY_LABELS[category],
    title: service.name,
    summary: service.tip || '',
    image: service.cloudImage || service.coverImage || '/assets/images/lingshan/overview.svg',
    sourceType: 'local_seed',
    verificationStatus: service.verificationStatus || 'field_check_required',
    rating: Number(service.rating || 0),
    reviewCount: Number(service.reviewCount || 0),
    searchableText: [service.name, service.type, service.address, service.tip].filter(Boolean).join(' ')
  }
}

function getPlaces(villageId = 'wuxi-lingshan-scenic-area') {
  return contentDb.getVillageSpots(villageId).map(normalizeSpot)
    .concat(contentDb.getVillageServices(villageId).map(normalizeService))
    .concat(nearbyPlaces.filter((place) => place.villageId === villageId))
}

function getPlaceById(placeId) {
  const spot = contentDb.spotById(placeId)
  if (spot) return normalizeSpot(spot)
  const service = contentDb.serviceById(placeId)
  if (service) return normalizeService(service)
  return nearbyPlaces.find((place) => place.id === placeId) || null
}

function searchPlaces({ villageId, category = 'all', keyword = '', location, role = 'visitor', limit = 20 } = {}) {
  const query = String(keyword || '').trim().toLowerCase()
  const matches = getPlaces(villageId)
    .filter((place) => category === 'all' || place.category === category || place.placeType === category)
    .filter((place) => !query || place.searchableText.toLowerCase().includes(query))
    .map((place) => {
      if (!location || typeof place.latitude !== 'number' || typeof place.longitude !== 'number') return place
      const distanceMeters = Math.round(getDistanceMeters(location, place))
      return { ...place, distanceMeters, distance: formatDistance(distanceMeters) }
    })
  return rankPlaces(matches, { query, location, role, maxDistance: 5000 }, limit)
}

function formatDistance(distanceMeters) {
  if (distanceMeters < 1000) return `距你约 ${distanceMeters}m`
  return `距你约 ${(distanceMeters / 1000).toFixed(1)}km`
}

module.exports = {
  categoryLabels: CATEGORY_LABELS,
  getPlaces,
  getPlaceById,
  searchPlaces
}
