function normalize(value) {
  return String(value == null ? '' : value).trim().replace(/\s+/g, ' ')
}

function createVoiceCacheKey({ text = '', voice = '', speed = 1, volume = 1 } = {}) {
  const input = `${normalize(text)}|${normalize(voice)}|${Number(speed) || 1}|${Number(volume) || 1}`
  let hash = 2166136261
  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index)
    hash = Math.imul(hash, 16777619)
  }
  return `voice-${(hash >>> 0).toString(16)}`
}

function getFirstSpeakableSegment(text, maxLength = 90) {
  const value = normalize(text)
  if (!value) return ''
  const match = value.slice(0, maxLength).match(/^.*?[。！？!?；;]/)
  return (match ? match[0] : value.slice(0, maxLength)).trim()
}

function splitSpeechText(text, maxLength = 900) {
  const value = normalize(text)
  if (!value) return []
  const limit = Math.max(1, Number(maxLength) || 900)
  const segments = []
  let remaining = value

  while (remaining.length > limit) {
    let boundary = -1
    const start = Math.max(1, Math.floor(limit * 0.65))
    for (let index = limit; index >= start; index -= 1) {
      if (/[。！？!?；;，,、]/.test(remaining[index - 1])) {
        boundary = index
        break
      }
    }
    if (boundary < 1) boundary = limit
    segments.push(remaining.slice(0, boundary).trim())
    remaining = remaining.slice(boundary).trim()
  }
  if (remaining) segments.push(remaining)
  return segments
}

const speechWordBreaker = typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function'
  ? new Intl.Segmenter('zh', { granularity: 'word' })
  : null
const speechMarks = /[\s，,、。.!！?？；;：:“”‘’「」《》…（）()]/g

function splitAssistantSpeech(text, placeNames = []) {
  const output = []
  const sentences = String(text || '').replace(/\.(?=\s|$)/g, '.\n')
    .match(/[^\r\n。！？!?；;…]+(?:[。！？!?；;…]+[”’」』》）)]*)?|[。！？!?；;…]+/g) || []
  for (const sentence of sentences) {
    const line = normalize(sentence)
    if (!line.replace(speechMarks, '')) continue
    if (Array.from(line.replace(speechMarks, '')).length <= 15) {
      output.push(line)
      continue
    }

    // Offsets are UTF-16 indices, as returned by Intl.Segmenter and RegExp.
    const words = new Set()
    if (speechWordBreaker) {
      for (const word of speechWordBreaker.segment(line)) words.add(word.index)
    }
    const protectedCuts = new Set()
    function keepTogether(start, token) {
      if (Array.from(token).length > 14) return
      for (let i = start + 1; i < start + token.length; i++) protectedCuts.add(i)
    }
    for (const name of placeNames) {
      if (!name) continue
      for (let i = line.indexOf(name); i >= 0; i = line.indexOf(name, i + name.length)) keepTogether(i, name)
    }
    const units = /(?:大约|约)?(?:上午|下午|中午|晚上)?\d+(?:[:：.]\d+)*(?:公里|分钟|小时|米|元|点|号|路|%)?|[A-Za-z]+[\w-]*|[一二两三四五六七八九十百]+(?:点(?:半|[一二三四五六七八九十]+分)?|公里|分钟|小时|米|元)/g
    let match
    while ((match = units.exec(line))) keepTogether(match.index, match[0])

    let start = 0
    while (start < line.length) {
      const rest = Array.from(line.slice(start))
      if (rest.length <= 14 || rest.filter(ch => ch.replace(speechMarks, '')).length <= 14 && rest.length <= 15) {
        if (line.slice(start).trim()) output.push(line.slice(start).trim())
        break
      }
      const target = rest.length / Math.ceil(rest.length / 14)
      let bestScore = -Infinity
      let end = start
      let offset = start
      for (let length = 1; length <= 14; length++) {
        offset += rest[length - 1].length
        const left = line.slice(start, offset)
        const right = line.slice(offset)
        let score = -Math.abs(length - target)
        if (words.has(offset)) score += 4
        if (/[，、,：:\s]$/.test(left)) score += 14
        if (/^(?:然后|接着|随后|可以|建议|再|先|沿着|前往|参观|步行)/.test(right)) score += 9
        if (/^[的了着过，、,：:。！？!?”’）)]/.test(right) || /[从在把往和与的“（]$/.test(left)) score -= 25
        if (length < 4 || rest.length - length < 4) score -= 12
        if (protectedCuts.has(offset)) score -= 100
        if (score > bestScore) {
          bestScore = score
          end = offset
        }
      }
      const piece = line.slice(start, end).trim()
      if (piece) output.push(piece)
      start = end
    }
  }
  return output
}

module.exports = { createVoiceCacheKey, getFirstSpeakableSegment, splitSpeechText, splitAssistantSpeech }
