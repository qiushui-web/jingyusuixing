// All projections use one activated public snapshot. Unknown/conflicting states stay explicit.
function projectServices(snapshot, { entityIds, routeStops }) {
  if (!snapshot || snapshot.role !== 'visitor') throw new Error('PUBLIC_SNAPSHOT_REQUIRED')
  const states = entityIds.map((entityId) => {
    const related = snapshot.facts.filter((fact) => fact.entityId === entityId && fact.predicate === 'availability')
    const conflict = snapshot.conflicts.some((item) => item.key === `${entityId}:availability`)
    return { entityId, state: conflict ? 'conflict' : related[0]?.value || 'unknown',
      evidenceRefs: related.flatMap((fact) => fact.evidenceRefs) }
  })
  const stateById = new Map(states.map((item) => [item.entityId, item]))
  return {
    knowledgeSnapshotId: snapshot.knowledgeSnapshotId, asOf: snapshot.asOf,
    discover: states,
    qa: states.map((item) => ({ ...item, answer: item.state === 'closed' ? '当前有效公告显示临时关闭'
      : item.state === 'open' ? '当前有效公告显示开放' : '当前状态待核实，请向现场工作人员确认' })),
    route: routeStops.map((entityId) => ({ entityId,
      decision: stateById.get(entityId)?.state === 'closed' ? 'exclude'
        : stateById.get(entityId)?.state === 'open' ? 'allow' : 'verify',
      evidenceRefs: stateById.get(entityId)?.evidenceRefs || [] }))
  }
}
module.exports = { projectServices }
