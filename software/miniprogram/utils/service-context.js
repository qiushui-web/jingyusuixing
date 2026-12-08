function makeTraceId() {
  return `trace-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
}

function normalizeLocation(location, fallback = null) {
  const source = location || fallback || {}
  const latitude = Number(source.latitude)
  const longitude = Number(source.longitude)
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null
  return {
    latitude,
    longitude,
    accuracy: Number.isFinite(Number(source.accuracy)) ? Number(source.accuracy) : null,
    source: String(source.source || (source.isRecommended ? 'recommended' : 'unknown')),
    updatedAt: Number(source.updatedAt || Date.now())
  }
}

function buildServiceContext(state = {}, overrides = {}) {
  const flow = state.journeyFlow || {}
  const currentSession = state.currentSession || {}
  const context = {
    traceId: String(overrides.traceId || makeTraceId()),
    sessionId: String(overrides.sessionId || currentSession.sessionId || `session-${Date.now()}`),
    userScopeId: String(overrides.userScopeId || currentSession.userScopeId || state.userScopeId || 'anonymous'),
    villageId: String(overrides.villageId || state.selectedVillageId || 'wuxi-lingshan-scenic-area'),
    villageName: String(overrides.villageName || state.selectedVillageName || '无锡灵山圣境'),
    role: String(overrides.role || state.selectedRole || 'visitor'),
    routeId: String(overrides.routeId || state.activeRouteId || ''),
    taskPackageId: String(overrides.taskPackageId || state.activePackageId || ''),
    spotId: String(overrides.spotId || flow.currentSpotId || ''),
    currentSpotId: String(overrides.currentSpotId || flow.currentSpotId || ''),
    nextSpotId: String(overrides.nextSpotId || flow.nextSpotId || ''),
    stage: String(overrides.stage || flow.stage || 'planning'),
    completedSpotIds: Array.isArray(overrides.completedSpotIds || flow.completedSpotIds)
      ? (overrides.completedSpotIds || flow.completedSpotIds).slice(0, 200)
      : [],
    location: normalizeLocation(overrides.location, state.lastKnownLocation),
    entry: String(overrides.entry || 'unknown'),
    permissions: { ...(state.permissions || {}), ...(overrides.permissions || {}) },
    lastAction: String(overrides.lastAction || flow.lastFeature || '')
  }
  return context
}

function withLocation(context, location) {
  return { ...context, location: normalizeLocation(location, context && context.location), traceId: makeTraceId() }
}

module.exports = { buildServiceContext, normalizeLocation, withLocation, makeTraceId }
