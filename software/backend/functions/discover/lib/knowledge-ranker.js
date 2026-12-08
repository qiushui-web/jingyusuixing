function tokenize(text) {
  const value = String(text || '').toLowerCase().replace(/[\s，。！？、,.!?；;：:（）()]+/g, ' ').trim()
  const words = value.split(/\s+/).filter((item) => item.length > 1)
  const cjk = (value.match(/[\u4e00-\u9fff]{2,}/g) || []).flatMap((item) => {
    const grams = []
    for (let index = 0; index < item.length - 1; index += 1) grams.push(item.slice(index, index + 2))
    return grams
  })
  const synonyms = { 厕所: ['卫生间', '洗手间'], 卫生间: ['厕所', '洗手间'], 怎么走: ['路线', '导航', '步行'], 停车: ['停车场'] }
  const expanded = []
  const expansionRules = [
    [/(游览顺序|推荐.*逛|先看什么|怎么游览)/, ['经典路线', '游览点位顺序', '导览路线']],
    [/(腿疼|脚疼|走不动|少走路)/, ['行动不便', '观光车', '无障碍']],
    [/(下雨|带伞|雨天)/, ['降雨', '雨具']],
    [/(门票.*多少|票价|多少钱)/, ['门票价格', '票务', '官方公告']]
  ]
  expansionRules.forEach(([pattern, values]) => { if (pattern.test(value)) expanded.push(...values) })
  return Array.from(new Set(words.concat(cjk).concat(words.flatMap((word) => synonyms[word] || [])).concat(expanded)))
}

function canRetrieveKnowledge(chunk, options = {}) {
  const now = Number(options.now) || Date.now()
  const role = String(options.requesterRole || 'visitor').toLowerCase()
  const toTimestamp = (value) => {
    if (value === undefined || value === null || value === '') return 0
    const numeric = Number(value)
    if (Number.isFinite(numeric)) return numeric > 0 ? numeric : 0
    const parsed = Date.parse(String(value))
    return Number.isFinite(parsed) ? parsed : 0
  }
  const validFrom = toTimestamp(chunk.validFrom)
  const validUntil = toTimestamp(chunk.validUntil)
  if ((validFrom && validFrom > now) || (validUntil && validUntil < now)) return false
  const verification = String(chunk.verificationStatus || '').toLowerCase()
  if (verification && !['verified', 'published', 'approved', 'reviewed', 'third_party'].includes(verification)) return false
  const visibility = String(chunk.visibility || 'public').toLowerCase()
  if (visibility === 'admin' && role !== 'admin') return false
  if (visibility === 'internal' && !['admin', 'operator'].includes(role)) return false
  const scope = Array.isArray(chunk.accessScope) ? chunk.accessScope : String(chunk.accessScope || '').split(',')
  const normalizedScope = scope.map((item) => String(item).trim().toLowerCase()).filter(Boolean)
  return !normalizedScope.length || normalizedScope.includes('*') || normalizedScope.includes('public') || normalizedScope.includes(role)
}

function rankKnowledgeChunks(chunks = [], options = {}) {
  const query = String(options.query || '').trim().toLowerCase()
  const tokens = tokenize(query)
  const villageId = String(options.villageId || '')
  const spotId = String(options.spotId || '')
  return chunks.filter((chunk) => canRetrieveKnowledge(chunk, options)).map((chunk) => {
    const haystack = `${chunk.title || ''} ${chunk.content || ''} ${chunk.keywords || ''}`.toLowerCase()
    let score = tokens.reduce((sum, token) => sum + (haystack.includes(token) ? 1 : 0), 0)
    const matchReasons = []
    if (villageId && chunk.villageId === villageId && score > 0) { score += 1; matchReasons.push('当前景区') }
    if (spotId && chunk.spotId === spotId) { score += 3; matchReasons.push('当前点位') }
    if (query && haystack.includes(query)) { score += 4; matchReasons.push('完整命中') }
    if (Number(chunk.sourceTrust || 0) >= 0.9 && score > 0) { score += 0.5; matchReasons.push('来源可靠') }
    return { ...chunk, score, matchReasons }
  }).filter((chunk) => chunk.score > 0)
    .sort((a, b) => b.score - a.score || String(a.title || '').localeCompare(String(b.title || '')))
    .slice(0, Math.min(10, Number(options.topK) || 5))
}

module.exports = { tokenize, canRetrieveKnowledge, rankKnowledgeChunks }
