const { spots, routes, sourceTitle } = require('./lingshan-content')
const { gatewayOrigin } = require('./finclip-config')

const sceneNames = {
  bundle: '随包知识',
  gateway: '服务端本地知识',
  model: '在线模型',
  remote: '在线服务'
}
const answerOnly = { type: 'none', label: '' }

function factAnswer(reply, title, id, excerpt) {
  return {
    reply,
    sources: [{ id, title: sourceTitle + ' · ' + title, excerpt }],
    answerMode: sceneNames.bundle,
    action: answerOnly
  }
}

function answerFromBundle(question) {
  const text = String(question || '').trim()
  const spot = spots.find((item) => text.includes(item.name))
    || (/大佛/.test(text) ? spots.find((item) => item.id === 'ls-007') : null)
    || (/梵宫/.test(text) ? spots.find((item) => item.id === 'ls-009') : null)
  if (spot && !/今天|现在几点|实时|明天|最新|多少钱|票价|库存|预订|怎么走|路线|多远|评价/.test(text)) {
    const { intro, storyValue, openTips } = spot
    if (/几点|时段|场次|开放/.test(text) && openTips) {
      return factAnswer(openTips, spot.name, spot.id, openTips)
    }
    if (!/几点|时段|场次|开放/.test(text)) {
      const evidence = [intro, storyValue].filter(Boolean).join('')
      return factAnswer(evidence, spot.name, spot.id, evidence)
    }
  }
  const namedRoute = routes.find((item) => text.includes(item.name))
  if ((namedRoute || /路线|怎么游览|游览顺序/.test(text)) && !/最快|地图导航|实时|路况|现在|距离|多远/.test(text)) {
    const route = namedRoute || routes.find((item) => /亲子|带孩子|轻松/.test(text) ? item.id === 'ls-route-family'
        : /历史|文化|深度/.test(text) ? item.id === 'ls-route-culture' : item.id === 'ls-route-classic')
    const stops = route.stages.map((stage, index) => {
      if (index === 0) return '先看' + stage + '。'
      if (index === route.stages.length - 1) return '最后去' + stage + '。'
      return (index % 2 ? '再去' : '接着看') + stage + '。'
    })
    const evidence = stops.join('') + '留出' + route.duration + '。'
    return factAnswer('我推荐' + route.name + '。' + evidence, route.name, route.id, evidence)
  }
  return {
    reply: /今天|明天|开放|演出|场次|票价|库存/.test(text)
      ? '我现在还不确定。场次和开放看当天公告。价格和余量问店家。'
      : '这个我还不确定。你想去哪一站？',
    sources: [],
    answerMode: sceneNames.bundle,
    action: answerOnly
  }
}

function normalizeSources(sources) {
  if (!Array.isArray(sources)) return []
  return sources.slice(0, 8).map((source, index) => ({
    id: String(index),
    title: String(source && (source.title || source.sourceTitle || source.source || source.titlePath) || '').slice(0, 150),
    section: String(source && source.section || '').slice(0, 150),
    excerpt: String(source && (source.snippet || source.excerpt || source.text || source.content) || '').slice(0, 330)
  })).filter((source) => source.title)
}

function requestAnswer(api, origin, question) {
  return new Promise((resolve, reject) => {
    api.request({
      url: origin + '/functions/proxy',
      method: 'POST',
      header: { 'content-type': 'application/json' },
      timeout: 12000,
      data: { action: 'chat', payload: { message: question, context: { villageId: 'wuxi-lingshan-scenic-area' } } },
      success(response) {
        const result = response.data || {}
        if (response.statusCode !== 200 || result.error || typeof result.reply !== 'string' || !result.reply.trim()) {
          reject(new Error('gateway_answer_unavailable'))
          return
        }
        const mode = result.fallback || result.no_api_key ? sceneNames.gateway
          : result.fallback === false && Number(result.timing && result.timing.llmMs) > 0 ? sceneNames.model : sceneNames.remote
        resolve({
          reply: result.reply,
          sources: normalizeSources(result.sources),
          answerMode: mode,
          action: answerOnly
        })
      },
      fail: reject
    })
  })
}

async function ask({ message, onEvent }, api = wx, origin = gatewayOrigin) {
  const question = String(message || '').trim().slice(0, 800)
  const endpoint = String(origin || '').trim().replace(/\/+$/, '')
  // Loopback HTTP is for development only. The configured remote origin uses HTTPS.
  const allowed = /^https:\/\/[a-z0-9.-]+(?::\d+)?$/i.test(endpoint)
    || /^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(endpoint)
  let result
  if (allowed && api && typeof api.request === 'function') {
    try { result = await requestAnswer(api, endpoint, question) } catch (_) {}
  }
  result = result || answerFromBundle(question)
  if (typeof onEvent === 'function') {
    onEvent({ type: 'delta', text: result.reply })
    onEvent({ type: 'done' })
  }
  return result
}

module.exports = { ask, answerFromBundle, normalizeSources }
