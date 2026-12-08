// Normalize map viewport events at the UI boundary. The scenic bounds are
// used for overview fitting only; they are not a drag fence.
function normalizeMapRegion(detail = {}, options = {}) {
  if (detail.type && detail.type !== 'end') return null
  const center = detail.centerLocation || detail.center || null
  const latitude = Number(center && center.latitude)
  const longitude = Number(center && center.longitude)
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null
  const minScale = Number.isFinite(Number(options.minScale)) ? Number(options.minScale) : 14
  const maxScale = Number.isFinite(Number(options.maxScale)) ? Number(options.maxScale) : 16
  const rawScale = Number(detail.scale)
  const scale = Number.isFinite(rawScale) ? Math.max(minScale, Math.min(maxScale, rawScale)) : null
  return { center: { latitude, longitude }, ...(scale == null ? {} : { scale }) }
}

module.exports = { normalizeMapRegion }
