const { village, spots, routes } = require('../../../../miniprogram/utils/lingshan-content')

const RELATION_TYPES = new Set(['belongs_to', 'includes', 'nearby'])
const SPOT_ALIASES = Object.freeze({
  'ls-003': ['九龙灌浴广场', '九龙浴太子'],
  'ls-006': ['祥符寺', '祥符禅寺'],
  'ls-007': ['大佛', '灵山大佛'],
  'ls-009': ['梵宫', '灵山梵宫'],
  'ls-010': ['坛城', '五印坛城']
})

function buildCanonicalOntology({ area = village, places = spots, itineraries = routes } = {}) {
  const entities = []
  const relations = []
  const placeByName = new Map()

  entities.push({ id: `${area.id}:area`, type: 'scenic_area', name: area.name, aliases: [area.name] })
  places.forEach((place) => {
    const entity = {
      id: `${area.id}:spot:${place.id}`,
      type: 'spot',
      name: place.name,
      aliases: Array.from(new Set([place.name, ...(place.aliases || []), ...(SPOT_ALIASES[place.id] || [])].map(String).filter(Boolean))),
      source: place.sourceTitle || area.sourceTitle || ''
    }
    entities.push(entity)
    placeByName.set(place.name, entity)
    relations.push({ from: entity.id, to: `${area.id}:area`, type: 'belongs_to' })
  })

  itineraries.forEach((route) => {
    const routeEntity = {
      id: `${area.id}:route:${route.id}`,
      type: 'route',
      name: route.name,
      aliases: [route.name]
    }
    entities.push(routeEntity)
    ;(route.moments || []).forEach((moment, index) => {
      const place = places.find((candidate) => candidate.id === moment.spotId)
      if (place) relations.push({ from: routeEntity.id, to: `${area.id}:spot:${place.id}`, type: 'includes', position: index + 1 })
    })
  })

  places.forEach((place) => {
    ;(place.nearbySpots || []).forEach((name) => {
      const target = placeByName.get(name)
      if (target) relations.push({ from: `${area.id}:spot:${place.id}`, to: target.id, type: 'nearby' })
    })
  })

  return { schemaVersion: 1, villageId: area.id, entities, relations }
}

function validateRelation(relation, entityIds) {
  return Boolean(relation && entityIds.has(relation.from) && entityIds.has(relation.to) && RELATION_TYPES.has(relation.type))
}

function expandQueryWithOntology(query, ontology, options = {}) {
  const source = String(query || '').trim()
  if (!source || !ontology || !Array.isArray(ontology.entities)) return { terms: [], entityIds: [] }
  const normalized = source.toLowerCase().replace(/\s+/g, '')
  const entities = ontology.entities
    .filter((entity) => entity && entity.id && entity.name)
    .sort((left, right) => String(right.name).length - String(left.name).length)
  const matched = entities.filter((entity) => [entity.name, ...(entity.aliases || [])]
    .some((alias) => String(alias || '').trim().length > 1 && normalized.includes(String(alias).toLowerCase().replace(/\s+/g, ''))))
  if (!matched.length) return { terms: [], entityIds: [] }

  const routeIntent = /(怎么走|怎么去|路线|怎么逛|游览顺序|行程|周边|附近)/.test(source)
  if (!routeIntent) return { terms: [], entityIds: matched.map((entity) => entity.id) }

  const nearbyIntent = /(周边|附近)/.test(source)
  const maxExpansions = Math.max(0, Math.min(8, Number(options.maxExpansions) || 4))
  const byId = new Map(entities.map((entity) => [entity.id, entity]))
  const entityIds = new Set(byId.keys())
  const matchedIds = new Set(matched.map((entity) => entity.id))
  const relatedIds = (ontology.relations || [])
    .filter((relation) => validateRelation(relation, entityIds))
    .filter((relation) => matchedIds.has(relation.from) || matchedIds.has(relation.to))
    .filter((relation) => relation.type === 'includes' || (nearbyIntent && relation.type === 'nearby'))
    .sort((left, right) => Number(left.position || 0) - Number(right.position || 0))
    .map((relation) => matchedIds.has(relation.from) ? relation.to : relation.from)

  const terms = []
  const seen = new Set(matchedIds)
  for (const id of relatedIds) {
    const entity = byId.get(id)
    if (!entity || seen.has(id) || entity.type === 'scenic_area') continue
    seen.add(id)
    terms.push(entity.name)
    if (terms.length >= maxExpansions) break
  }
  return { terms, entityIds: matched.map((entity) => entity.id) }
}

module.exports = { RELATION_TYPES, buildCanonicalOntology, expandQueryWithOntology, validateRelation }
