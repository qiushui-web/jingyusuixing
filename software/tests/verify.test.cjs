const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { test } = require('node:test')
const { stageEcsMiniProgram } = require('../deploy/ecs-profile.cjs')

const root = path.join(__dirname, '../miniprogram')
const config = require(path.join(root, 'app.json'))
const { ask, answerFromBundle } = require(path.join(root, 'utils/finclip-assistant'))
const platform = require(path.join(root, 'utils/finclip-platform'))
const fixtureEndpoint = 'https://example.test'

test('四项底栏、18 个页面、10 个运营页和引用组件都能在源码目录找到', () => {
  assert.deepEqual(config.tabBar.list.map(({ text }) => text), ['首页', '发现', '小景', '我的'])
  assert.equal(config.window.pageOrientation, 'portrait')
  assert.equal(config.pages.length, 18)
  const subpages = config.subpackages.flatMap(({ root, pages }) => pages.map(page => root + '/' + page))
  assert.equal(subpages.length, 10)
  for (const { pagePath, iconPath, selectedIconPath } of config.tabBar.list) {
    assert.ok(config.pages.includes(pagePath))
    for (const icon of [iconPath, selectedIconPath]) assert.ok(fs.existsSync(path.join(root, icon)), icon)
  }
  for (const page of [...config.pages, ...subpages]) {
    for (const ext of ['js', 'json', 'wxml', 'wxss']) assert.ok(fs.existsSync(path.join(root, page + '.' + ext)), page)
    const pageConfig = require(path.join(root, page + '.json'))
    for (const component of Object.values(pageConfig.usingComponents || {})) {
      assert.ok(fs.existsSync(path.join(root, component + '.json')), component)
    }
  }
})

test('随包大佛问答给出 88 米及实际使用的出处和摘录', async () => {
  const events = []
  const data = await ask({ message: '灵山大佛通高多少米', onEvent: (event) => events.push(event.type) }, {
    request() { assert.fail('默认模式无需请求') }
  })
  assert.match(data.reply, /88米/)
  assert.equal(data.answerMode, '随包知识')
  assert.equal(data.sources[0].id, 'ls-007')
  assert.match(data.sources[0].title, /灵山大佛/)
  assert.match(data.sources[0].excerpt, /88米/)
  assert.deepEqual(events, ['delta', 'done'])
})

test('随包问答区分路线资料与当天场次', () => {
  assert.match(answerFromBundle('带孩子走哪条路线').reply, /亲子轻松互动线/)
  assert.match(answerFromBundle('灵山经典必游线').reply, /九龙灌浴.*祥符禅寺.*灵山大佛.*灵山梵宫/)
  assert.deepEqual(answerFromBundle('九龙灌浴今天几点演出').sources, [])
  assert.deepEqual(answerFromBundle('阿尔卑斯山有多高').sources, [])
})

test('游客看到和听到的回复保留正文，省去引用和运行信息', () => {
  const { cleanVisitorReply, visitorRecommendationReason } = require(path.join(root, 'utils/visitor-reply'))
  const raw = [
    '<think>知识库命中</think>根据景区公开资料，灵山大佛高88米[1]。',
    '九龙灌浴的场次请看景区当天公告。来源：测试手册。',
    '## 参考资料',
    '[1] 灵山手册 https://example.test/guide',
    '- 另一份手册',
    '【模型信息】：内部模式'
  ].join('\n')
  const expected = '灵山大佛高88米。\n九龙灌浴的场次请看景区当天公告。'
  assert.equal(cleanVisitorReply(raw), expected)
  assert.equal(cleanVisitorReply(expected), expected)
  assert.equal(cleanVisitorReply('来源资料：测试手册'), '')
  assert.equal(cleanVisitorReply('灵山大佛高88米。\n【模型信息】：内部模式'), '灵山大佛高88米。')
  assert.equal(visitorRecommendationReason('距离较近 · 来源可靠'), '距离较近')
})

test('网关适配只发送游客问题与景区 ID，保留服务端文献标题', async () => {
  const data = await ask({ message: '大佛多高', context: { location: { longitude: 1 }, chatMemory: ['history'] } }, {
    request(options) {
      assert.equal(options.url, fixtureEndpoint + '/functions/proxy')
      assert.deepEqual(options.data, { action: 'chat', payload: { message: '大佛多高', context: { villageId: 'wuxi-lingshan-scenic-area' } } })
      options.success({ statusCode: 200, data: { reply: '高88米', fallback: true, sources: [{ title: '灵山大佛', section: '景区资料' }] } })
    }
  }, fixtureEndpoint)
  assert.equal(data.answerMode, '服务端本地知识')
  assert.equal(data.sources[0].title, '灵山大佛')
  assert.equal(data.sources[0].section, '景区资料')
})

test('区分在线模型标记，不把无推理证据的网关答复归为模型', async () => {
  for (const [timing, expected] of [[{ llmMs: 100 }, '在线模型'], [{ totalMs: 1 }, '在线服务']]) {
    const data = await ask({ message: '你好' }, {
      request(options) {
        options.success({ statusCode: 200, data: { reply: '你好', fallback: false, timing } })
      }
    }, fixtureEndpoint)
    assert.equal(data.answerMode, expected)
  }
})

test('拒绝不安全的远程地址，网关断开或响应无效时仍返回带出处的随包答案', async () => {
  const noNetwork = { request() { assert.fail('应禁止请求') } }
  const brokenNetwork = { request(options) { options.fail({ errMsg: 'request:fail' }) } }
  const invalidResponse = { request(options) { options.success({ statusCode: 503, data: { error: 'not ready' } }) } }
  for (const [client, endpoint] of [[noNetwork, 'http://example.test'], [brokenNetwork, fixtureEndpoint], [invalidResponse, fixtureEndpoint]]) {
    const data = await ask({ message: '大佛多高' }, client, endpoint)
    assert.equal(data.answerMode, '随包知识')
    assert.match(data.reply, /88米/)
    assert.equal(data.sources[0].id, 'ls-007')
  }
})

test('保留本机云适配，宿主缺少音频能力时可继续运行', () => {
  global.wx = {}
  try {
    assert.equal(typeof platform.cloud.callFunction, 'function')
    assert.equal(platform.createAudioContext(), null)
    global.wx = { createInnerAudioContext() { throw Error('unsupported') } }
    assert.equal(platform.createAudioContext(), null)
  } finally {
    delete global.wx
  }
})

test('离线导览组件能投影点位并发出原地图点位事件', () => {
  let schematic
  global.Component = (definition) => { schematic = definition }
  try {
    require(path.join(root, 'components/guide-schematic/index'))
    let pins
    let tapped
    const component = {
      plotSize: { width: 200, height: 180 },
      setData(data) { pins = data.pins; this.routeSegments = data.routeSegments },
      triggerEvent: (event, data) => { tapped = { event, data } },
      updateMapLayers: schematic.methods.updateMapLayers
    }
    schematic.properties.markers.observer.call(component, [
      { id: 20, latitude: 31.42, longitude: 120.11, routeIndex: 1, callout: { content: '灵山大佛' } },
      { id: 21, latitude: 31.38, longitude: 120.10, routeIndex: 2 },
      { id: 22, latitude: NaN, longitude: 120.15 }
    ])
    assert.equal(pins.length, 2)
    assert.equal(pins[0].label, '灵山大佛')
    assert.deepEqual(pins.slice(0, 2).map((pin) => pin.routeIndex), [1, 2])
    assert.equal(component.routeSegments.length, 1)
    assert.match(component.routeSegments[0].style, /rotate\(/)
    assert.ok(pins[0].y < pins[1].y && pins[0].x > pins[1].x)
    schematic.methods.selectMarker.call(component, { currentTarget: { dataset: { id: '20' } } })
    assert.deepEqual(tapped, { event: 'markertap', data: { markerId: 20 } })

    const buddha = { id: 20, latitude: 31.42, longitude: 120.11, title: '灵山大佛' }
    const fountain = { id: 21, latitude: 31.38, longitude: 120.10, title: '九龙灌浴' }
    const overview = {
      data: { markers: [buddha, fountain], overview: true },
      setData(update) { this.rendered = update },
      updateMapLayers: schematic.methods.updateMapLayers
    }
    schematic.properties.overview.observer.call(overview, true)
    assert.match(overview.rendered.pins[0].landmark.image, /spot-lingshan-buddha\.jpg$/)
    assert.deepEqual(overview.rendered.pins.map((pin) => pin.label), ['灵山大佛', '九龙灌浴'])
  } finally {
    delete global.Component
  }
})

test('公测试包只使用景域随行后端，不携带退役网关或私有项目配置', () => {
  const destination = fs.mkdtempSync(path.join(os.tmpdir(), 'jingyu-scenic-public-profile-'))
  try {
    stageEcsMiniProgram(destination)
    const config = require(path.join(destination, 'utils/finclip-config.js'))
    assert.equal(config.gatewayOrigin, '')
    assert.match(config.localServiceOrigin, /\/finclip-api$/)
    assert.equal(fs.existsSync(path.join(destination, 'fide.project.config.json')), false)
    assert.equal(fs.existsSync(path.join(destination, 'project.private.config.json')), false)
  } finally {
    fs.rmSync(destination, { recursive: true, force: true })
  }
})
