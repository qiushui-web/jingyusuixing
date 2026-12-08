const test = require('node:test')
const assert = require('node:assert/strict')
const { guideBoundary, focusedAdvice, groundedReply, missesRouteEvidence, hasUnsupportedQuotation, assumesUnknownOrigin } = require('../backend/functions/proxy/lib/answer-grounding')
const library = require('../backend/lingshan-visitor-library.cjs')
const sources = library.flatMap(([key, title, topic, , sections]) => sections.map(([headingPath, content]) =>
  ({ documentId: 'visitor-library:' + key, title, topic, headingPath, content })))

test('未知起点先问地标，已知起点缺路线时交给地图', () => {
  assert.match(guideBoundary('如何前往大佛', {}, []), /哪个景点/)
  assert.match(guideBoundary('从梵宫出发怎么去大佛', {}, []), /导览地图/)
  assert.match(guideBoundary('附近哪里有厕所', {}, []), /地标|路牌/)
})

test('日期、价格、审核及有效期同时满足后才能引用票务记录', () => {
  const date = '2026-12-08'
  const valid = { content: date + '成人门票120元', verificationStatus: 'approved', sourceUrl: 'https://example.test/tickets',
    validFrom: Date.parse(date + 'T00:00:00+08:00'), validUntil: Date.parse(date + 'T23:59:59+08:00') }
  const ask = rows => guideBoundary(date + '门票多少钱', {}, rows)
  assert.match(ask([valid]), /120元/)
  for (const row of [{...valid, verificationStatus: 'pending'}, {...valid, validUntil: valid.validFrom},
    {...valid, content: '2026-12-09成人门票120元'}, {...valid, content: date + '餐费120元'}]) {
    assert.doesNotMatch(ask([row]), /120/)
  }
  assert.doesNotMatch(ask([valid, {...valid, content: date + '成人门票130元'}]), /120|130/)
  assert.match(guideBoundary('今天九龙灌浴几点开始', {}, []), /电子屏/)
})

test('同行者、走散与错过演出取对应段落，事实提问不会变成路线推荐', () => {
  assert.match(focusedAdvice('带长辈两小时怎么玩', sources).title, /长辈/)
  assert.match(focusedAdvice('带娃两小时怎么安排', sources).title, /亲子/)
  assert.ok(!focusedAdvice('带孩子两小时门票多少钱', sources))
  assert.doesNotMatch(focusedAdvice('孩子走散了', sources).content, /物品遗失/)
  assert.match(groundedReply('没赶上九龙灌浴', sources), /还有没有场次/)
})

test('亲子短程保留如厕、休息和返程，并剔除证据之外的演出名', () => {
  const advice = focusedAdvice('带娃就剩2小时，轻松一点怎么逛？', sources)
  assert.equal(missesRouteEvidence('就近选一个景点，中途留时间上厕所和休息。', advice), true)
  assert.equal(missesRouteEvidence('留出上厕所、休息和返程时间，也可以看《禅•韵》。', advice), true)
  assert.equal(missesRouteEvidence('就近选百子戏弥勒，留出上厕所、歇一会儿和回程的时间。', advice), false)
})

test('旧开放提示无法证明实时开放，未知引文触发事实兜底', () => {
  assert.match(guideBoundary('梵宫现在开放吗？', {}, sources), /还不能确认现在是否开放/)
  assert.equal(guideBoundary('梵宫里面有什么值得看的？', {}, sources), '')
  assert.equal(hasUnsupportedQuotation('「瞻彼大佛，铜辉流光」，是灵山大佛的一个美誉。', sources), true)
  assert.equal(hasUnsupportedQuotation('题字是“灵山胜境”。', sources), false)
  assert.match(groundedReply('灵山大佛是用什么做的，铜有多少吨？', sources), /青铜.*总用铜量为725吨/)
})

test('雨天、首次游览和轮椅问题保留条件，亲子观察不丢失证据', () => {
  const rain = focusedAdvice('下雨了，路线怎么调整？', sources)
  assert.match(rain.content, /湿滑/)
  assert.equal(missesRouteEvidence('先去梵宫看看。', rain), true)
  assert.equal(assumesUnknownOrigin('梵宫离这里很近'), true)
  assert.equal(assumesUnknownOrigin('我们先在这里的大照壁前开始'), true)
  assert.match(focusedAdvice('第一次来，不知道先看哪里。', sources).content, /哪.*景点或路牌/)
  assert.match(guideBoundary('坐轮椅能进梵宫吗？', {}, sources), /确认无障碍入口、坡道/)
  assert.match(groundedReply('百子戏弥勒带小朋友怎么看比较有意思？', sources), /小人物.*动作/)
})
