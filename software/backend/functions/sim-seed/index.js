/*
 * 模拟游客数据写入云函数
 * 将 100 位模拟游客、90 天全链路数据分批写入独立集合，便于运营看板或 BI 查询。
 * 所有记录带有 simulated: true 与 batchId，可整批删除。
 */

const cloud = require('../../cloud.cjs')
const { buildSimulatedDataset, BATCH_ID } = require('./lib/simulator')
const { buildKnowledgeDocuments, BATCH_ID: KNOWLEDGE_BATCH_ID } = require('./lib/knowledge-fixtures')

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })

const db = cloud.database()
const COLLECTIONS = {
  meta: 'sim_meta',
  users: 'sim_users',
  sessions: 'sim_sessions',
  events: 'sim_events',
  reviews: 'sim_reviews',
  dailyStats: 'sim_daily_stats',
  poiStats: 'sim_poi_stats',
  knowledge: 'knowledge_documents'
}

let cachedDataset = null
let cachedEndAt = 0

function datasetFor(endAt) {
  if (!cachedDataset || cachedEndAt !== endAt) {
    cachedDataset = buildSimulatedDataset({ endAt, userCount: 100, days: 90 })
    cachedEndAt = endAt
  }
  return cachedDataset
}

async function ensureCollection(name) {
  try {
    await db.createCollection(name)
  } catch (error) {
    const message = String(error.errMsg || error.message || '')
    if (!/exist|已存在/i.test(message)) throw error
  }
}

async function writeItems(collection, items) {
  const clean = items.map((item) => {
    const copy = { ...item }
    delete copy._id
    return copy
  })
  let written = 0
  for (let index = 0; index < items.length; index += 20) {
    const slice = items.slice(index, index + 20)
    await Promise.all(slice.map((item, offset) => db.collection(collection)
      .doc(item._id)
      .set({ data: clean[index + offset] })))
    written += slice.length
  }
  return written
}

async function removeBatch(collection, batchId = BATCH_ID) {
  let removed = 0
  for (let round = 0; round < 100; round += 1) {
    let result
    try {
      result = await db.collection(collection).where({ batchId }).remove()
    } catch (error) {
      if (/not.?exist|不存在|DATABASE_COLLECTION_NOT_EXIST/i.test(String(error.errMsg || error.message || ''))) return removed
      throw error
    }
    const count = (result.stats && result.stats.removed) || 0
    removed += count
    if (!count) break
  }
  return removed
}

function batchOf(collection) {
  return collection === COLLECTIONS.knowledge ? KNOWLEDGE_BATCH_ID : BATCH_ID
}

async function status() {
  const counts = {}
  for (const [key, name] of Object.entries(COLLECTIONS)) {
    try {
      const result = await db.collection(name).where({ batchId: batchOf(name) }).count()
      counts[key] = result.total
    } catch (error) {
      counts[key] = 0
    }
  }
  return { batchId: BATCH_ID, knowledgeBatchId: KNOWLEDGE_BATCH_ID, collections: COLLECTIONS, counts }
}

exports.main = async (event = {}) => {
  const { action = 'status', step = 'users', offset = 0, limit = 100, endAt } = event
  if (cloud.getWXContext().OPENID !== cloud.adminId) return { error: 'forbidden' }

  if (action === 'status') return status()

  if (action === 'reset') {
    const removed = {}
    for (const name of Object.values(COLLECTIONS)) {
      removed[name] = await removeBatch(name, batchOf(name))
    }
    return { success: true, batchId: BATCH_ID, removed }
  }

  if (action === 'whoami') {
    return { openid: cloud.getWXContext().OPENID || '' }
  }

  if (action === 'seed_knowledge') {
    const documents = buildKnowledgeDocuments(Number(endAt) || Date.now())
    await ensureCollection(COLLECTIONS.knowledge)
    const written = await writeItems(COLLECTIONS.knowledge, documents)
    return { success: true, batchId: KNOWLEDGE_BATCH_ID, written }
  }

  if (action === 'seed_all') {
    const allEndAt = Number(endAt) || Date.now()
    const allData = datasetFor(allEndAt)
    const order = ['meta', 'users', 'sessions', 'reviews', 'dailyStats', 'poiStats', 'events', 'knowledge']
    const sources = {
      meta: [COLLECTIONS.meta, [allData.meta]],
      users: [COLLECTIONS.users, allData.users],
      sessions: [COLLECTIONS.sessions, allData.sessions],
      reviews: [COLLECTIONS.reviews, allData.reviews],
      dailyStats: [COLLECTIONS.dailyStats, allData.dailyStats],
      poiStats: [COLLECTIONS.poiStats, allData.poiStats],
      events: [COLLECTIONS.events, allData.events],
      knowledge: [COLLECTIONS.knowledge, buildKnowledgeDocuments(allEndAt)]
    }
    const written = {}
    for (const key of order) {
      const [collection, items] = sources[key]
      await ensureCollection(collection)
      written[key] = await writeItems(collection, items)
    }
    return { success: true, batchId: BATCH_ID, written }
  }

  if (action !== 'seed') return { error: 'invalid_action' }

  const effectiveEndAt = Number(endAt) || Date.now()
  const dataset = datasetFor(effectiveEndAt)

  const plan = {
    meta: { collection: COLLECTIONS.meta, items: [dataset.meta] },
    users: { collection: COLLECTIONS.users, items: dataset.users },
    sessions: { collection: COLLECTIONS.sessions, items: dataset.sessions },
    events: { collection: COLLECTIONS.events, items: dataset.events },
    reviews: { collection: COLLECTIONS.reviews, items: dataset.reviews },
    dailyStats: { collection: COLLECTIONS.dailyStats, items: dataset.dailyStats },
    poiStats: { collection: COLLECTIONS.poiStats, items: dataset.poiStats },
    knowledge: { collection: COLLECTIONS.knowledge, items: buildKnowledgeDocuments(effectiveEndAt) }
  }[step]

  if (!plan) return { error: 'invalid_step' }

  await ensureCollection(plan.collection)
  const total = plan.items.length
  const start = Math.max(0, Number(offset) || 0)
  const size = Math.max(1, Math.min(100, Number(limit) || 100))
  const slice = plan.items.slice(start, start + size)
  const written = await writeItems(plan.collection, slice)

  return {
    success: true,
    batchId: BATCH_ID,
    step,
    collection: plan.collection,
    written,
    offset: start,
    nextOffset: start + written,
    total,
    done: start + written >= total
  }
}
