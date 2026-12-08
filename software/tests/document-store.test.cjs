const assert = require('node:assert/strict')
const { DatabaseSync } = require('node:sqlite')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { test } = require('node:test')
const { createDocumentStore } = require('../backend/document-store.cjs')

test('document queries preserve equality, type, sort, paging, count, and removal semantics', async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'jingyu-document-store-'))
  const store = createDocumentStore(path.join(directory, 'documents.sqlite'))
  try {
    const records = store.collection('knowledge_chunks')
    await records.doc('one').set({ data: { villageId: 'area-a', documentId: 'doc-a', active: true, score: 2, content: 'first' } })
    await records.doc('two').set({ data: { villageId: 'area-a', documentId: 'doc-b', active: false, score: 10, content: 'second' } })
    await records.doc('three').set({ data: { villageId: 'area-b', documentId: 'doc-c', active: true, score: 1, content: 'third' } })
    await records.doc('four').set({ data: { villageId: 'area-a', documentId: 'doc-d', active: true, score: '2', content: 'fourth' } })

    assert.equal((await records.where({ active: true }).count()).total, 3)
    assert.equal((await records.where({ score: 2 }).count()).total, 1)
    assert.deepEqual((await records.where({ villageId: 'area-a', active: true }).orderBy('score', 'desc').skip(1).limit(1).get()).data.map(item => item._id), ['one'])
    assert.deepEqual((await records.where({ documentId: 'doc-b' }).get()).data.map(item => item._id), ['two'])

    const removed = await records.where({ villageId: 'area-a', active: false }).remove()
    assert.equal(removed.stats.removed, 1)
    assert.equal((await records.where({ villageId: 'area-a' }).count()).total, 2)
  } finally {
    store.close()
    fs.rmSync(directory, { recursive: true, force: true })
  }
})

test('document queries retain JavaScript predicate semantics for compound filters', async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'jingyu-document-store-'))
  const store = createDocumentStore(path.join(directory, 'documents.sqlite'))
  try {
    const records = store.collection('items')
    await records.doc('one').set({ data: { name: 'Alpha', tags: ['one', 'two'], score: 1 } })
    await records.doc('two').set({ data: { name: 'beta', tags: ['two'], score: 2 } })
    const regexp = store.Regexp({ regexp: 'ALP', options: 'i' })
    const result = await records.where({ name: regexp }).where({ tags: ['one', 'two'] }).get()
    assert.deepEqual(result.data.map(item => item._id), ['one'])
  } finally {
    store.close()
    fs.rmSync(directory, { recursive: true, force: true })
  }
})

test('village-scoped queries can use the SQLite expression index', async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'jingyu-document-store-index-'))
  const filename = path.join(directory, 'documents.sqlite')
  const store = createDocumentStore(filename)
  try {
    const records = store.collection('knowledge_chunks')
    await store.runTransaction(async () => {
      for (let index = 0; index < 1200; index += 1) {
        await records.doc('chunk-' + index).set({
          data: { villageId: index === 1199 ? 'area-target' : 'area-' + (index % 12), content: 'section ' + index }
        })
      }
    })
    const connection = new DatabaseSync(filename)
    try {
      connection.exec('ANALYZE')
      const plan = connection.prepare(`EXPLAIN QUERY PLAN
        SELECT body FROM documents
        WHERE collection=? AND json_type(body, '$."villageId"')='text'
          AND json_extract(body, '$."villageId"')=? LIMIT ? OFFSET ?`)
        .all('knowledge_chunks', 'area-target', 10, 0)
      assert.match(plan.map(item => item.detail).join(' '), /documents_collection_village_idx|documents_collection_village_active_idx/)
    } finally {
      connection.close()
    }
    assert.equal((await records.where({ villageId: 'area-target' }).count()).total, 1)
  } finally {
    store.close()
    fs.rmSync(directory, { recursive: true, force: true })
  }
})
