const assert = require('node:assert/strict')
const { test } = require('node:test')
const metrics = require('../backend/performance-metrics.cjs')

test('performance metrics expose rolling latency percentiles with bounded cardinality', () => {
  metrics.reset()
  for (let sample = 0; sample < 600; sample += 1) metrics.recordDuration('assistant.chat.total', sample)
  for (let name = 0; name < 140; name += 1) metrics.recordDuration('dynamic.' + name, name)

  const snapshot = metrics.snapshot()
  assert.equal(snapshot.windowSamplesPerMetric, 512)
  assert.equal(snapshot.maxMetrics, 128)
  assert.equal(Object.keys(snapshot.metrics).length, 128)
  assert.equal(snapshot.metrics['assistant.chat.total'].samples, 512)
  assert.ok(snapshot.metrics['assistant.chat.total'].p50Ms >= 343)
  assert.ok(snapshot.metrics['assistant.chat.total'].p95Ms >= 565)
  assert.ok(snapshot.metrics['metrics.other'].samples > 0)
})
