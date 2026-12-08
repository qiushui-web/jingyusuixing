function normalizeText(text) {
  return String(text || '').toLowerCase().replace(/\s+/g, '')
}

function queryTerms(query) {
  const text = normalizeText(query).replace(/[，。！？、,.!?；;：:（）()]/g, '')
  const terms = new Set()
  if (text.length >= 2) terms.add(text)
  const searchable = text.replace(/(请问|麻烦问下|我想问下|请问一下|有些什么|有什么|怎么安排|怎么调整|怎么游览|怎么走|怎么样|如何|可以吗|能不能|是不是|有没有|多少|几级|几米|几点|哪里|哪儿|吗|呢|呀|啊|吧|的|了|我想|想要|一下)/g, '')
  for (let size = Math.min(4, searchable.length); size >= 2; size -= 1) {
    for (let index = 0; index <= searchable.length - size; index += 1) terms.add(searchable.slice(index, index + size))
  }
  const domainExpansions = [
    [/(游览顺序|推荐.*逛|先看什么|怎么游览|怎么走|怎么玩)/, ['经典路线', '游览点位顺序', '导览路线']],
    [/(腿疼|脚疼|走不动|少走路)/, ['行动不便', '观光车', '无障碍', '减少连续台阶']],
    [/(下雨|带伞|雨天)/, ['降雨', '雨具']],
    [/(门票.*多少|票价|多少钱|优惠)/, ['门票价格', '票务', '官方公告', '购票和入园时间']],
    [/(今天|今日|现在|明天|当日).*(场次|演出|几点|开始)/, ['当日场次与闭馆', '当天公告', '入口电子屏']],
    [/(今天|今日|现在|明天|当日).*(开放|营业|闭馆|关门)/, ['当日场次与闭馆', '当日公告', '现场工作人员']],
    [/(?=.*(?:母婴室|厕所|卫生间|洗手间))(?=.*(?:多少|几个|数量|哪里|附近))/, ['现场设施与游客服务', '游客中心', '现场导览图']],
    [/(轮椅|无障碍|坡道|坐轮椅)/, ['行动不便', '无障碍设施', '入口坡道', '通行条件']],
    [/(梵宫|灵山梵宫)/, ['穹顶', '东阳木雕', '琉璃']],
    [/(五印坛城|坛城)/, ['金顶', '曼茶罗壁画', '转经廊']],
    [/(大佛|灵山大佛)/, ['通高', '青铜', '登云道']],
    [/(错过|沒赶上|没赶上).*(九龙灌浴|演出)|((九龙灌浴|演出).*(错过|沒赶上|没赶上))/, ['等待演出与演后改线路线', '当天场次', '出口方向']]
  ]
  domainExpansions.forEach(([pattern, values]) => {
    if (pattern.test(text)) values.forEach((value) => {
      terms.add(normalizeText(value))
      for (let size = Math.min(4, value.length); size >= 2; size -= 1) {
        for (let index = 0; index <= value.length - size; index += 1) terms.add(normalizeText(value.slice(index, index + size)))
      }
    })
  })
  return Array.from(terms)
}

function cosineSimilarity(left, right) {
  if (!Array.isArray(left) || !Array.isArray(right) || !left.length || left.length !== right.length) return 0
  let dot = 0
  let leftNorm = 0
  let rightNorm = 0
  for (let index = 0; index < left.length; index += 1) {
    const a = Number(left[index]) || 0
    const b = Number(right[index]) || 0
    dot += a * b
    leftNorm += a * a
    rightNorm += b * b
  }
  return leftNorm && rightNorm ? dot / Math.sqrt(leftNorm * rightNorm) : 0
}

function lexicalScore(chunk, query, terms = queryTerms(query)) {
  const title = normalizeText(chunk.title || '')
  const heading = normalizeText(chunk.headingPath || '')
  const content = normalizeText(`${chunk.content || ''} ${(chunk.keywords || []).toString()}`)
  if (!(title || heading || content) || !terms.length) return 0
  let score = 0
  terms.forEach((term) => {
    const weight = term.length * term.length
    if (title.includes(term)) score += weight * 5
    else if (heading.includes(term)) score += weight * 3
    else if (content.includes(term)) score += weight
  })
  const normalizedQuery = normalizeText(query)
  if (title.includes(normalizedQuery)) score += 120
  else if (heading.includes(normalizedQuery)) score += 80
  else if (content.includes(normalizedQuery)) score += 24
  return score
}

function reciprocalRankFusion(lists, limit, k = 60) {
  const merged = new Map()
  lists.forEach((list) => list.forEach((item, index) => {
    const id = String(item._id || item.contentHash || `${item.title}:${item.chunkIndex}`)
    const current = merged.get(id) || { ...item, rrfScore: 0 }
    current.rrfScore += 1 / (k + index + 1)
    current.lexicalScore = Math.max(Number(current.lexicalScore || 0), Number(item.lexicalScore || 0))
    current.vectorScore = Math.max(Number(current.vectorScore || 0), Number(item.vectorScore || 0))
    merged.set(id, current)
  }))
  return Array.from(merged.values()).sort((a, b) => b.rrfScore - a.rrfScore).slice(0, limit)
}

function timestampOf(value) {
  if (value === undefined || value === null || value === '') return 0
  const numeric = Number(value)
  if (Number.isFinite(numeric)) return numeric > 0 ? numeric : 0
  const parsed = Date.parse(String(value))
  return Number.isFinite(parsed) ? parsed : 0
}

function normalizeAccessScope(value) {
  if (Array.isArray(value)) return value.map((item) => String(item).trim().toLowerCase()).filter(Boolean)
  return String(value || '').split(',').map((item) => item.trim().toLowerCase()).filter(Boolean)
}

function knowledgeAccessReason(chunk, options = {}) {
  const now = Number(options.now) || Date.now()
  const requesterRole = String(options.requesterRole || 'visitor').trim().toLowerCase()
  if (chunk.simulated === true && requesterRole === 'visitor') return 'access'
  const validFrom = timestampOf(chunk.validFrom)
  const validUntil = timestampOf(chunk.validUntil)
  if ((validFrom && validFrom > now) || (validUntil && validUntil < now)) return 'expired'

  const verificationStatus = String(chunk.verificationStatus || '').trim().toLowerCase()
  const acceptedStatuses = ['verified', 'published', 'approved', 'reviewed', 'third_party']
  if (verificationStatus && !acceptedStatuses.includes(verificationStatus)) return 'unverified'

  const visibility = String(chunk.visibility || 'public').trim().toLowerCase()
  if (visibility === 'admin' && requesterRole !== 'admin') return 'access'
  if (visibility === 'internal' && !['admin', 'operator'].includes(requesterRole)) return 'access'
  const accessScope = normalizeAccessScope(chunk.accessScope)
  if (accessScope.length && !accessScope.includes('*') && !accessScope.includes('public') && !accessScope.includes(requesterRole)) return 'access'
  return ''
}

function hybridRetrieve(chunks = [], options = {}) {
  const villageId = String(options.villageId || '')
  const spotId = String(options.spotId || '')
  const query = String(options.query || '').trim()
  const keywordTopK = Math.max(1, Number(options.keywordTopK) || 30)
  const vectorTopK = Math.max(1, Number(options.vectorTopK) || 30)
  const mergeTopK = Math.max(1, Number(options.mergeTopK) || 40)
  const finalTopK = Math.max(1, Number(options.finalTopK) || 5)
  const threshold = Number.isFinite(Number(options.similarityThreshold)) ? Number(options.similarityThreshold) : 0
  const governance = { filteredExpired: 0, filteredUnverified: 0, filteredAccess: 0 }
  const pool = chunks.filter((chunk) => {
    if (!chunk || chunk.active === false || (villageId && chunk.villageId !== villageId)) return false
    const reason = knowledgeAccessReason(chunk, options)
    if (!reason) return true
    const key = reason === 'expired' ? 'filteredExpired' : reason === 'unverified' ? 'filteredUnverified' : 'filteredAccess'
    governance[key] += 1
    return false
  })

  const terms = queryTerms(query)
  const keyword = pool.map((chunk) => ({ ...chunk, lexicalScore: lexicalScore(chunk, query, terms) }))
    .filter((chunk) => chunk.lexicalScore > 0)
    .sort((a, b) => b.lexicalScore - a.lexicalScore)
    .slice(0, keywordTopK)
  const vector = Array.isArray(options.queryEmbedding) && options.queryEmbedding.length
    ? pool.map((chunk) => ({ ...chunk, vectorScore: cosineSimilarity(options.queryEmbedding, chunk.embedding) }))
      .filter((chunk) => chunk.vectorScore > 0 && chunk.vectorScore >= threshold)
      .sort((a, b) => b.vectorScore - a.vectorScore)
      .slice(0, vectorTopK)
    : []
  const merged = reciprocalRankFusion([keyword, vector], mergeTopK).map((chunk) => {
    const matchReasons = []
    let contextBoost = 0
    if (villageId && chunk.villageId === villageId) { contextBoost += 0.02; matchReasons.push('当前景区') }
    if (spotId && chunk.spotId === spotId) { contextBoost += 0.08; matchReasons.push('当前点位') }
    if (Number(chunk.sourceTrust || 0) >= 0.9) { contextBoost += 0.0001; matchReasons.push('来源可靠') }
    return { ...chunk, score: chunk.rrfScore + contextBoost, matchReasons }
  }).sort((a, b) => b.score - a.score)

  return {
    items: merged.slice(0, finalTopK),
    candidates: merged,
    meta: { poolSize: pool.length, keywordCandidates: keyword.length, vectorCandidates: vector.length, mergedCandidates: merged.length, ...governance }
  }
}

function prioritizeRouteMatches(items, query) {
  if (!/(怎么走|怎么玩|路线|怎么逛|怎么安排|改线)/.test(query)) return items
  const conditions = [
    [/老人|长辈|腿脚|少走路|走不动/, /老人|长辈|少走路/],
    [/小孩|孩子|亲子|带娃/, /小孩|孩子|亲子|带娃/],
    [/雨天|下雨/, /雨天|下雨/],
    [/两小时|两个小时|2\s*小时/, /两小时/]
  ]
  const requested = conditions.filter(([pattern]) => pattern.test(query))
  if (!requested.length) return items
  const routeScore = (item) => item.topic === 'route'
    ? requested.filter(([, pattern]) => pattern.test(item.title || '')).length
    : 0
  return [...items].sort((left, right) => routeScore(right) - routeScore(left))
}

module.exports = { normalizeText, queryTerms, lexicalScore, cosineSimilarity, reciprocalRankFusion, knowledgeAccessReason, hybridRetrieve, prioritizeRouteMatches }
