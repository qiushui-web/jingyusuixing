function toDisplayText(value, fallback = '') {
  if (value == null) return fallback
  if (typeof value === 'string' || typeof value === 'number') return String(value).trim() || fallback
  if (Array.isArray(value)) return value.map((item) => toDisplayText(item)).filter(Boolean).join('、') || fallback
  if (typeof value === 'object') {
    return toDisplayText(value.name || value.title || value.label || value.description || value.desc || value.value, fallback)
  }
  return fallback
}

function toDisplayList(value) {
  return (Array.isArray(value) ? value : []).map((item) => toDisplayText(item)).filter(Boolean)
}

function decorateRoute(route = {}) {
  return {
    ...route,
    name: toDisplayText(route.name, '景区路线'),
    fitFor: toDisplayText(route.fitFor, '适合普通游客'),
    duration: toDisplayText(route.duration, '时间灵活'),
    core: toDisplayText(route.core),
    gains: toDisplayList(route.gains),
    stages: toDisplayList(route.stages)
  }
}

function decorateSpot(spot = {}) {
  const structured = { ...(spot.structured || {}) }
  return {
    ...spot,
    name: toDisplayText(spot.name, '景区点位'),
    intro: toDisplayText(spot.intro),
    storyValue: toDisplayText(spot.storyValue),
    highlights: toDisplayList(spot.highlights),
    watchPoints: toDisplayList(spot.watchPoints),
    historyFacts: toDisplayList(spot.historyFacts),
    photoAnalysis: toDisplayList(spot.photoAnalysis),
    serviceGuide: toDisplayList(spot.serviceGuide),
    tasks: toDisplayList(spot.tasks),
    structured: {
      ...structured,
      category: toDisplayText(structured.category),
      routeRole: toDisplayText(structured.routeRole),
      audioFocus: toDisplayText(structured.audioFocus),
      nearbySpots: toDisplayList(structured.nearbySpots),
      nearbyServices: toDisplayList(structured.nearbyServices),
      askable: toDisplayList(structured.askable)
    }
  }
}

function decoratePackage(taskPackage = {}) {
  return { ...taskPackage }
}

module.exports = { decorateRoute, decorateSpot, decoratePackage, toDisplayText, toDisplayList }
