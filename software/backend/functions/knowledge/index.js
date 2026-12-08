const cloud = require('../../cloud.cjs')
const performanceMetrics = require('../../performance-metrics.cjs')
const path = require('path')
const crypto = require('crypto')
const { chunkDocument, contentHash } = require('./lib/chunker')
const { hybridRetrieve, knowledgeAccessReason, prioritizeRouteMatches } = require('./lib/hybrid-retriever')
const { PRESETS, normalizeRuntimeConfig } = require('./lib/runtime-config')
const { createSiliconflowGateway } = require('./lib/siliconflow-gateway')
const { builtinDialogueChunks } = require('./lib/builtin-dialogue')
const { village, spots, routes } = require('../../../miniprogram/utils/lingshan-content')
const { buildCanonicalOntology, expandQueryWithOntology } = require('./lib/ontology')
const { buildWikiDraft, wikiPageAccessible } = require('./lib/wiki-page')

cloud.init()
const db = cloud.database()
const adminOpenids = String(process.env.ADMIN_OPENIDS || '').split(',').map((item) => item.trim()).filter(Boolean)
const gateway = createSiliconflowGateway()
const retrievalCache = new Map()
const canonicalOntology = buildCanonicalOntology({ area: village, places: spots, itineraries: routes })

const MODEL_DEFAULTS = Object.freeze({
  chatModel: process.env.SILICONFLOW_CHAT_MODEL || 'Qwen/Qwen2.5-7B-Instruct',
  summaryModel: process.env.SILICONFLOW_SUMMARY_MODEL || process.env.SILICONFLOW_CHAT_MODEL || 'Qwen/Qwen2.5-7B-Instruct',
  rewriteModel: process.env.SILICONFLOW_REWRITE_MODEL || process.env.SILICONFLOW_CHAT_MODEL || 'Qwen/Qwen2.5-7B-Instruct',
  embeddingModel: process.env.SILICONFLOW_EMBEDDING_MODEL || 'BAAI/bge-m3',
  rerankModel: process.env.SILICONFLOW_RERANK_MODEL || 'BAAI/bge-reranker-v2-m3',
  verifyModel: process.env.SILICONFLOW_VERIFY_MODEL || process.env.SILICONFLOW_CHAT_MODEL || 'Qwen/Qwen2.5-7B-Instruct'
})

function isAdmin() {
  const context = cloud.getWXContext()
  return adminOpenids.includes(context.OPENID)
}

function adminRequired() {
  if (!isAdmin()) {
    const error = new Error('admin_required')
    error.code = 'ADMIN_REQUIRED'
    error.retryable = false
    throw error
  }
}

function safeError(error) {
  return { code: error.code || 'KNOWLEDGE_FAILED', message: error.message || String(error), retryable: error.retryable !== false }
}

function localMetadata(chunk) {
  const text = String(chunk.content || '')
  const words = text.match(/[\u4e00-\u9fa5]{2,8}|[A-Za-z][A-Za-z0-9-]{1,20}/g) || []
  const keywords = Array.from(new Set(words)).slice(0, 8)
  return { summary: text.slice(0, 120), keywords, entities: keywords.filter((word) => /灵山|大佛|梵宫|坛城|九龙|禅寺|照壁|大道|佛掌|曼飞龙/.test(word)).slice(0, 5) }
}

async function getPublishedConfig() {
  try {
    const result = await db.collection('ai_runtime_configs').where({ status: 'published' }).orderBy('publishedAt', 'desc').limit(1).get()
    const record = result.data && result.data[0]
    if (record && record.config) return { ...MODEL_DEFAULTS, ...normalizeRuntimeConfig(record.config), configVersion: record.version || 'published' }
  } catch (error) {}
  return { ...MODEL_DEFAULTS, ...normalizeRuntimeConfig({ preset: 'balanced' }), configVersion: 'default-balanced' }
}

async function queryAll(collectionName, where, maxItems = 1000) {
  const items = []
  for (let offset = 0; offset < maxItems; offset += 100) {
    const page = await db.collection(collectionName).where(where).skip(offset).limit(Math.min(100, maxItems - offset)).get()
    const data = page.data || []
    items.push(...data)
    if (data.length < 100) break
  }
  return items
}

async function deleteDocumentChunks(documentId) {
  const chunks = await queryAll('knowledge_chunks', { documentId }, 1000)
  for (let index = 0; index < chunks.length; index += 20) {
    await Promise.all(chunks.slice(index, index + 20).map((chunk) => db.collection('knowledge_chunks').doc(chunk._id).remove().catch(() => null)))
  }
}

async function parseCloudDocument(document) {
  const downloaded = await cloud.downloadFile({ fileID: document.fileID })
  const buffer = downloaded.fileContent
  const extension = String(document.fileType || path.extname(document.title || '')).toLowerCase().replace(/^\./, '')
  if (extension === 'md' || extension === 'txt') return buffer.toString('utf8')
  if (extension === 'pdf') {
    const pdfParse = require('pdf-parse')
    const parsed = await pdfParse(buffer)
    return String(parsed.text || '')
  }
  if (extension === 'docx') {
    const mammoth = require('mammoth')
    const parsed = await mammoth.extractRawText({ buffer })
    return String(parsed.value || '')
  }
  throw Object.assign(new Error('unsupported_document_type'), { code: 'UNSUPPORTED_DOCUMENT_TYPE', retryable: false })
}

async function addInBatches(collectionName, records, batchSize = 20) {
  for (let index = 0; index < records.length; index += batchSize) {
    await Promise.all(records.slice(index, index + batchSize).map((data) => db.collection(collectionName).add({ data })))
  }
}

async function updateChunksInBatches(chunks, makeData, batchSize = 20) {
  for (let index = 0; index < chunks.length; index += batchSize) {
    await Promise.all(chunks.slice(index, index + batchSize).map((chunk) => db.collection('knowledge_chunks').doc(chunk._id).update({ data: makeData(chunk) })))
  }
}

async function registerDocument(event) {
  adminRequired()
  const title = String(event.title || '').trim().slice(0, 200)
  const fileID = String(event.fileID || '').trim().slice(0, 500)
  if (!title || !fileID) throw Object.assign(new Error('document_required'), { code: 'DOCUMENT_REQUIRED', retryable: false })
  const now = Date.now()
  const fileType = String(event.fileType || path.extname(title)).replace(/^\./, '').toLowerCase()
  const document = {
    supersedesDocumentId: String(event.supersedesDocumentId || '').slice(0, 150),
    source: String(event.source || title).slice(0, 200),
    sourceUrl: String(event.sourceUrl || '').slice(0, 1000),
    spotId: String(event.spotId || '').slice(0, 100),
    title, fileID, fileType, fileSize: Math.max(0, Number(event.fileSize) || 0),
    villageId: String(event.villageId || 'wuxi-lingshan-scenic-area').slice(0, 100),
    version: String(event.version || `upload-${new Date(now).toISOString().slice(0, 10)}`).slice(0, 50),
    visibility: ['public', 'internal', 'admin'].includes(String(event.visibility || '').toLowerCase()) ? String(event.visibility).toLowerCase() : 'public',
    accessScope: Array.isArray(event.accessScope) ? event.accessScope.map(String).slice(0, 10) : ['public'],
    validFrom: Number(event.validFrom) || now,
    validUntil: Number(event.validUntil) || 0,
    verificationStatus: 'pending',
    status: 'uploaded', pipelineStage: 'uploaded', pipelineProgress: 0, activeVersion: false,
    updatedAt: now, createdAt: now, updatedBy: cloud.getWXContext().OPENID
  }
  const saved = await db.collection('knowledge_documents').add({ data: document })
  const job = await db.collection('knowledge_jobs').add({ data: {
    documentId: saved._id, villageId: document.villageId, stage: 'uploaded', status: 'pending',
    processedChunks: 0, totalChunks: 0, retryCount: 0, createdAt: now, updatedAt: now
  } })
  return { success: true, documentId: saved._id, jobId: job._id, status: 'uploaded' }
}

async function startIndex(event) {
  adminRequired()
  const documentId = String(event.documentId || '')
  const documentResult = await db.collection('knowledge_documents').doc(documentId).get()
  const document = documentResult.data
  if (!document) throw Object.assign(new Error('document_not_found'), { code: 'DOCUMENT_NOT_FOUND', retryable: false })
  if (document.status !== 'uploaded' && document.status !== 'processing') return { error: 'NEW_VERSION_REQUIRED' }
  const config = await getPublishedConfig()
  const now = Date.now()
  await db.collection('knowledge_documents').doc(documentId).update({ data: { status: 'processing', pipelineStage: 'parsing', pipelineProgress: 5, updatedAt: now, lastError: null } })
  const text = await parseCloudDocument(document)
  if (!text.trim()) throw Object.assign(new Error('document_empty'), { code: 'DOCUMENT_EMPTY', retryable: false })
  const chunks = chunkDocument(text, {
    targetChars: config.chunkTargetChars,
    overlapChars: config.chunkOverlapChars,
    minChars: Math.min(220, Math.round(config.chunkTargetChars * 0.3)),
    maxChars: Math.min(3000, Math.round(config.chunkTargetChars * 1.75)),
    maxChunks: 500
  })
  await deleteDocumentChunks(documentId)
  const records = chunks.map((chunk) => ({
    ...chunk, documentId, villageId: document.villageId, title: document.title, source: document.source || document.title, sourceUrl: document.sourceUrl || '',
    version: document.version, spotId: document.spotId || '', parentSummary: '', keywords: [], entities: [], sourceTrust: 0.8,
    visibility: document.visibility || 'public', accessScope: document.accessScope || ['public'],
    validFrom: Number(document.validFrom) || now, validUntil: Number(document.validUntil) || 0, verificationStatus: 'pending',
    contentType: document.fileType, embedding: [], embeddingModel: config.embeddingModel, embeddingDimension: 0,
    embeddingStatus: 'pending', indexStatus: 'pending', active: false, createdAt: now, updatedAt: now
  }))
  await addInBatches('knowledge_chunks', records)
  const jobs = await db.collection('knowledge_jobs').where({ documentId }).orderBy('updatedAt', 'desc').limit(1).get()
  const job = jobs.data && jobs.data[0]
  if (job) await db.collection('knowledge_jobs').doc(job._id).update({ data: { stage: 'enriching', status: 'running', totalChunks: records.length, processedChunks: 0, updatedAt: now } })
  await db.collection('knowledge_documents').doc(documentId).update({ data: { contentHash: contentHash(text), chunkCount: records.length, status: 'processing', pipelineStage: 'enriching', pipelineProgress: 25, updatedAt: now } })
  return { success: true, documentId, jobId: job && job._id, totalChunks: records.length, status: 'processing' }
}

async function continueJob(event) {
  adminRequired()
  const documentId = String(event.documentId || '')
  const config = await getPublishedConfig()
  const doc = (await db.collection('knowledge_documents').doc(documentId).get()).data
  if (!doc) return { error: 'DOCUMENT_NOT_FOUND' }
  if (doc.status === 'indexed') return { success: true, status: 'indexed', reviewRequired: !doc.activeVersion, progress: 100 }
  if (doc.status !== 'processing') return { error: 'DOCUMENT_NOT_PROCESSING' }
  const pendingResult = await db.collection('knowledge_chunks').where({ documentId, indexStatus: 'pending' }).orderBy('chunkIndex', 'asc').limit(config.embeddingBatchSize).get()
  const pending = pendingResult.data || []
  const now = Date.now()
  if (!pending.length) {
    const all = await queryAll('knowledge_chunks', { documentId }, 1000)
    if (!all.length) throw Object.assign(new Error('document_has_no_chunks'), { code: 'DOCUMENT_NOT_STARTED', retryable: true })
    await updateChunksInBatches(all, () => ({ active: false, indexStatus: 'indexed', verificationStatus: 'pending', verifiedAt: 0, updatedAt: now }), 20)
    await db.collection('knowledge_documents').doc(documentId).update({ data: { status: 'indexed', pipelineStage: 'verifying', pipelineProgress: 100, activeVersion: false, verificationStatus: 'pending', verifiedAt: 0, indexedAt: now, publishedAt: 0, updatedAt: now } })
    const jobs = await db.collection('knowledge_jobs').where({ documentId }).orderBy('updatedAt', 'desc').limit(1).get()
    if (jobs.data && jobs.data[0]) await db.collection('knowledge_jobs').doc(jobs.data[0]._id).update({ data: { stage: 'ready', status: 'completed', processedChunks: all.length, totalChunks: all.length, updatedAt: now } })
    retrievalCache.clear()
    return { success: true, documentId, status: 'indexed', reviewRequired: true, processedChunks: all.length, totalChunks: all.length, progress: 100 }
  }

  let metadata = pending.map(localMetadata)
  let vectors = pending.map(() => [])
  let modelStatus = 'fallback'
  if (gateway.configured) {
    try {
      const [summaryResult, embeddingResult] = await Promise.all([
        gateway.summarize({ model: config.summaryModel, chunks: pending.map((chunk) => chunk.content), timeoutMs: config.requestTimeoutMs, maxRetries: config.maxRetries }),
        gateway.embed({ model: config.embeddingModel, inputs: pending.map((chunk) => chunk.content), timeoutMs: config.requestTimeoutMs, maxRetries: config.maxRetries })
      ])
      metadata = pending.map((chunk, index) => {
        const generated = summaryResult.items.find((item) => Number(item.index) === index) || {}
        const fallback = localMetadata(chunk)
        return {
          summary: String(generated.summary || fallback.summary).slice(0, 300),
          keywords: Array.isArray(generated.keywords) ? generated.keywords.map(String).slice(0, 8) : fallback.keywords,
          entities: Array.isArray(generated.entities) ? generated.entities.map(String).slice(0, 8) : fallback.entities
        }
      })
      vectors = embeddingResult.vectors
      modelStatus = 'siliconflow'
    } catch (error) {
      modelStatus = error.code || 'model_unavailable'
    }
  }

  await Promise.all(pending.map((chunk, index) => {
    const vector = Array.isArray(vectors[index]) ? vectors[index] : []
    const item = metadata[index] || localMetadata(chunk)
    return db.collection('knowledge_chunks').doc(chunk._id).update({ data: {
      parentSummary: item.summary, keywords: item.keywords, entities: item.entities,
      embedding: vector, embeddingDimension: vector.length, embeddingStatus: vector.length ? 'ready' : 'unavailable',
      indexStatus: 'indexed', modelStatus, updatedAt: now
    } })
  }))
  const remaining = await db.collection('knowledge_chunks').where({ documentId, indexStatus: 'pending' }).count()
  const total = await db.collection('knowledge_chunks').where({ documentId }).count()
  const processed = Math.max(0, total.total - remaining.total)
  const progress = total.total ? Math.min(95, 25 + Math.round(processed / total.total * 70)) : 25
  await db.collection('knowledge_documents').doc(documentId).update({ data: { pipelineStage: remaining.total ? 'enriching' : 'verifying', pipelineProgress: progress, indexedChunkCount: processed, updatedAt: now } })
  const jobs = await db.collection('knowledge_jobs').where({ documentId }).orderBy('updatedAt', 'desc').limit(1).get()
  if (jobs.data && jobs.data[0]) await db.collection('knowledge_jobs').doc(jobs.data[0]._id).update({ data: { stage: remaining.total ? 'enriching' : 'verifying', status: 'running', processedChunks: processed, totalChunks: total.total, updatedAt: now } })
  return { success: true, documentId, status: remaining.total ? 'processing' : 'verifying', processedChunks: processed, totalChunks: total.total, progress, modelStatus }
}

async function reviewDocument(event) {
  adminRequired()
  const documentId = String(event.documentId || '').trim()
  const decision = String(event.decision || '').trim().toLowerCase()
  if (!documentId || !['approved', 'rejected'].includes(decision)) {
    throw Object.assign(new Error('review_decision_required'), { code: 'REVIEW_DECISION_REQUIRED', retryable: false })
  }
  const outcome = await db.runTransaction(async transaction => {
    const documents = transaction.collection('knowledge_documents')
    const chunks = transaction.collection('knowledge_chunks')
    const wikiPages = transaction.collection('wiki_pages')
    const doc = (await documents.doc(documentId).get()).data
    if (!doc) return { error: 'DOCUMENT_NOT_FOUND' }
    const approved = decision === 'approved'
    const status = approved ? 'published' : 'rejected'
    if (doc.status === status) return { success: true, documentId, status }
    if (doc.status !== 'indexed' || doc.verificationStatus !== 'pending') return { error: 'DOCUMENT_NOT_AWAITING_REVIEW' }
    const rows = (await chunks.where({ documentId }).limit(Number.MAX_SAFE_INTEGER).get()).data
    if (!rows.length || rows.length !== doc.chunkCount || rows.some(row => row.indexStatus !== 'indexed')) return { error: 'DOCUMENT_NOT_INDEXED' }
    const now = Date.now()
    if (approved && doc.supersedesDocumentId) {
      const old = (await documents.doc(doc.supersedesDocumentId).get()).data
      if (!old?.activeVersion || old.villageId !== doc.villageId || old._id === documentId) return { error: 'PREVIOUS_VERSION_CHANGED' }
      if (doc.validFrom > now || (doc.validUntil && doc.validUntil <= now)) return { error: 'REPLACEMENT_OUTSIDE_VALIDITY' }
      const archived = { verificationStatus: 'superseded', supersededBy: documentId, updatedAt: now }
      const oldRows = (await chunks.where({ documentId: old._id }).limit(Number.MAX_SAFE_INTEGER).get()).data
      for (const row of oldRows) await chunks.doc(row._id).update({ data: { ...archived, active: false } })
      await documents.doc(old._id).update({ data: { ...archived, status: 'superseded', activeVersion: false } })
      const oldWikiPages = await wikiPages.where({ documentId: old._id }).get()
      for (const page of oldWikiPages.data || []) await wikiPages.doc(page._id).update({ data: { status: 'superseded', updatedAt: now } })
    }
    const review = { verificationStatus: approved ? 'approved' : 'rejected', reviewedAt: now, updatedAt: now }
    for (const row of rows) await chunks.doc(row._id).update({ data: { ...review, active: approved } })
    await documents.doc(documentId).update({ data: { ...review, status, activeVersion: approved, reviewedBy: cloud.getWXContext().OPENID, publishedAt: approved ? now : 0 } })
    return { success: true, documentId, status }
  })
  retrievalCache.clear()
  if (!outcome.success || outcome.status !== 'published') return outcome
  try {
    const wikiPage = await createWikiDraft(documentId)
    return { ...outcome, wikiPage: { id: wikiPage._id, status: wikiPage.status } }
  } catch (error) {
    return { ...outcome, wikiPageError: error.code || error.message || 'WIKI_DRAFT_FAILED' }
  }
}

async function createWikiDraft(documentId) {
  const document = (await db.collection('knowledge_documents').doc(documentId).get()).data
  if (!document) throw Object.assign(new Error('DOCUMENT_NOT_FOUND'), { code: 'DOCUMENT_NOT_FOUND', retryable: false })
  const chunks = await queryAll('knowledge_chunks', { documentId }, 1000)
  const draft = buildWikiDraft(document, chunks)
  const pages = db.collection('wiki_pages')
  const existing = (await pages.doc(draft._id).get()).data
  if (existing && existing.status === 'published') return existing
  const next = existing
    ? { ...draft, _id: existing._id, createdAt: existing.createdAt || draft.createdAt }
    : draft
  if (existing) await pages.doc(draft._id).update({ data: next })
  else await pages.doc(draft._id).set({ data: next })
  return next
}

async function listWikiPages(event) {
  const villageId = String(event.villageId || 'wuxi-lingshan-scenic-area')
  const pages = await queryAll('wiki_pages', { villageId }, 500)
  const visible = []
  for (const page of pages.sort((left, right) => Number(right.updatedAt || 0) - Number(left.updatedAt || 0))) {
    if (!isAdmin() && page.status !== 'published') continue
    const document = (await db.collection('knowledge_documents').doc(page.documentId).get()).data
    if (isAdmin() || wikiPageAccessible(page, document)) {
      const { content, evidence, ...summary } = page
      visible.push({ ...summary, evidenceCount: Array.isArray(evidence) ? evidence.length : 0 })
    }
    if (visible.length >= 100) break
  }
  return { success: true, pages: visible }
}

async function readWikiPage(event) {
  const pageId = String(event.pageId || '').trim()
  if (!pageId) return { error: 'WIKI_PAGE_REQUIRED' }
  const page = (await db.collection('wiki_pages').doc(pageId).get()).data
  if (!page) return { error: 'WIKI_PAGE_NOT_FOUND' }
  const document = (await db.collection('knowledge_documents').doc(page.documentId).get()).data
  if (!isAdmin() && !wikiPageAccessible(page, document)) return { error: 'WIKI_PAGE_UNAVAILABLE' }
  return { success: true, page }
}

async function reviewWikiPage(event) {
  adminRequired()
  const pageId = String(event.pageId || '').trim()
  const decision = String(event.decision || '').trim().toLowerCase()
  if (!pageId || !['approved', 'rejected'].includes(decision)) {
    throw Object.assign(new Error('wiki_review_decision_required'), { code: 'WIKI_REVIEW_DECISION_REQUIRED', retryable: false })
  }
  return db.runTransaction(async (transaction) => {
    const pages = transaction.collection('wiki_pages')
    const documents = transaction.collection('knowledge_documents')
    const chunks = transaction.collection('knowledge_chunks')
    const page = (await pages.doc(pageId).get()).data
    if (!page) return { error: 'WIKI_PAGE_NOT_FOUND' }
    const document = (await documents.doc(page.documentId).get()).data
    if (!document || document.version !== page.sourceVersion || document.status !== 'published'
      || document.activeVersion !== true || document.verificationStatus !== 'approved') return { error: 'WIKI_SOURCE_NOT_ACTIVE' }
    const sourceChunks = (await chunks.where({ documentId: document._id }).get()).data || []
    const activeChunkById = new Map(sourceChunks
      .filter((chunk) => chunk.active === true && chunk.indexStatus === 'indexed' && chunk.verificationStatus === 'approved')
      .map((chunk) => [chunk._id, chunk]))
    const evidenceIsCurrent = Array.isArray(page.evidence) && page.evidence.length > 0
      && page.evidence.every((item) => activeChunkById.get(item.chunkId)?.contentHash === item.contentHash)
    if (!evidenceIsCurrent) return { error: 'WIKI_EVIDENCE_STALE' }
    const nextStatus = decision === 'approved' ? 'published' : 'rejected'
    if (page.status === nextStatus) return { success: true, pageId, status: nextStatus }
    if (page.status !== 'draft') return { error: 'WIKI_PAGE_NOT_AWAITING_REVIEW' }
    const now = Date.now()
    await pages.doc(pageId).update({ data: {
      status: nextStatus,
      reviewedAt: now,
      reviewedBy: cloud.getWXContext().OPENID,
      updatedAt: now
    } })
    return { success: true, pageId, status: nextStatus }
  })
}

function stripEmbedding(chunk) {
  const { embedding, ...safe } = chunk
  return safe
}

async function retrieve(event) {
  const requestStartedAt = Date.now()
  const query = String(event.query || '').trim().slice(0, 500)
  if (!query) throw Object.assign(new Error('query_required'), { code: 'QUERY_REQUIRED', retryable: false })
  const villageId = String(event.villageId || 'wuxi-lingshan-scenic-area')
  const requesterRole = isAdmin() && String(event.requesterRole || '').toLowerCase() === 'admin' ? 'admin' : 'visitor'
  const config = await getPublishedConfig()
  const topK = Math.max(1, Math.min(10, Math.trunc(Number(event.topK) || config.finalTopK)))
  const useModels = gateway.configured && event.lexicalOnly !== true
  const cacheKey = JSON.stringify([useModels, config.configVersion, requesterRole, villageId, event.spotId || '', topK, query.toLowerCase()])
  const cached = retrievalCache.get(cacheKey)
  if (cached && Date.now() - cached.createdAt < config.cacheTtlSeconds * 1000
    && cached.validAt === cached.getValidAt(Date.now())) {
    performanceMetrics.recordDuration('rag.retrieve.cache_hit', Date.now() - requestStartedAt)
    return { ...cached.value, cacheHit: true }
  }
  const startedAt = Date.now()
  let retrievalQuery = query
  let queryRewriteStatus = 'skipped'
  if (useModels && config.queryRewriteEnabled && query.length >= 6) {
    try {
      const rewritten = await gateway.chat({
        model: config.rewriteModel,
        temperature: 0,
        maxTokens: 80,
        timeoutMs: Math.min(config.requestTimeoutMs, 4000),
        maxRetries: 1,
        messages: [
          { role: 'system', content: '把游客问题改写为适合景区知识检索的一句完整查询。保留原意、景点名和限制条件，只输出改写后的查询，不回答问题。' },
          { role: 'user', content: query }
        ]
      })
      const candidate = String(rewritten.content || '').trim().replace(/^['"“”]|['"“”]$/g, '').slice(0, 500)
      if (candidate) retrievalQuery = candidate
      queryRewriteStatus = candidate ? 'ready' : 'empty'
    } catch (error) {
      queryRewriteStatus = error.code || 'unavailable'
    }
  }
  const rows = await db.collection('knowledge_chunks').where({ villageId }).limit(Number.MAX_SAFE_INTEGER).get()
  const chunks = (rows.data || [])
    .concat(villageId === 'wuxi-lingshan-scenic-area' ? builtinDialogueChunks : [])
  const ontologyExpansion = villageId === canonicalOntology.villageId
    ? expandQueryWithOntology(retrievalQuery, canonicalOntology, { maxExpansions: 4 })
    : { terms: [], entityIds: [] }
  const expandedQuery = [retrievalQuery, ...ontologyExpansion.terms].join(' ')
  let queryEmbedding = []
  if (useModels) {
    try {
      const embedded = await gateway.embed({ model: config.embeddingModel, inputs: [expandedQuery], timeoutMs: Math.min(config.requestTimeoutMs, 5000), maxRetries: 1 })
      queryEmbedding = embedded.vectors[0] || []
    } catch (error) {}
  }
  const hybrid = hybridRetrieve(chunks, { ...config, query: expandedQuery, queryEmbedding, villageId, spotId: event.spotId, requesterRole })
  const candidates = prioritizeRouteMatches(hybrid.candidates, query)
  let ranked = candidates
  let rerankStatus = 'skipped'
  if (useModels && config.rerankEnabled && ranked.length) {
    try {
      const documents = ranked.slice(0, config.rerankTopN).map((item) => `${item.title || ''}\n${item.headingPath || ''}\n${item.content || ''}`)
      const reranked = await gateway.rerank({ model: config.rerankModel, query: retrievalQuery, documents, topN: Math.min(config.rerankTopN, documents.length), timeoutMs: Math.min(config.requestTimeoutMs, 5000), maxRetries: 1 })
      const byIndex = reranked.results.map((item) => ({ ...ranked[Number(item.index)], rerankScore: Number(item.relevance_score || item.score || 0) })).filter((item) => item._id)
      if (byIndex.length) ranked = byIndex.sort((a, b) => b.rerankScore - a.rerankScore)
      rerankStatus = byIndex.length ? 'ready' : 'empty'
    } catch (error) {
      rerankStatus = error.code || 'unavailable'
    }
  }
  const items = prioritizeRouteMatches(ranked, query).slice(0, topK).map(stripEmbedding)
  const value = { success: true, items, chunks: items, meta: {
    ...hybrid.meta,
    retrievalMs: Date.now() - startedAt,
    queryRewriteStatus,
    rewritten: retrievalQuery !== query,
    ontologyEntityIds: ontologyExpansion.entityIds,
    ontologyExpansionTerms: ontologyExpansion.terms,
    rerankStatus,
    configVersion: config.configVersion,
    embeddingUsed: Boolean(queryEmbedding.length),
    runtime: {
      agentConcurrency: config.agentConcurrency,
      requestTimeoutMs: config.requestTimeoutMs,
      verifierEnabled: config.verifierEnabled,
      temperature: config.temperature,
      maxTokens: config.maxTokens,
      chatModel: config.chatModel,
      verifyModel: config.verifyModel
    }
  } }
  const validityWindows = chunks.filter(chunk => chunk.validFrom || chunk.validUntil)
    .map(({ validFrom, validUntil }) => ({ validFrom, validUntil }))
  const getValidAt = now => validityWindows.map(window => knowledgeAccessReason(window, { now })).join('|')
  if (retrievalCache.size >= 256) retrievalCache.delete(retrievalCache.keys().next().value)
  retrievalCache.set(cacheKey, { createdAt: Date.now(), value, getValidAt, validAt: getValidAt(startedAt) })
  performanceMetrics.recordDuration('rag.retrieve.cache_miss', Date.now() - requestStartedAt)
  return value
}

async function readTopic(event) {
  const villageId = String(event.villageId || 'wuxi-lingshan-scenic-area')
  const documentId = String(event.documentId || '')
  const doc = (await db.collection('knowledge_documents').doc(documentId).get()).data
  const preview = isAdmin() && doc?.verificationStatus === 'pending'
  if (!doc || doc.villageId !== villageId || (!preview && knowledgeAccessReason(doc))) return { error: 'DOCUMENT_UNAVAILABLE' }
  const rows = await queryAll('knowledge_chunks', { documentId, villageId })
  const sections = rows.filter(row => preview || (row.active !== false && !knowledgeAccessReason(row)))
    .sort((left, right) => left.chunkIndex - right.chunkIndex)
    .map(row => ({ id: row._id, heading: row.headingPath || row.sectionPath || '', content: row.content, version: row.version, source: row.source, sourceUrl: row.sourceUrl, spotId: row.spotId }))
  return { title: doc.title, version: doc.version, sections }
}

async function listDocuments(event) {
  const villageId = String(event.villageId || 'wuxi-lingshan-scenic-area')
  const documents = await queryAll('knowledge_documents', { villageId }, Number.MAX_SAFE_INTEGER)
  const visibleDocuments = isAdmin() ? documents : documents.filter((document) => !knowledgeAccessReason(document, { requesterRole: 'visitor' }))
  const safeDocuments = visibleDocuments.map(({ fileID, updatedBy, contentHash: documentHash, ...document }) => document)
  return { success: true, documents: safeDocuments.sort((a, b) => Number(b.updatedAt || 0) - Number(a.updatedAt || 0)) }
}

async function submitRetrievalFeedback(event) {
  const context = cloud.getWXContext()
  const query = String(event.query || '').trim().slice(0, 500)
  const traceId = String(event.traceId || '').trim().slice(0, 100)
  if (!query && !traceId) throw Object.assign(new Error('feedback_context_required'), { code: 'FEEDBACK_CONTEXT_REQUIRED', retryable: false })
  const salt = process.env.ANALYTICS_SALT || 'jingyu-anonymous-analytics'
  const hash = (value) => crypto.createHash('sha256').update(`${salt}:${value}`).digest('hex').slice(0, 24)
  const record = {
    userHash: hash(context.OPENID || 'anonymous'),
    queryHash: query ? hash(query.toLowerCase()) : '',
    traceId,
    villageId: String(event.villageId || 'wuxi-lingshan-scenic-area').slice(0, 100),
    chunkIds: (Array.isArray(event.chunkIds) ? event.chunkIds : []).map(String).slice(0, 10),
    helpful: Boolean(event.helpful),
    reason: String(event.reason || '').slice(0, 80),
    configVersion: String(event.configVersion || '').slice(0, 100),
    createdAt: Date.now()
  }
  const saved = await db.collection('retrieval_feedback').add({ data: record })
  return { success: true, feedbackId: saved._id }
}

async function adminGetConfig() {
  adminRequired()
  const config = await getPublishedConfig()
  const drafts = await db.collection('ai_runtime_configs').orderBy('createdAt', 'desc').limit(10).get().catch(() => ({ data: [] }))
  const jobs = await db.collection('knowledge_jobs').orderBy('updatedAt', 'desc').limit(20).get().catch(() => ({ data: [] }))
  return { success: true, configured: gateway.configured, config, presets: PRESETS, versions: drafts.data || [], jobs: jobs.data || [], modelCatalog: MODEL_DEFAULTS }
}

async function probeModels(input = {}) {
  adminRequired()
  if (!gateway.configured) throw Object.assign(new Error('siliconflow_not_configured'), { code: 'MODEL_NOT_CONFIGURED', retryable: false })
  const config = { ...MODEL_DEFAULTS, ...normalizeRuntimeConfig(input.config || {}) }
  ;['chatModel', 'summaryModel', 'rewriteModel', 'embeddingModel', 'rerankModel', 'verifyModel'].forEach((key) => {
    if (input.config && input.config[key]) config[key] = String(input.config[key]).slice(0, 150)
  })
  const timeoutMs = Math.min(8000, config.requestTimeoutMs)
  const checks = [
    ['chat', config.chatModel, () => gateway.chat({ model: config.chatModel, messages: [{ role: 'user', content: '只回复“正常”' }], temperature: 0, maxTokens: 8, timeoutMs, maxRetries: 0 })],
    ['embedding', config.embeddingModel, () => gateway.embed({ model: config.embeddingModel, inputs: ['灵山大佛'], timeoutMs, maxRetries: 0 })],
    ['rerank', config.rerankModel, () => gateway.rerank({ model: config.rerankModel, query: '灵山大佛', documents: ['灵山大佛是景区核心点位。', '天气以当日信息为准。'], topN: 1, timeoutMs, maxRetries: 0 })]
  ]
  const results = await Promise.all(checks.map(async ([type, model, run]) => {
    const startedAt = Date.now()
    try {
      await run()
      return { type, model, ok: true, durationMs: Date.now() - startedAt }
    } catch (error) {
      return { type, model, ok: false, durationMs: Date.now() - startedAt, code: error.code || 'MODEL_CHECK_FAILED' }
    }
  }))
  return { success: results.every((item) => item.ok), configured: true, checks: results, checkedAt: Date.now() }
}

async function publishConfig(event) {
  adminRequired()
  const now = Date.now()
  const config = { ...MODEL_DEFAULTS, ...normalizeRuntimeConfig(event.config || {}) }
  ;['chatModel', 'summaryModel', 'rewriteModel', 'embeddingModel', 'rerankModel', 'verifyModel'].forEach((key) => {
    if (event.config && event.config[key]) config[key] = String(event.config[key]).slice(0, 150)
  })
  const health = await probeModels({ config })
  if (!health.success) throw Object.assign(new Error('model_health_check_failed'), { code: 'MODEL_HEALTH_CHECK_FAILED', retryable: true })
  const version = `config-${now}`
  const previous = await db.collection('ai_runtime_configs').where({ status: 'published' }).limit(20).get().catch(() => ({ data: [] }))
  const record = { version, status: 'published', config, publishedAt: now, createdAt: now, updatedAt: now, updatedBy: cloud.getWXContext().OPENID }
  const saved = await db.collection('ai_runtime_configs').add({ data: record })
  await db.collection('ai_config_versions').add({ data: { ...record, configId: saved._id } })
  await Promise.all((previous.data || []).map((item) => db.collection('ai_runtime_configs').doc(item._id).update({ data: { status: 'archived', updatedAt: now } }).catch(() => null)))
  retrievalCache.clear()
  return { success: true, version, config, health }
}

async function rollbackConfig(event) {
  adminRequired()
  const versionId = String(event.versionId || '')
  const result = await db.collection('ai_runtime_configs').doc(versionId).get()
  if (!result.data || !result.data.config) throw Object.assign(new Error('config_version_not_found'), { code: 'CONFIG_VERSION_NOT_FOUND', retryable: false })
  return publishConfig({ config: result.data.config })
}

async function testVectorSearch(event) {
  const startedAt = Date.now()
  const query = String(event.query || '').trim().slice(0, 500)
  if (!query) return { error: 'query_required', results: [], timing: 0 }
  const villageId = String(event.villageId || 'wuxi-lingshan-scenic-area')
  const config = await getPublishedConfig()
  const chunks = await queryAll('knowledge_chunks', { villageId }, 500)
  let queryEmbedding = []
  if (gateway.configured) {
    try {
      const embedded = await gateway.embed({ model: config.embeddingModel, inputs: [query], timeoutMs: 5000, maxRetries: 1 })
      queryEmbedding = embedded.vectors[0] || []
    } catch (e) {}
  }
  if (!queryEmbedding.length) return { error: 'embedding_unavailable', results: [], timing: Date.now() - startedAt }
  const { cosineSimilarity } = require('./lib/hybrid-retriever')
  const scored = chunks
    .map((chunk) => ({ ...chunk, score: cosineSimilarity(queryEmbedding, chunk.embedding) }))
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 10)
    .map((item) => ({ ...stripEmbedding(item), matchReasons: ['向量相似度'] }))
  return { success: true, results: scored, timing: Date.now() - startedAt }
}

async function testHybridSearch(event) {
  const startedAt = Date.now()
  const query = String(event.query || '').trim().slice(0, 500)
  if (!query) return { error: 'query_required', results: [], timing: 0 }
  const villageId = String(event.villageId || 'wuxi-lingshan-scenic-area')
  const config = await getPublishedConfig()
  const chunks = await queryAll('knowledge_chunks', { villageId }, 500)
  let queryEmbedding = []
  if (gateway.configured) {
    try {
      const embedded = await gateway.embed({ model: config.embeddingModel, inputs: [query], timeoutMs: 5000, maxRetries: 1 })
      queryEmbedding = embedded.vectors[0] || []
    } catch (e) {}
  }
  const hybrid = hybridRetrieve(chunks, { ...config, query, queryEmbedding, villageId, requesterRole: 'admin' })
  let ranked = hybrid.candidates
  if (gateway.configured && config.rerankEnabled && ranked.length) {
    try {
      const documents = ranked.slice(0, config.rerankTopN).map((item) => `${item.title || ''}\n${item.headingPath || ''}\n${item.content || ''}`)
      const reranked = await gateway.rerank({ model: config.rerankModel, query, documents, topN: Math.min(config.rerankTopN, documents.length), timeoutMs: 5000, maxRetries: 1 })
      const byIndex = reranked.results.map((item) => ({ ...ranked[Number(item.index)], rerankScore: Number(item.relevance_score || item.score || 0) })).filter((item) => item._id)
      if (byIndex.length) ranked = byIndex.sort((a, b) => b.rerankScore - a.rerankScore)
    } catch (e) {}
  }
  const results = ranked.slice(0, 10).map(stripEmbedding)
  return { success: true, results, timing: Date.now() - startedAt, meta: hybrid.meta }
}

exports.main = async (event = {}) => {
  try {
    const action = String(event.action || '')
    if (action === 'retrieve' || action === 'retrieveKnowledge') return await retrieve(event)
    if (action === 'readTopic') return await readTopic(event)
    if (action === 'retrievalFeedback') return await submitRetrievalFeedback(event)
    if (action === 'listDocuments' || action === 'listKnowledgeDocuments') return await listDocuments(event)
    if (action === 'adminGetConfig') return await adminGetConfig()
    if (action === 'adminProbeModels') return await probeModels(event)
    if (action === 'adminPublishConfig') return await publishConfig(event)
    if (action === 'adminRollbackConfig') return await rollbackConfig(event)
    if (action === 'adminRegisterDocument') return await registerDocument(event)
    if (action === 'adminStartIndex') return await startIndex(event)
    if (action === 'adminContinueJob') return await continueJob(event)
    if (action === 'adminReviewDocument') return await reviewDocument(event)
    if (action === 'listWikiPages') return await listWikiPages(event)
    if (action === 'readWikiPage') return await readWikiPage(event)
    if (action === 'adminBuildWikiDraft') {
      adminRequired()
      return { success: true, page: await createWikiDraft(String(event.documentId || '').trim()) }
    }
    if (action === 'adminReviewWikiPage') return await reviewWikiPage(event)
    if (action === 'testVectorSearch') return await testVectorSearch(event)
    if (action === 'testHybridSearch') return await testHybridSearch(event)
    if (action === 'health') return { success: true, configured: gateway.configured, build: 'knowledge-v2-20260816' }
    return { error: 'unknown_action' }
  } catch (error) {
    console.error('knowledge error', error)
    return { error: safeError(error).code, ...safeError(error) }
  }
}
