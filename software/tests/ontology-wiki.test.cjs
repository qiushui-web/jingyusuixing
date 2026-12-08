const assert = require('node:assert/strict')
const { test } = require('node:test')
const { buildCanonicalOntology, expandQueryWithOntology, validateRelation } = require('../backend/functions/knowledge/lib/ontology')
const { buildWikiDraft, wikiPageAccessible } = require('../backend/functions/knowledge/lib/wiki-page')

test('canonical ontology expands a named spot through bounded route relations', () => {
  const ontology = buildCanonicalOntology()
  const expansion = expandQueryWithOntology('带老人参观大佛怎么走', ontology)
  assert.ok(expansion.entityIds.includes('wuxi-lingshan-scenic-area:spot:ls-007'))
  assert.ok(expansion.terms.includes('灵山经典必游线'))
  assert.ok(expansion.terms.length <= 4)
  assert.equal(validateRelation({ from: 'missing', to: 'also-missing', type: 'includes' }, new Set()), false)
})

test('ordinary spot questions do not expand into neighboring spots or routes', () => {
  const expansion = expandQueryWithOntology('大佛有多高', buildCanonicalOntology())
  assert.ok(expansion.entityIds.includes('wuxi-lingshan-scenic-area:spot:ls-007'))
  assert.deepEqual(expansion.terms, [])
})

test('Wiki draft preserves source-chunk evidence and remains private until source and page are approved', () => {
  const document = {
    _id: 'doc-1', villageId: 'area-1', version: 'v2', title: '灵山专题',
    status: 'published', activeVersion: true, verificationStatus: 'approved', chunkCount: 1
  }
  const chunks = [{
    _id: 'chunk-1', documentId: 'doc-1', chunkIndex: 0, headingPath: '大佛', content: '灵山大佛通高88米。',
    contentHash: 'abc123', parentSummary: '灵山大佛高88米。', indexStatus: 'indexed', active: true,
    verificationStatus: 'approved', source: '景区资料', sourceUrl: 'https://example.test'
  }]
  const draft = buildWikiDraft(document, chunks, 100)
  assert.equal(draft.status, 'draft')
  assert.match(draft.content, /资料来源：景区资料/)
  assert.equal(draft.evidence[0].contentHash, 'abc123')
  assert.equal(wikiPageAccessible(draft, document, 100), false)
  assert.equal(wikiPageAccessible({ ...draft, status: 'published' }, document, 100), true)
  assert.equal(wikiPageAccessible({ ...draft, status: 'published', sourceContentHash: 'old' }, document, 100), false)
  assert.throws(() => buildWikiDraft({ ...document, activeVersion: false }, chunks), /wiki_source_not_published/)
  assert.throws(() => buildWikiDraft(document, []), /wiki_evidence_incomplete/)
})
