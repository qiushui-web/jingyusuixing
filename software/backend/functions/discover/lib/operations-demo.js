const { buildVisitorJourneyFixtures } = require('./visitor-journey-fixtures')
const { buildInitialOperationsData } = require('./operations-demo-data')

const COLLECTION = 'operations_demo_batches'
const BATCH_ID = 'visitor-demo-v1'

// One isolated document makes seeding idempotent and batch removal atomic.
async function operationsDemo(db, { mode, canManage, now = Date.now() }) {
  if (!['read', 'initialize', 'remove'].includes(mode)) return { error: 'invalid_demo_action' }
  if (mode !== 'read' && !canManage) return { error: 'admin_required', message: '仅管理员可初始化或删除演示批次。' }
  if (mode === 'initialize') {
    try { await db.createCollection(COLLECTION) } catch (error) {
      if (!/exist|已存在/i.test(String(error.errMsg || error.message || ''))) throw error
    }
    const fixtures = buildVisitorJourneyFixtures(now)
    const snapshot = buildInitialOperationsData(now)
    const metadata = { experienceData: true, experienceBatchId: BATCH_ID }
    const mark = (items) => items.map((item) => ({ ...item, ...metadata }))
    await db.collection(COLLECTION).doc(BATCH_ID).set({ data: {
      ...metadata, generatedAt: now,
      users: mark(fixtures.users), logs: mark(fixtures.logs), reviews: mark(fixtures.reviews),
      snapshot: { ...snapshot, recentLogs: mark(snapshot.recentLogs), recentReviews: mark(snapshot.recentReviews) }
    } })
    return { success: true, batchId: BATCH_ID, users: fixtures.users.length, logs: fixtures.logs.length, reviews: fixtures.reviews.length }
  }
  if (mode === 'remove') {
    await db.collection(COLLECTION).doc(BATCH_ID).remove()
    return { success: true, batchId: BATCH_ID }
  }
  let result
  try { result = await db.collection(COLLECTION).doc(BATCH_ID).get() } catch (error) {
    if (/not.?exist|not.?found|不存在|DATABASE_COLLECTION_NOT_EXIST|DATABASE_DOCUMENT_NOT_EXIST/i.test(String(error.errMsg || error.message || ''))) {
      return { error: 'demo_not_initialized', message: '云端演示数据尚未初始化，请管理员点击“同步模拟数据到云端”。' }
    }
    throw error
  }
  const batch = result.data
  if (!batch || batch.experienceData !== true || batch.experienceBatchId !== BATCH_ID || !batch.snapshot) return { error: 'demo_not_initialized' }
  return {
    ...batch.snapshot, canManage, dataMode: 'demo', dataModeLabel: '云端模拟演示数据',
    dataModeNote: '当前展示云端模拟批次：76 位模拟游客；咨询、评价及耗时为合成样本，不计入真实统计。统计周期以批次生成时间为准。',
    demoBatchId: BATCH_ID, demoCloud: true
  }
}

module.exports = { operationsDemo, COLLECTION, BATCH_ID }
