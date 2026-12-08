const { AsyncLocalStorage } = require('node:async_hooks')
const { randomUUID } = require('node:crypto')
const fs = require('node:fs/promises')
const path = require('node:path')
const { createDocumentStore } = require('./document-store.cjs')
const { village, spots, routes, sourceTitle } = require('../miniprogram/utils/lingshan-content.js')
const visitorLibrary = require('./lingshan-visitor-library.cjs')

const functionNames = new Set(['collector', 'discover', 'integrations', 'knowledge', 'notices', 'proxy', 'scenic-map', 'sim-seed'])
const requestContext = new AsyncLocalStorage()
const dataDirectory = path.resolve(process.env.FINCLIP_DATA_DIR || path.join(__dirname, '.local'))
const adminId = 'local-finclip-admin'
let db

async function initialize() {
  await fs.mkdir(path.join(dataDirectory, 'files'), { recursive: true })
  db = createDocumentStore(path.join(dataDirectory, 'documents.sqlite'))
  const journal = db.collection('research_notice_journals').doc('wuxi-lingshan-scenic-area')
  if (!(await journal.get()).data) await journal.set({ data: { schemaVersion: 1, revision: 0, commands: [] } })
  await db.runTransaction(async (transaction) => {
    const chunks = transaction.collection('knowledge_chunks')
    const records = spots.map(spot => ({
      id: 'catalog:spot:' + spot.id,
      title: spot.name,
      spotId: spot.id,
      content: [
        spot.name,
        spot.intro,
        spot.storyValue,
        Array.isArray(spot.highlights) && spot.highlights.length ? '看点：' + spot.highlights.join('、') : '',
        spot.openTips,
        spot.nextAction
      ].filter(Boolean).join('\n')
    })).concat(routes.map(route => ({
      id: 'catalog:route:' + route.id, title: route.name,
      content: [route.core, route.stages.join(' → '), route.duration].join('\n')
    })))
    for (const { id, ...record } of records) {
      const doc = chunks.doc(id)
      await doc.set({ data: {
        ...record, documentId: 'lingshan-content-catalog', villageId: village.id,
        source: sourceTitle, headingPath: record.title, keywords: [record.title],
        visibility: 'public', accessScope: ['public'], sourceTrust: 0.8,
        active: true, indexStatus: 'indexed', verificationStatus: 'verified'
      } })
    }
    const documents = transaction.collection('knowledge_documents')
    for (const [key, title, topic, [source, sourceUrl], sections] of visitorLibrary) {
      const id = 'visitor-library:' + key
      const existing = (await documents.doc(id).get()).data
      const now = Date.now()
      const metadata = {
        villageId: village.id, title, topic, source, sourceUrl,
        version: key === 'visitor-service' ? 'lingshan-visitor-service-20261207' : 'lingshan-visitor-20261204', visibility: 'public',
        accessScope: ['public'], verificationStatus: 'reviewed'
      }
      if (existing?.supersededBy || existing?.version === metadata.version) continue
      await chunks.where({ documentId: id }).remove()
      for (const [index, [headingPath, content, keywords]] of sections.entries()) {
        await chunks.doc(id + ':' + index).set({ data: {
          ...metadata, documentId: id, chunkIndex: index, headingPath, content,
          spotId: ({ buddha: 'ls-007', palace: 'ls-009', mandala: 'ls-010', temple: 'ls-006', 'water-show': 'ls-003' })[key] || spots.find(spot => topic === 'scenic' && headingPath === spot.name)?.id || '',
          keywords: keywords.split(','), sourceTrust: sourceUrl ? 0.95 : 0.85,
          active: true, indexStatus: 'indexed'
        } })
      }
      await documents.doc(id).set({ data: {
        ...metadata, status: 'indexed', activeVersion: true,
        chunkCount: sections.length, indexedChunkCount: sections.length,
        createdAt: existing?.createdAt || now, updatedAt: now
      } })
    }
  })
}

function getWXContext() {
  const context = requestContext.getStore()
  return { OPENID: context?.openid || '', APPID: 'jingyu-finclip-local', ENV: 'local' }
}

function call(name, data) {
  if (!functionNames.has(name)) throw new Error('UNKNOWN_FUNCTION')
  // Every function name comes from the fixed set above.
  return require(path.join(__dirname, 'functions', name, 'index.js')).main(data || {})
}

async function uploadFile({ fileContent }) {
  const id = randomUUID()
  const buffer = Buffer.from(fileContent)
  if (buffer.length > 8 * 1024 * 1024) throw new Error('FILE_TOO_LARGE')
  await fs.writeFile(path.join(dataDirectory, 'files', id), buffer, { flag: 'wx' })
  return { fileID: 'finclip-local://' + id }
}

async function downloadFile({ fileID }) {
  const id = /^finclip-local:\/\/([\da-f-]{36})$/i.exec(String(fileID || ''))?.[1]
  if (!id) throw new Error('FILE_ID_INVALID')
  return { fileContent: await fs.readFile(path.join(dataDirectory, 'files', id)) }
}

module.exports = {
  DYNAMIC_CURRENT_ENV: 'local',
  dataDirectory, adminId, initialize, getWXContext, uploadFile, downloadFile,
  init() {},
  database: () => db,
  callFunction: async ({ name, data }) => ({ result: await call(name, data) }),
  run: (openid, name, data) => requestContext.run({ openid }, () => call(name, data))
}
