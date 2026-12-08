const MAX_SAMPLES_PER_METRIC = 512
const MAX_METRICS = 128

const samplesByMetric = new Map()

function recordDuration(name, durationMs) {
  const key = String(name || '').replace(/[^a-zA-Z0-9_./-]/g, '_').slice(0, 100)
  if (!key) return
  const metricName = samplesByMetric.has(key) || key === 'metrics.other' || samplesByMetric.size < MAX_METRICS - 1
    ? key
    : 'metrics.other'
  const samples = samplesByMetric.get(metricName) || []
  samples.push(Math.max(0, Number(durationMs) || 0))
  if (samples.length > MAX_SAMPLES_PER_METRIC) samples.splice(0, samples.length - MAX_SAMPLES_PER_METRIC)
  samplesByMetric.set(metricName, samples)
}

function percentile(sorted, ratio) {
  if (!sorted.length) return 0
  return sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * ratio) - 1)]
}

function snapshot() {
  const metrics = {}
  for (const [name, samples] of samplesByMetric) {
    const sorted = [...samples].sort((left, right) => left - right)
    metrics[name] = {
      samples: sorted.length,
      p50Ms: percentile(sorted, 0.5),
      p95Ms: percentile(sorted, 0.95),
      maxMs: sorted[sorted.length - 1]
    }
  }
  return { windowSamplesPerMetric: MAX_SAMPLES_PER_METRIC, maxMetrics: MAX_METRICS, metrics }
}

function reset() {
  samplesByMetric.clear()
}

module.exports = { recordDuration, snapshot, reset }
