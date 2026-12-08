const mapData = require('../data/lingshan-map')
const contentDb = require('./content-database')

const registry = {
  'wuxi-lingshan-scenic-area': {
    id: 'wuxi-lingshan-scenic-area', contentKey: 'lingshan', live: true, displayName: '无锡灵山圣境',
    displayStatus: '当前导览景区', managementGroup: 'current'
  },
  'sazhou-village': {
    id: 'sazhou-village',
    contentKey: 'template-a',
    live: false,
    displayName: '扩展预留样板 A',
    displayStatus: '扩展预留',
    managementGroup: 'reserved'
  },
  'shenshan-village': {
    id: 'shenshan-village',
    contentKey: 'template-b',
    live: false,
    displayName: '扩展预留样板 B',
    displayStatus: '扩展预留',
    managementGroup: 'reserved'
  }
}

function getAllVillages() {
  return contentDb.villages.map((village) => ({
    ...village,
    ...(registry[village.id] || {})
  }))
}

function getEnabledVillages() {
  return contentDb.getEnabledVillages()
}

function getDefaultVillage() {
  return getEnabledVillages()[0] || null
}

function getVillageById(villageId) {
  return contentDb.villageById(villageId) || getDefaultVillage()
}

function getVillageStoryLines(villageId) {
  return contentDb.getVillageRoutes(villageId)
}

function getVillageTaskPackages(villageId) {
  return contentDb.taskPackages.filter((item) => !villageId || item.villageId === villageId)
}

function getVillageSpots(villageId) {
  return contentDb.getVillageSpots(villageId)
}

function getVillageServices(villageId) {
  return contentDb.getVillageServices(villageId)
}

function getVillagePlaces(villageId) {
  return require('./place-service').getPlaces(villageId)
}

function getPlaceById(placeId) {
  return require('./place-service').getPlaceById(placeId)
}

function getSpotById(spotId) {
  return contentDb.spotById(spotId)
}

function getTaskPackageById(packageId, villageId) {
  const selected = contentDb.taskPackageById(packageId)
  if (selected && (!villageId || selected.villageId === villageId)) return selected
  return getVillageTaskPackages(villageId)[0] || contentDb.taskPackages[0] || null
}

function getStoryLineById(storyLineId, villageId) {
  const selected = contentDb.routeById(storyLineId)
  if (selected && (!villageId || selected.villageId === villageId)) return selected
  return contentDb.getVillageRoutes(villageId)[0] || contentDb.routes[0] || null
}

function getRouteSpots(routeId) {
  return contentDb.getRouteSpots(routeId)
}

const memoryAssets = [
  {
    id: 'memory-1',
    title: '基础档案',
    type: '基础档案',
    desc: '无锡灵山圣境的历史沿革、佛教文化与景区结构化资料。'
  },
  {
    id: 'memory-2',
    title: '空间记忆',
    type: '空间记忆',
    desc: '大佛、梵宫、坛城与中轴线的空间格局和建筑艺术。'
  },
  {
    id: 'memory-3',
    title: '民俗记忆',
    type: '民俗记忆',
    desc: '九龙灌浴、《吉祥颂》等动态演艺与游客体验记录。'
  }
]

const geoZones = {
  'wuxi-lingshan-scenic-area': {
    villageId: 'wuxi-lingshan-scenic-area', villageName: '无锡灵山圣境',
    bounds: mapData.bounds,
    center: { latitude: (mapData.bounds.minLatitude + mapData.bounds.maxLatitude) / 2,
      longitude: (mapData.bounds.minLongitude + mapData.bounds.maxLongitude) / 2 },
    boundary: {
      type: 'Polygon', coordinates: [mapData.boundary], source: 'OpenStreetMap way/303420709', status: 'mapped'

    }
  }
}

const roleRouteMap = {
  visitor: 'story-1',
  student: 'story-2',
  party: 'story-2',
  team: 'story-2',
  senior: 'story-1',
  elder: 'story-3'
}

const rolePackageMap = {
  visitor: 'package-1',
  student: 'package-2',
  party: 'package-2',
  team: 'package-2',
  senior: 'package-1',
  elder: 'package-3'
}

function getVillageGuidePlan(villageId, routeId = '') {
  const routes = contentDb.getVillageRoutes(villageId)
  const route = (routeId && routes.find((item) => item.id === routeId)) || routes[0]
  if (!route || !route.moments) return { route: [] }
  return {
    route: route.moments.map((m, i) => ({
      id: `step-${i + 1}`,
      spotId: m.spotId,
      instruction: m.title
    }))
  }
}

function getVillageGeoZone(villageId) {
  return geoZones[villageId] || geoZones['wuxi-lingshan-scenic-area']
}

function getScenicManifest(villageId) {
  const village = getVillageById(villageId)
  const zone = getVillageGeoZone(villageId)
  return {
    id: village && village.id,
    name: village && (village.name || village.displayName),
    displayName: village && (village.name || village.displayName),
    center: zone.center,
    bounds: zone.bounds,
    boundary: zone.boundary || { bounds: zone.bounds, source: 'legacy_bounds', status: 'estimated', confidence: 0.25 },
    sourceVersions: { manifest: '1.0', boundary: zone.boundary ? zone.boundary.version : 'legacy' },
    styleProfile: 'scenic-blue-white-v1'
  }
}

function getVillageNarrative(villageId) {
  const spots = contentDb.getVillageSpots(villageId)
  const mapPoints = spots.map(function (spot) {
    const structured = spot.structured || {}
    return {
      refSpotId: spot.id,
      title: spot.name,
      name: spot.name,
      category: structured.category || 'scenic',
      summary: spot.storyValue || structured.audioFocus || spot.name
    }
  })
  return { mapPoints: mapPoints, cultureCards: [], historyFigures: [], routeMoments: [] }
}

function getRoleRouteId(roleId, villageId) {
  const routes = contentDb.getVillageRoutes(villageId)
  if (!routes.length) return ''
  if (roleId === 'student' || roleId === 'party' || roleId === 'team') return (routes.find((item) => /文化|深度/.test(item.name)) || routes[0]).id
  if (roleId === 'senior' || roleId === 'elder') return (routes.find((item) => /亲子|轻松|慢游/.test(item.name)) || routes[0]).id
  return routes[0].id
}

function getRoleTaskId(roleId, villageId) {
  const packages = getVillageTaskPackages(villageId)
  if (!packages.length) return ''
  if (roleId === 'student' || roleId === 'party' || roleId === 'team') return (packages.find((item) => /研学/.test(item.name)) || packages[0]).id
  if (roleId === 'senior' || roleId === 'elder') return (packages.find((item) => /长辈/.test(item.name)) || packages[0]).id
  return packages[0].id
}

function getMemoryAssets() {
  return memoryAssets
}

module.exports = {
  getAllVillages,
  getEnabledVillages,
  getDefaultVillage,
  getVillageById,
  getVillageStoryLines,
  getVillageTaskPackages,
  getVillageSpots,
  getVillageServices,
  getVillagePlaces,
  getPlaceById,
  getVillageGuidePlan,
  getVillageGeoZone,
  getScenicManifest,
  getVillageNarrative,
  getRoleRouteId,
  getRoleTaskId,
  getSpotById,
  getTaskPackageById,
  getStoryLineById,
  getRouteSpots,
  getMemoryAssets
}
