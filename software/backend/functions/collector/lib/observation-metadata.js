// AMAP POI responses used here do not provide a verified source update timestamp.
// Keep observation time separate from publication/source time, including legacy backfill.
function buildObservationMetadata(item, source, existing, now, qualityChecks) {
  const firstSeenAt = existing && (existing.firstSeenAt || existing.createdAt || existing.collectedAt) || now
  return {
    collectedAt: now,
    fetchedAt: now,
    firstSeenAt,
    lastSeenAt: now,
    sourceUpdatedAt: null,
    sourceTimeStatus: 'unknown',
    observationSchemaVersion: 2,
    qualityStatus: 'passed',
    qualityChecks,
    collectionMethod: 'scheduled_incremental_api',
    dataLineage: { provider: 'amap', sourceKey: source.sourceKey, externalId: item.externalId }
  }
}
module.exports = { buildObservationMetadata }
