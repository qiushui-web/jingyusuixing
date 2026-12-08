const test = require('node:test')
const assert = require('node:assert/strict')
const { hybridRetrieve } = require('../backend/functions/knowledge/lib/hybrid-retriever')
const { interpretGuideQuestion } = require('../backend/functions/proxy/lib/dialogue-policy')
test('隔离场次样本按查询日期、景区和审核状态取证', () => {
  const base = { villageId: 'fixture-area', title: '九龙灌浴场次', verificationStatus: 'approved' }
  const fixtures = [
    { ...base, _id: 'old', content: '10:00', validUntil: 100 },
    { ...base, _id: 'new', content: '11:00', validFrom: 101, validUntil: 200 },
    { ...base, _id: 'other', content: '12:00', villageId: 'other' },
    { ...base, _id: 'draft', content: '13:00', verificationStatus: 'pending' },
    { ...base, _id: 'advert', title: '酒店促销', content: '入住优惠', embedding: [] }
  ]
  for (const [now, expected] of [[90, ['old']], [120, ['new']], [210, []]]) {
    const { items } = hybridRetrieve(fixtures, { villageId: base.villageId, query: '九龙灌浴几点', now, queryEmbedding: [1, 0] })
    assert.deepEqual(items.map(item => item._id), expected)
  }
})
test('两个候选点位的追问先澄清，单一别名承接', () => {
  const previous = content => ({ chatMemory: [{ role: 'user', content }] })
  assert.match(interpretGuideQuestion('那它呢', previous('大佛和梵宫')).clarification, /灵山大佛.*灵山梵宫/)
  assert.match(interpretGuideQuestion('那它呢', previous('介绍梵宫')).query, /^灵山梵宫/)
})
