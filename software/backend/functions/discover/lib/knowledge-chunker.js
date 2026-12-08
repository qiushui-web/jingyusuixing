const crypto = require('crypto')

function normalizeText(text) {
  return String(text || '').replace(/\r\n/g, '\n').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim()
}

function estimateTokens(text) {
  const value = normalizeText(text)
  const cjk = (value.match(/[\u4e00-\u9fff]/g) || []).length
  const latin = value.replace(/[\u4e00-\u9fff]/g, '').split(/\s+/).filter(Boolean).length
  return cjk + Math.ceil(latin * 1.3)
}

function splitSentences(text) {
  return normalizeText(text).split(/(?<=[。！？!?；;])\s*|\n+/).map((item) => item.trim()).filter(Boolean)
}

function contentHash(value) {
  return crypto.createHash('sha256').update(normalizeText(value)).digest('hex')
}

function chunkDocument(document = {}, options = {}) {
  const maxTokens = Number(options.maxTokens || 520)
  const overlapTokens = Number(options.overlapTokens || 70)
  const source = normalizeText(document.content || document.text || '')
  if (!source) return []
  const heading = String(document.title || '').trim()
  const sectionPath = String(document.sectionPath || '').trim()
  const sentences = splitSentences(source)
  const chunks = []
  let current = []
  let currentTokens = 0
  const flush = () => {
    if (!current.length) return
    const content = current.join(' ').trim()
    const embeddingText = [heading, sectionPath, document.spotId, content].filter(Boolean).join('\n')
    chunks.push({
      title: heading,
      sectionPath,
      spotId: String(document.spotId || ''),
      page: Number(document.page || 0),
      content,
      embeddingText,
      contentHash: contentHash(embeddingText),
      tokenCount: estimateTokens(content),
      chunkerVersion: 'semantic-v1'
    })
  }
  sentences.forEach((sentence) => {
    const tokenCount = estimateTokens(sentence)
    if (current.length && currentTokens + tokenCount > maxTokens) {
      const overlap = []
      let overlapCount = 0
      for (let index = current.length - 1; index >= 0 && overlapCount < overlapTokens; index -= 1) {
        overlap.unshift(current[index])
        overlapCount += estimateTokens(current[index])
      }
      flush()
      current = overlap
      currentTokens = overlapCount
    }
    current.push(sentence)
    currentTokens += tokenCount
  })
  flush()
  return chunks.map((chunk, index) => ({ ...chunk, chunkIndex: index }))
}

module.exports = { normalizeText, estimateTokens, splitSentences, contentHash, chunkDocument }
