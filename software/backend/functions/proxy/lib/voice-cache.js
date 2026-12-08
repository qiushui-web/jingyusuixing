const crypto = require('crypto')

function normalize(value) {
  return String(value == null ? '' : value).trim().replace(/\s+/g, ' ')
}

function createVoiceCacheKey({ text = '', voice = '', speed = 1, volume = 1 } = {}) {
  const raw = JSON.stringify({ text: normalize(text), voice: normalize(voice), speed: Number(speed) || 1, volume: Number(volume) || 1 })
  return crypto.createHash('sha1').update(raw).digest('hex')
}

function getFirstSpeakableSegment(text, maxLength = 90) {
  const value = normalize(text)
  if (!value) return ''
  const match = value.slice(0, maxLength).match(/^.*?[。！？!?；;]/)
  return (match ? match[0] : value.slice(0, maxLength)).trim()
}

module.exports = { createVoiceCacheKey, getFirstSpeakableSegment }
