function normalizeContent(value) {
  return String(value || '')
    .toLowerCase()
    .replace(/[\s，。！？、,.!?；;：:（）()【】\[\]“”"']/g, '')
}

function shingles(value, size = 2) {
  const normalized = normalizeContent(value)
  const result = new Set()
  if (!normalized) return result
  if (normalized.length <= size) {
    result.add(normalized)
    return result
  }
  for (let index = 0; index <= normalized.length - size; index += 1) result.add(normalized.slice(index, index + size))
  return result
}

function jaccardSimilarity(left, right) {
  const a = shingles(left)
  const b = shingles(right)
  if (!a.size || !b.size) return 0
  let intersection = 0
  a.forEach((value) => { if (b.has(value)) intersection += 1 })
  return intersection / (a.size + b.size - intersection)
}

function documentKey(item) {
  return String(item.documentId || item.source || item.title || 'unknown')
}

function formatContextItem(item, index) {
  const title = item.title || item.source || '景区资料'
  const location = [item.headingPath || item.sectionPath, Number(item.page) > 0 ? `第${Number(item.page)}页` : ''].filter(Boolean).join(' · ')
  return `[${index + 1}] ${title}${location ? `（${location}）` : ''}：${String(item.content || '').trim()}`
}

function selectKnowledgeContext(items = [], options = {}) {
  const maxItems = Math.max(1, Number(options.maxItems) || 5)
  const maxPerDocument = Math.max(1, Number(options.maxPerDocument) || 2)
  const maxChars = Math.max(200, Number(options.maxChars) || 5600)
  const similarityThreshold = Math.min(1, Math.max(0.5, Number(options.similarityThreshold) || 0.86))
  const selected = []
  const documentCounts = new Map()
  const seenHashes = new Set()
  const stats = { inputCount: items.length, duplicateCount: 0, documentQuotaCount: 0, budgetSkippedCount: 0, selectedCount: 0, contextChars: 0 }
  let context = ''

  for (const item of items) {
    if (!item || !String(item.content || '').trim() || selected.length >= maxItems) continue
    const normalized = normalizeContent(item.content)
    const hash = String(item.contentHash || normalized)
    const duplicate = seenHashes.has(hash) || selected.some((existing) => jaccardSimilarity(existing.content, item.content) >= similarityThreshold)
    if (duplicate) {
      stats.duplicateCount += 1
      continue
    }
    const key = documentKey(item)
    if ((documentCounts.get(key) || 0) >= maxPerDocument) {
      stats.documentQuotaCount += 1
      continue
    }
    const line = formatContextItem(item, selected.length)
    const separator = context ? '\n' : ''
    if (context.length + separator.length + line.length > maxChars) {
      stats.budgetSkippedCount += 1
      continue
    }
    context += separator + line
    selected.push(item)
    documentCounts.set(key, (documentCounts.get(key) || 0) + 1)
    seenHashes.add(hash)
  }

  stats.selectedCount = selected.length
  stats.contextChars = context.length
  return { items: selected, context, stats }
}

module.exports = { normalizeContent, jaccardSimilarity, selectKnowledgeContext }
