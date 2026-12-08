const crypto = require('crypto')

function clamp(value, min, max, fallback) {
  const number = Number(value)
  if (!Number.isFinite(number)) return fallback
  return Math.min(max, Math.max(min, Math.round(number)))
}

function contentHash(content) {
  return crypto.createHash('sha1').update(String(content || '').trim()).digest('hex')
}

function splitLongBlock(text, maxChars) {
  const normalized = String(text || '').replace(/\s+/g, ' ').trim()
  if (!normalized) return []
  if (normalized.length <= maxChars) return [normalized]
  const sentences = normalized.match(/[^。！？；.!?;]+[。！？；.!?;]?/g) || [normalized]
  const parts = []
  let current = ''
  sentences.forEach((sentence) => {
    if (current && current.length + sentence.length > maxChars) {
      parts.push(current)
      current = ''
    }
    if (sentence.length > maxChars) {
      if (current) parts.push(current)
      for (let index = 0; index < sentence.length; index += maxChars) parts.push(sentence.slice(index, index + maxChars))
      current = ''
    } else {
      current += sentence
    }
  })
  if (current) parts.push(current)
  return parts.filter(Boolean)
}

function parseBlocks(source) {
  const lines = String(source || '').replace(/\r\n?/g, '\n').split('\n')
  const headings = []
  const blocks = []
  let paragraph = []
  let page = 1

  const flush = () => {
    const text = paragraph.join(' ').replace(/\s+/g, ' ').trim()
    if (text) blocks.push({ text, headingPath: headings.filter(Boolean).join(' / '), page })
    paragraph = []
  }

  lines.forEach((line) => {
    const pageMatch = line.match(/^\s*---\s*page\s+(\d+)\s*---\s*$/i)
    if (pageMatch) {
      flush()
      page = Number(pageMatch[1]) || page
      return
    }
    const heading = line.match(/^\s*(#{1,6})\s+(.+?)\s*$/)
    if (heading) {
      flush()
      const level = heading[1].length
      headings.splice(level - 1)
      headings[level - 1] = heading[2].trim()
      return
    }
    if (!line.trim()) {
      flush()
      return
    }
    paragraph.push(line.trim())
  })
  flush()
  return blocks
}

function chunkDocument(source, options = {}) {
  const targetChars = clamp(options.targetChars, 80, 1500, 800)
  const minChars = clamp(options.minChars, 1, targetChars, Math.min(220, targetChars))
  const maxChars = clamp(options.maxChars, targetChars, 3000, Math.max(1400, targetChars))
  const overlapChars = clamp(options.overlapChars, 0, Math.min(300, Math.floor(maxChars / 3)), 100)
  const maxChunks = clamp(options.maxChunks, 1, 1000, 500)
  const blocks = parseBlocks(source).flatMap((block) => splitLongBlock(block.text, maxChars).map((text) => ({ ...block, text })))
  const chunks = []
  let current = null

  const pushCurrent = () => {
    if (!current || !current.content.trim()) return
    const content = current.content.trim().slice(0, maxChars)
    chunks.push({
      chunkIndex: chunks.length,
      headingPath: current.headingPath,
      page: current.page,
      content,
      charCount: content.length,
      contentHash: contentHash(content)
    })
    current = null
  }

  blocks.forEach((block) => {
    if (chunks.length >= maxChunks) return
    const sameSection = current && current.headingPath === block.headingPath && current.page === block.page
    const joinedLength = current ? current.content.length + 1 + block.text.length : block.text.length
    if (current && (!sameSection || joinedLength > targetChars || joinedLength > maxChars)) pushCurrent()
    if (!current) {
      const previous = chunks[chunks.length - 1]
      const overlap = previous && previous.headingPath === block.headingPath && overlapChars
        ? previous.content.slice(-overlapChars)
        : ''
      current = { headingPath: block.headingPath, page: block.page, content: overlap ? `${overlap}\n${block.text}` : block.text }
    } else {
      current.content += `\n${block.text}`
    }
    if (current.content.length >= maxChars) pushCurrent()
  })
  pushCurrent()

  if (chunks.length > 1 && chunks[chunks.length - 1].charCount < minChars) {
    const last = chunks[chunks.length - 1]
    const previous = chunks[chunks.length - 2]
    if (last.headingPath === previous.headingPath && previous.content.length + 1 + last.content.length <= maxChars) {
      const merged = `${previous.content}\n${last.content}`
      chunks.splice(chunks.length - 2, 2, { ...previous, content: merged, charCount: merged.length, contentHash: contentHash(merged) })
    }
  }
  return chunks.slice(0, maxChunks).map((chunk, index) => ({ ...chunk, chunkIndex: index }))
}

module.exports = { chunkDocument, contentHash, parseBlocks, splitLongBlock }
