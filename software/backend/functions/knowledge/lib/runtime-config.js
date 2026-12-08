const PRESETS = Object.freeze({
  fast: {
    preset: 'fast', chunkTargetChars: 900, chunkOverlapChars: 80, summaryConcurrency: 2, embeddingBatchSize: 12,
    embeddingConcurrency: 2, keywordTopK: 16, vectorTopK: 16, mergeTopK: 20, rerankTopN: 10, finalTopK: 3,
    similarityThreshold: 0.32, queryRewriteEnabled: false, rerankEnabled: true, verifierEnabled: false,
    agentConcurrency: 2, requestTimeoutMs: 6000, maxRetries: 1, cacheTtlSeconds: 600, temperature: 0.5, maxTokens: 700
  },
  balanced: {
    preset: 'balanced', chunkTargetChars: 800, chunkOverlapChars: 100, summaryConcurrency: 3, embeddingBatchSize: 16,
    embeddingConcurrency: 3, keywordTopK: 30, vectorTopK: 30, mergeTopK: 40, rerankTopN: 20, finalTopK: 5,
    similarityThreshold: 0.3, queryRewriteEnabled: true, rerankEnabled: true, verifierEnabled: true,
    agentConcurrency: 3, requestTimeoutMs: 8000, maxRetries: 2, cacheTtlSeconds: 600, temperature: 0.55, maxTokens: 900
  },
  accurate: {
    preset: 'accurate', chunkTargetChars: 700, chunkOverlapChars: 120, summaryConcurrency: 3, embeddingBatchSize: 16,
    embeddingConcurrency: 3, keywordTopK: 50, vectorTopK: 50, mergeTopK: 60, rerankTopN: 30, finalTopK: 8,
    similarityThreshold: 0.24, queryRewriteEnabled: true, rerankEnabled: true, verifierEnabled: true,
    agentConcurrency: 3, requestTimeoutMs: 12000, maxRetries: 2, cacheTtlSeconds: 300, temperature: 0.35, maxTokens: 1200
  }
})

const RANGES = Object.freeze({
  chunkTargetChars: [300, 1500], chunkOverlapChars: [0, 300], summaryConcurrency: [1, 3], embeddingBatchSize: [1, 32],
  embeddingConcurrency: [1, 3], keywordTopK: [5, 100], vectorTopK: [5, 100], mergeTopK: [5, 120], rerankTopN: [3, 60],
  finalTopK: [2, 10], similarityThreshold: [0, 1], agentConcurrency: [1, 3], requestTimeoutMs: [3000, 20000],
  maxRetries: [0, 3], cacheTtlSeconds: [0, 3600], temperature: [0, 1], maxTokens: [256, 1600]
})

function resolvePreset(preset = 'balanced') {
  return { ...(PRESETS[preset] || PRESETS.balanced) }
}

function clamp(value, range, fallback) {
  const number = Number(value)
  if (!Number.isFinite(number)) return fallback
  const clamped = Math.min(range[1], Math.max(range[0], number))
  return Number.isInteger(range[0]) && Number.isInteger(range[1]) ? Math.round(clamped) : clamped
}

function normalizeRuntimeConfig(input = {}) {
  const base = resolvePreset(input.preset)
  const result = { ...base, ...input, preset: PRESETS[input.preset] ? input.preset : base.preset }
  Object.entries(RANGES).forEach(([key, range]) => { result[key] = clamp(result[key], range, base[key]) })
  ;['queryRewriteEnabled', 'rerankEnabled', 'verifierEnabled'].forEach((key) => { result[key] = result[key] !== false })
  result.mergeTopK = Math.max(result.mergeTopK, result.finalTopK)
  result.rerankTopN = Math.max(result.rerankTopN, result.finalTopK)
  return result
}

module.exports = { PRESETS, RANGES, resolvePreset, normalizeRuntimeConfig }
