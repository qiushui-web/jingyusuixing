const crypto = require('node:crypto')

const copy = (value) => JSON.parse(JSON.stringify(value))
function time(value, name) {
  if (typeof value !== 'string' || !/(Z|[+-]\d{2}:\d{2})$/.test(value) || !Number.isFinite(Date.parse(value))) {
    throw new Error(`INVALID_TIME:${name}`)
  }
  return Date.parse(value)
}

// Isolated in-memory research store. No cloud database or visitor page is mutated.
function createKnowledgeStore({ entities = [] } = {}) {
  const knownEntities = new Set(entities)
  const facts = []
  const audit = []
  const prepared = new Map()
  const activated = new Map()
  let activeId = null
  let revision = 0
  let lastRecorded = -Infinity

  function record(action, factId, at, actorId = null) {
    const timestamp = time(at, 'recordedAt')
    if (timestamp < lastRecorded) throw new Error('NON_MONOTONIC_RECORD_TIME')
    lastRecorded = timestamp
    audit.push({ action, factId, recordedAt: at, actorId })
    revision += 1
  }
  function role(context) {
    if (!context || context.role !== 'operator' || !context.actorId) throw new Error('REVIEW_FORBIDDEN')
  }
  function find(id) {
    const fact = facts.find((item) => item.factId === id)
    if (!fact) throw new Error('FACT_NOT_FOUND')
    return fact
  }
  function state(id, recordedAsOf) {
    const events = audit.filter((event) => event.factId === id && time(event.recordedAt, 'recordedAt') <= recordedAsOf)
    return events.at(-1)?.action || 'absent'
  }
  return {
    ingest(input, at) {
      time(at, 'recordedAt')
      if (!input.sourceId || !input.contentHash || !input.entityId || input.predicate !== 'availability'
        || !['open', 'closed'].includes(input.value) || !Array.isArray(input.evidenceRefs) || !input.evidenceRefs.length
        || input.evidenceRefs.some((ref) => typeof ref !== 'string' || !ref.startsWith(`${input.sourceId}:`))) {
        throw new Error('INVALID_EXTRACTION')
      }
      const start = time(input.validFrom, 'validFrom')
      if (input.validTo != null && time(input.validTo, 'validTo') <= start) throw new Error('INVALID_INTERVAL')
      if (input.publishedAt != null) time(input.publishedAt, 'publishedAt')
      if (input.visibility != null && !['public', 'admin'].includes(input.visibility)) throw new Error('INVALID_VISIBILITY')
      const duplicate = facts.find((fact) => fact.sourceId === input.sourceId && fact.contentHash === input.contentHash
        && fact.entityId === input.entityId && fact.predicate === input.predicate)
      if (duplicate) {
        const fields = ['value', 'validFrom', 'validTo', 'publishedAt', 'supersedes']
        if (fields.some((key) => (duplicate[key] ?? null) !== (input[key] ?? null))
          || duplicate.visibility !== (input.visibility || 'public')) throw new Error('DUPLICATE_EXTRACTION_CONFLICT')
        return copy(duplicate)
      }
      const factId = `fact-${facts.length + 1}`
      record('pending', factId, at)
      const fact = { ...copy(input), factId, recordedAt: at, visibility: input.visibility || 'public' }
      facts.push(fact)
      return copy(fact)
    },
    review(id, decision, context, at) {
      role(context)
      const fact = find(id)
      if (!['approved', 'rejected'].includes(decision)) throw new Error('INVALID_REVIEW')
      if (state(id, time(at, 'reviewedAt')) !== 'pending') throw new Error('NOT_PENDING')
      if (decision === 'approved') {
        if (!knownEntities.has(fact.entityId)) throw new Error('ENTITY_UNRESOLVED')
        if (fact.validTo == null && !fact.openEndedConfirmed) throw new Error('END_TIME_UNCONFIRMED')
        if (fact.supersedes) {
          const previous = find(fact.supersedes)
          if (previous.entityId !== fact.entityId || previous.predicate !== fact.predicate
            || previous.visibility !== fact.visibility || state(previous.factId, time(at, 'reviewedAt')) !== 'approved'
            || !previous.publishedAt || !fact.publishedAt
            || time(fact.publishedAt, 'publishedAt') <= time(previous.publishedAt, 'publishedAt')) {
            throw new Error('INVALID_SUPERSESSION')
          }
        }
      }
      record(decision, id, at, context.actorId)
    },
    revoke(id, context, at) {
      role(context)
      find(id)
      if (state(id, time(at, 'revokedAt')) !== 'approved') throw new Error('NOT_APPROVED')
      record('revoked', id, at, context.actorId)
    },
    prepare({ asOf, recordedAsOf, role: requesterRole = 'visitor' }) {
      if (!['visitor', 'operator'].includes(requesterRole)) throw new Error('INVALID_ROLE')
      const effective = time(asOf, 'asOf')
      const recorded = time(recordedAsOf, 'recordedAsOf')
      let eligible = facts.filter((fact) => state(fact.factId, recorded) === 'approved'
        && (requesterRole === 'operator' || fact.visibility === 'public')
        && time(fact.validFrom, 'validFrom') <= effective
        && (fact.validTo == null || effective < time(fact.validTo, 'validTo')))
      const replaced = new Set(eligible.map((fact) => fact.supersedes).filter(Boolean))
      eligible = eligible.filter((fact) => !replaced.has(fact.factId))
      const grouped = new Map()
      for (const fact of eligible) {
        const key = `${fact.entityId}:${fact.predicate}`
        grouped.set(key, [...(grouped.get(key) || []), fact])
      }
      const accepted = []
      const conflicts = []
      for (const [key, group] of grouped) {
        if (new Set(group.map((fact) => fact.value)).size > 1) conflicts.push({ key, factIds: group.map((fact) => fact.factId) })
        else accepted.push(...group)
      }
      const payload = { asOf, recordedAsOf, role: requesterRole, facts: accepted, conflicts, revision, baseActiveId: activeId }
      const knowledgeSnapshotId = crypto.createHash('sha256').update(JSON.stringify(payload)).digest('hex')
      const snapshot = { ...payload, knowledgeSnapshotId }
      prepared.set(knowledgeSnapshotId, copy(snapshot))
      return copy(snapshot)
    },
    activate(snapshot, { availableChannels = ['discover', 'qa', 'route'] } = {}) {
      const trusted = prepared.get(snapshot.knowledgeSnapshotId)
      if (!trusted || JSON.stringify(trusted) !== JSON.stringify(snapshot)) throw new Error('INVALID_SNAPSHOT')
      if (trusted.role !== 'visitor') throw new Error('NON_PUBLIC_SNAPSHOT')
      if (trusted.revision !== revision || trusted.baseActiveId !== activeId) throw new Error('STALE_SNAPSHOT')
      if (['discover', 'qa', 'route'].some((channel) => !availableChannels.includes(channel))) throw new Error('ACTIVATION_INCOMPLETE')
      activated.set(snapshot.knowledgeSnapshotId, copy(trusted))
      activeId = snapshot.knowledgeSnapshotId
      return activeId
    },
    read(channel) {
      if (!['discover', 'qa', 'route'].includes(channel)) throw new Error('INVALID_CHANNEL')
      return activeId ? copy(activated.get(activeId)) : null
    },
    rollback(id) {
      if (!activated.has(id)) throw new Error('SNAPSHOT_NOT_ACTIVATED')
      activeId = id
      return this.read('discover')
    },
    history() { return copy(audit) }
  }
}

module.exports = { createKnowledgeStore }
