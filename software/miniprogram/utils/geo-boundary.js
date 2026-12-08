function isFiniteCoordinate(value) {
  return Number.isFinite(Number(value))
}

function normalizePoint(point) {
  if (!point) return null
  const latitude = Number(point.latitude)
  const longitude = Number(point.longitude)
  if (!isFiniteCoordinate(latitude) || !isFiniteCoordinate(longitude)) return null
  return { latitude, longitude }
}

function pointOnSegment(point, start, end, epsilon = 1e-10) {
  const cross = (point.longitude - start[0]) * (end[1] - start[1])
    - (point.latitude - start[1]) * (end[0] - start[0])
  if (Math.abs(cross) > epsilon) return false
  return point.longitude >= Math.min(start[0], end[0]) - epsilon
    && point.longitude <= Math.max(start[0], end[0]) + epsilon
    && point.latitude >= Math.min(start[1], end[1]) - epsilon
    && point.latitude <= Math.max(start[1], end[1]) + epsilon
}

function pointInRing(point, ring) {
  if (!Array.isArray(ring) || ring.length < 3) return false
  let inside = false
  for (let index = 0, previous = ring.length - 1; index < ring.length; previous = index++) {
    const current = ring[index]
    const prior = ring[previous]
    if (pointOnSegment(point, current, prior)) return true
    const intersects = ((current[1] > point.latitude) !== (prior[1] > point.latitude))
      && (point.longitude < (prior[0] - current[0]) * (point.latitude - current[1]) / (prior[1] - current[1]) + current[0])
    if (intersects) inside = !inside
  }
  return inside
}

function pointInPolygon(point, polygon) {
  const normalized = normalizePoint(point)
  if (!normalized || !Array.isArray(polygon) || !polygon.length) return false
  const [outer, ...holes] = polygon
  return pointInRing(normalized, outer) && !holes.some((ring) => pointInRing(normalized, ring))
}

function containsPoint(boundary, point) {
  const normalized = normalizePoint(point)
  if (!normalized || !boundary) return false
  if (boundary.type === 'Feature') return containsPoint(boundary.geometry, normalized)
  if (boundary.type === 'FeatureCollection') return (boundary.features || []).some((feature) => containsPoint(feature, normalized))
  if (boundary.type === 'Polygon') return pointInPolygon(normalized, boundary.coordinates)
  if (boundary.type === 'MultiPolygon') return (boundary.coordinates || []).some((polygon) => pointInPolygon(normalized, polygon))
  if (boundary.bounds) {
    const { minLatitude, maxLatitude, minLongitude, maxLongitude } = boundary.bounds
    return normalized.latitude >= Number(minLatitude)
      && normalized.latitude <= Number(maxLatitude)
      && normalized.longitude >= Number(minLongitude)
      && normalized.longitude <= Number(maxLongitude)
  }
  return false
}

function boundaryToPolygon(boundary) {
  if (!boundary) return []
  if (boundary.type === 'Feature') return boundaryToPolygon(boundary.geometry)
  if (boundary.type === 'Polygon') return boundary.coordinates || []
  if (boundary.type === 'MultiPolygon') return (boundary.coordinates || []).reduce((all, polygon) => all.concat(polygon), [])
  if (boundary.bounds) {
    const { minLatitude, maxLatitude, minLongitude, maxLongitude } = boundary.bounds
    return [[
      [Number(minLongitude), Number(minLatitude)],
      [Number(maxLongitude), Number(minLatitude)],
      [Number(maxLongitude), Number(maxLatitude)],
      [Number(minLongitude), Number(maxLatitude)],
      [Number(minLongitude), Number(minLatitude)]
    ]]
  }
  return []
}

module.exports = { normalizePoint, pointInRing, pointInPolygon, containsPoint, boundaryToPolygon }
