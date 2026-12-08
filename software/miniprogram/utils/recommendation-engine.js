const { getDistanceMeters } = require('./geo')

const DEFAULT_WEIGHTS = {
  distance: 0.3,
  rating: 0.25,
  relevance: 0.2,
  accessibility: 0.15,
  trust: 0.1
}

const ROLE_WEIGHTS = {
  visitor: { distance: 0.3, rating: 0.3, relevance: 0.2, accessibility: 0.1, trust: 0.1 },
  senior: { distance: 0.25, rating: 0.15, relevance: 0.15, accessibility: 0.35, trust: 0.1 },
  family: { distance: 0.2, rating: 0.2, relevance: 0.3, accessibility: 0.2, trust: 0.1 },
  student: { distance: 0.15, rating: 0.15, relevance: 0.35, accessibility: 0.1, trust: 0.25 }
}

const TRUST_SCORES = {
  official: 1,
  curated: 0.92,
  field_verified: 0.9,
  amap: 0.75,
  local_seed: 0.55,
  user_generated: 0.45
}

function clamp(value, min = 0, max = 1) {
  return Math.max(min, Math.min(max, value))
}

function resolveAudience(context = {}) {
  const role = String(context.role || context.roleId || '').toLowerCase()
  const query = String(context.query || '')
  if (context.seniorMode || /senior|elder/.test(role) || /长辈|老人|少走路|无障碍/.test(query)) return 'senior'
  if (/亲子|孩子|儿童|家庭/.test(query) || role === 'family') return 'family'
  if (/student|study/.test(role) || /研学|文化|讲解深度/.test(query)) return 'student'
  return 'visitor'
}

function resolveWeights(context = {}, customWeights) {
  return customWeights || ROLE_WEIGHTS[resolveAudience(context)] || DEFAULT_WEIGHTS
}

function buildReason({ distance, rating, relevance, accessibility, trust }, audience) {
  const reasons = []
  if (distance >= 0.65) reasons.push('距离较近')
  if (audience === 'senior' && accessibility >= 0.75) reasons.push('适合长辈')
  else if (audience === 'family' && relevance >= 0.7) reasons.push('适合亲子')
  else if (audience === 'student' && relevance >= 0.7) reasons.push('文化内容丰富')
  if (rating >= 0.8) reasons.push('评分较好')
  if (trust >= 0.75) reasons.push('来源可靠')
  if (!reasons.length) reasons.push('与当前需求匹配')
  return reasons.slice(0, 3).join(' · ')
}

function scorePlace(place, context = {}, customWeights) {
  const audience = resolveAudience(context)
  const weights = resolveWeights(context, customWeights)
  const distanceMeters = context.location && Number.isFinite(place.latitude) && Number.isFinite(place.longitude)
    ? getDistanceMeters(context.location, place)
    : Number(place.distanceMeters || 3000)
  const distance = 1 - clamp(distanceMeters / Math.max(500, Number(context.maxDistance || 5000)))
  const rating = place.reviewCount ? clamp(Number(place.rating || 0) / 5) : 0.5
  const query = String(context.query || '').toLowerCase()
  const searchable = String(place.searchableText || `${place.name || ''} ${place.type || ''} ${place.summary || ''}`).toLowerCase()
  const relevance = query && searchable.includes(query) ? 1 : query ? 0.55 : 0.75
  const accessibility = place.accessible || /无障碍|电梯|休息|卫生间|停车|游客中心|室内/.test(searchable) ? 1 : 0.55
  const trust = TRUST_SCORES[place.sourceType] || (place.verificationStatus === 'content_verified' ? 0.9 : 0.55)
  const score = distance * weights.distance
    + rating * weights.rating
    + relevance * weights.relevance
    + accessibility * weights.accessibility
    + trust * weights.trust
  const scoreReasons = { distance, rating, relevance, accessibility, trust }
  return {
    ...place,
    recommendationScore: Math.round(score * 100),
    recommendationAudience: audience,
    recommendationReason: buildReason(scoreReasons, audience),
    recommendationFormula: `距离${Math.round(weights.distance * 100)}% + 适配度${Math.round((weights.relevance + weights.accessibility) * 100)}% + 评分${Math.round(weights.rating * 100)}% + 来源${Math.round(weights.trust * 100)}%`,
    scoreReasons
  }
}

function rankPlaces(places = [], context = {}, limit = 10) {
  return places.map((place) => scorePlace(place, context))
    .sort((left, right) => right.recommendationScore - left.recommendationScore)
    .slice(0, limit)
}

module.exports = { DEFAULT_WEIGHTS, ROLE_WEIGHTS, TRUST_SCORES, resolveAudience, resolveWeights, scorePlace, rankPlaces }
