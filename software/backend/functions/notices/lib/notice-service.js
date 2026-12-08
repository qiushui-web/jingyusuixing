const crypto = require('crypto')
const { createKnowledgeStore } = require('./temporal-knowledge')
const { projectServices } = require('./service-projection')
const copy = (value) => JSON.parse(JSON.stringify(value))
const hash = (value) => crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex')
const nonempty = (value, max) => typeof value === 'string' && value.trim().length > 0 && value.length <= max
function createNoticeService({ repository, entities, adminOpenids = [], enabled = false, scenicAreaId = 'wuxi-lingshan-scenic-area', clock = () => new Date().toISOString() }) {
  const known = [...new Set(entities)].sort()
  const entityHash = hash(known)
  function restore(journal) {
    if (!journal || journal.schemaVersion !== 1 || !Array.isArray(journal.commands)
      || journal.revision !== journal.commands.length || (journal.entityHash && journal.entityHash !== entityHash)) throw new Error('JOURNAL_INVALID')
    const store = createKnowledgeStore({ entities: known })
    const facts = []
    const ids = new Set()
    for (const entry of journal.commands) {
      if (!entry || !nonempty(entry.requestId, 100) || ids.has(entry.requestId) || !nonempty(entry.actorId, 100)) throw new Error('JOURNAL_INVALID')
      ids.add(entry.requestId)
      const result = apply(store, entry, entry.at)
      if (entry.action === 'ingest') facts.push(result)
    }
    return { store, facts }
  }
  function apply(store, command, at) {
    const actor = { role: 'operator', actorId: command.actorId }
    if (command.action === 'ingest') return store.ingest(command.input, at)
    if (command.action === 'review') { store.review(command.factId, command.decision, actor, at); return null }
    if (command.action === 'revoke') { store.revoke(command.factId, actor, at); return null }
    throw new Error('INVALID_ACTION')
  }
  function entityList(input, fallback) {
    const values = input == null ? fallback : input
    if (!Array.isArray(values) || values.length > 50 || values.some((id) => !known.includes(id))) throw new Error('INVALID_ENTITIES')
    return [...new Set(values)]
  }
  function ingestInput(input) {
    if (input && nonempty(input.evidenceText, 4000)) {
      input = { ...input, contentHash: crypto.createHash('sha256').update(input.evidenceText).digest('hex') }
    }
    if (!input || !nonempty(input.sourceId, 100) || !nonempty(input.contentHash, 128)
      || !known.includes(input.entityId) || !Array.isArray(input.evidenceRefs) || input.evidenceRefs.length > 10
      || input.evidenceRefs.some((ref) => !nonempty(ref, 300))) throw new Error('INVALID_EXTRACTION')
    const result = {}
    for (const key of ['sourceId', 'contentHash', 'entityId', 'predicate', 'value', 'validFrom', 'validTo', 'publishedAt', 'visibility', 'openEndedConfirmed', 'supersedes', 'evidenceRefs', 'sourceUrl', 'sourceTitle', 'evidenceText']) {
      if (input[key] !== undefined) result[key] = input[key]
    }
    if (result.openEndedConfirmed != null && typeof result.openEndedConfirmed !== 'boolean') throw new Error('INVALID_EXTRACTION')
    for (const key of ['sourceUrl', 'sourceTitle', 'evidenceText']) {
      if (result[key] != null && !nonempty(result[key], key === 'evidenceText' ? 4000 : 500)) throw new Error('INVALID_EXTRACTION')
    }
    if (result.sourceUrl) {
      let url
      try { url = new URL(result.sourceUrl) } catch { throw new Error('INVALID_SOURCE_URL') }
      if (!['https:', 'http:'].includes(url.protocol)) throw new Error('INVALID_SOURCE_URL')
    }
    if (Buffer.byteLength(JSON.stringify(result)) > 10000) throw new Error('NOTICE_TOO_LARGE')
    return copy(result)
  }
  return {
    async handle(event = {}, context = {}) {
      if (!enabled) throw new Error('FEATURE_DISABLED')
      if (!nonempty(context.openid, 100)) throw new Error('IDENTITY_REQUIRED')
      if (event.scenicAreaId != null && event.scenicAreaId !== scenicAreaId) throw new Error('SCENIC_AREA_UNSUPPORTED')
      const admin = adminOpenids.includes(context.openid)
      const action = event.action
      if (action === 'publicSnapshot') {
        const ids = entityList(event.entityIds, known)
        const stops = entityList(event.routeStops, ids)
        const entityIds = [...new Set([...ids, ...stops])]
        const { store, facts } = restore(await repository.read())
        const now = clock()
        const snapshot = store.prepare({ asOf: now, recordedAsOf: now, role: 'visitor' })
        const latest = new Map(store.history().map((entry) => [entry.factId, entry.action]))
        const next = facts.filter((fact) => fact.visibility === 'public' && latest.get(fact.factId) === 'approved')
          .flatMap((fact) => [fact.validFrom, fact.validTo]).filter(Boolean).map(Date.parse).filter((time) => time > Date.parse(now))
        const validUntil = new Date(Math.min(Date.parse(now) + 30000, ...next)).toISOString()
        const views = projectServices(snapshot, { entityIds, routeStops: stops })
        const evidence = snapshot.facts.filter((fact) => entityIds.includes(fact.entityId)).map((fact) => ({
          factId: fact.factId, entityId: fact.entityId, sourceId: fact.sourceId,
          sourceTitle: fact.sourceTitle || '景区公告', sourceUrl: fact.sourceUrl || '',
          publishedAt: fact.publishedAt || null, validFrom: fact.validFrom, validTo: fact.validTo,
          evidenceRefs: fact.evidenceRefs
        }))
        return { success: true, revision: snapshot.revision, asOf: now, validUntil, views, evidence }
      }
      if (!admin) throw new Error('ADMIN_REQUIRED')
      if (action === 'list') {
        const journal = await repository.read()
        const { store, facts } = restore(journal)
        const latest = new Map(store.history().map((entry) => [entry.factId, entry.action]))
        return { success: true, revision: journal.revision,
          items: [...new Map(facts.map((fact) => [fact.factId, { ...fact, reviewState: latest.get(fact.factId) }])).values()], history: store.history() }
      }
      if (!['ingest', 'review', 'revoke'].includes(action)) throw new Error('INVALID_ACTION')
      if (!nonempty(event.requestId, 100)) throw new Error('REQUEST_ID_REQUIRED')
      if (!Number.isInteger(event.expectedRevision) || event.expectedRevision < 0) throw new Error('REVISION_REQUIRED')
      const command = { requestId: event.requestId, action, actorId: context.openid, expectedRevision: event.expectedRevision }
      if (action === 'ingest') command.input = ingestInput(event.input)
      else {
        if (!nonempty(event.factId, 100)) throw new Error('FACT_ID_REQUIRED')
        command.factId = event.factId
        if (action === 'review') command.decision = event.decision
      }
      const at = clock()
      return repository.transact((journal) => {
        const { store } = restore(journal)
        const existing = journal.commands.find((entry) => entry.requestId === command.requestId)
        if (existing) {
          const { at: previousAt, result: previousResult, ...previousCommand } = existing
          if (hash(previousCommand) !== hash(command)) throw new Error('REQUEST_ID_CONFLICT')
          return { journal, response: { success: true, result: copy(previousResult), revision: journal.revision, replayed: true } }
        }
        if (journal.revision !== event.expectedRevision) throw new Error('REVISION_CONFLICT')
        if (journal.commands.length >= 500) throw new Error('JOURNAL_CAPACITY_REACHED')
        const result = apply(store, command, at)
        const next = { schemaVersion: 1, entityHash, revision: journal.revision + 1, commands: [...journal.commands, { ...command, at, result }] }
        if (Buffer.byteLength(JSON.stringify(next)) > 512000) throw new Error('JOURNAL_CAPACITY_REACHED')
        return { journal: next, response: { success: true, result, revision: next.revision, replayed: false } }
      })
    }
  }
}
module.exports = { createNoticeService }
