const store = require('./runtime-store')

const DEFAULT_RECOMMENDED_LOCATION = {
  latitude: 31.4147,
  longitude: 120.0940,
  spotId: 'ls-001',
  spotName: '灵山大照壁'
}

function getRecommendedLocation() {
  const state = store.getState()
  if (!state.recommendedLocationEnabled) return null
  const location = state.recommendedLocation || DEFAULT_RECOMMENDED_LOCATION
  const latitude = Number(location.latitude)
  const longitude = Number(location.longitude)
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return { ...DEFAULT_RECOMMENDED_LOCATION }
  return { ...DEFAULT_RECOMMENDED_LOCATION, ...location, latitude, longitude }
}

function setRecommendedLocation(location = DEFAULT_RECOMMENDED_LOCATION) {
  const state = store.getState()
  store.saveState({
    ...state,
    recommendedLocationEnabled: true,
    recommendedLocation: { ...DEFAULT_RECOMMENDED_LOCATION, ...location }
  })
  return getRecommendedLocation()
}

function disableRecommendedLocation() {
  const state = store.getState()
  store.saveState({ ...state, recommendedLocationEnabled: false })
}

function requestLocation({ success, fail } = {}) {
  const recommendedLocation = getRecommendedLocation()
  if (recommendedLocation) {
    if (typeof success === 'function') setTimeout(() => {
      const value = { ...recommendedLocation, isRecommended: true, source: 'recommended', updatedAt: Date.now() }
      store.saveLocation(value)
      success(value)
    }, 0)
    return
  }
  if (typeof wx.getLocation !== 'function') {
    if (typeof fail === 'function') fail({ errMsg: 'getLocation is not supported' })
    return
  }
  wx.getLocation({
    type: 'gcj02',
    success(location) {
      const value = { ...location, source: 'realtime', updatedAt: Date.now() }
      store.saveLocation(value)
      if (typeof success === 'function') success(value)
    },
    fail
  })
}

function positionCaption(point) {
  const { bounds } = require('../data/lingshan-map')
  if (point.latitude < bounds.minLatitude || point.latitude > bounds.maxLatitude ||
      point.longitude < bounds.minLongitude || point.longitude > bounds.maxLongitude) return '当前位置在导览图范围外'
  return point.accuracy > 0 ? '定位精度约 ' + Math.round(point.accuracy) + ' 米' : '已获取手机位置'
}

module.exports = { positionCaption, DEFAULT_RECOMMENDED_LOCATION, getRecommendedLocation, setRecommendedLocation, disableRecommendedLocation, requestLocation }
