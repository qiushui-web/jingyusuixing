const { test } = require('node:test')
const assert = require('node:assert/strict')
const { matchDailyConversation } = require('../backend/functions/knowledge/lib/daily-conversation')
const { buildGuideSystemPrompt, interpretGuideQuestion, resolveGuideIntent, normalizeGuideJson, cleanGuideReply } = require('../backend/functions/proxy/lib/dialogue-policy')

test('小景先接住日常表达，同时保留混合表达中的景区问题', () => {
  assert.equal(matchDailyConversation('我一个人逛，能陪我聊聊吗？').id, 'company')
  assert.equal(matchDailyConversation('走累了，歇会儿').id, 'rest')
  assert.equal(matchDailyConversation('谢谢，今天九龙灌浴几点'), null)
  assert.equal(matchDailyConversation('陪我聊聊梵宫'), null)
  const first = matchDailyConversation('你好').reply
  assert.notEqual(matchDailyConversation('你好', first).reply, first)
})

test('追问补全唯一的景点对象，多个对象时保留原问题', () => {
  const memory = content => ({ chatMemory: [{ role: 'user', content }] })
  assert.equal(interpretGuideQuestion('那它有多高', memory('说说灵山大佛')).query, '灵山大佛 那它有多高')
  assert.equal(interpretGuideQuestion('那它有多高', memory('对比灵山大佛和灵山梵宫')).query, '那它有多高')
  assert.equal(interpretGuideQuestion('下雨了应该怎么走', {}).intent, 'route_weather')
})

test('在线日常对话使用小景语境生成，不把示例问答作为固定话术注入', () => {
  const { query, intent } = interpretGuideQuestion('有点无聊', {})
  assert.equal(query, '有点无聊')
  assert.equal(resolveGuideIntent(intent, { id: 'company' }), 'smalltalk')
  assert.equal(resolveGuideIntent(intent, null), 'knowledge')
  const prompt = buildGuideSystemPrompt({
    message: '终于到了，光找门就走了半天。',
    village: '无锡灵山圣境',
    intent: 'smalltalk',
    knowledgeContext: ''
  })
  assert.match(prompt, /交流策略参考/)
  assert.match(prompt, /当前不需要景区事实，回应游客表达即可/)
  assert.doesNotMatch(prompt, /暂无命中，请明确说明无法确认/)
  assert.doesNotMatch(prompt, /找门这一段就够折腾的/)
  assert.doesNotMatch(prompt, /终于到了，光找门就走了半天/)
})

test('模型返回截断、意外角色标记或 JSON 数组时，正文校验拒收', () => {
  assert.equal(normalizeGuideJson('{"reply":"你可以先休息'), null)
  assert.equal(normalizeGuideJson('[]'), null)
  assert.equal(cleanGuideReply('可以先歇一歇。}\nuser\n{'), '')
  assert.equal(cleanGuideReply('先找个安全的地方坐一坐。'), '先找个安全的地方坐一坐。')
})
