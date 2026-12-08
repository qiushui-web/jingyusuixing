const lingshanContent = require('./lingshan-content')

// 当前版本聚焦灵山景区，其他目的地资料独立维护。
const villages = [lingshanContent.village]
const routes = lingshanContent.routes
const spots = lingshanContent.spots
const services = lingshanContent.services
const taskPackages = lingshanContent.taskPackages

const villageIndex = new Map(villages.map((item) => [item.id, item]))
const routeIndex = new Map(routes.map((item) => [item.id, item]))
const spotIndex = new Map(spots.map((item) => [item.id, item]))
const serviceIndex = new Map(services.map((item) => [item.id, item]))
const taskPackageIndex = new Map(taskPackages.map((item) => [item.id, item]))

module.exports = {
  villages, routes, spots, services, taskPackages,
  villageById: (id) => villageIndex.get(id), routeById: (id) => routeIndex.get(id), spotById: (id) => spotIndex.get(id),
  serviceById: (id) => serviceIndex.get(id), taskPackageById: (id) => taskPackageIndex.get(id),
  getEnabledVillages: () => villages.filter((item) => item.managementGroup !== 'reserved'),
  getVillageSpots: (villageId) => spots.filter((item) => item.villageId === villageId),
  getVillageRoutes: (villageId) => routes.filter((item) => item.villageId === villageId),
  getVillageServices: (villageId) => services.filter((item) => item.villageId === villageId),
  getRouteSpots: (routeId) => { const route = routeIndex.get(routeId); return route ? route.moments.map((moment) => spotIndex.get(moment.spotId)).filter(Boolean) : [] },
  getSpotRoute: (spotId) => routes.find((route) => route.moments.some((moment) => moment.spotId === spotId))
}
