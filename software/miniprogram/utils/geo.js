/**
 * 地理位置工具函数
 * 提供距离计算、坐标格式化等通用功能
 */
const EARTH_RADIUS_METERS = 6371000

/** Haversine 公式计算两点地表距离 */
function getDistanceMeters(a, b) {
  if (!a || !b) return Infinity
  const toRad = (value) => value * Math.PI / 180
  const dLat = toRad(b.latitude - a.latitude)
  const dLng = toRad(b.longitude - a.longitude)
  const lat1 = toRad(a.latitude)
  const lat2 = toRad(b.latitude)
  const h = Math.sin(dLat / 2) * Math.sin(dLat / 2)
    + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) * Math.sin(dLng / 2)
  return 2 * EARTH_RADIUS_METERS * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h))
}

/** 人性化距离显示 */
function formatDistance(meters) {
  if (!Number.isFinite(meters)) return '待定位'
  if (meters < 1000) return `${Math.round(meters)}米`
  return `${(meters / 1000).toFixed(1)}公里`
}

/** 紧凑距离显示（地图标注/callout 用）：350m / 1.2km */
function formatDistanceShort(meters) {
  const value = Number(meters)
  if (!Number.isFinite(value) || value <= 0) return '0m'
  return value >= 1000 ? `${(value / 1000).toFixed(1)}km` : `${Math.round(value)}m`
}

/** 坐标格式化为 "纬度, 经度" */
function formatCoordinateLabel(latitude, longitude) {
  if (typeof latitude !== 'number' || typeof longitude !== 'number') return ''
  return `${latitude.toFixed(6)}, ${longitude.toFixed(6)}`
}

module.exports = {
  getDistanceMeters,
  formatDistance,
  formatDistanceShort,
  formatCoordinateLabel
}
