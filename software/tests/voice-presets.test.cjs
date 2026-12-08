const assert = require('node:assert/strict')
const { test } = require('node:test')
const { resolveVoiceOption } = require('../miniprogram/utils/voice-presets')

test('voice selection prefers the current key when a persisted option id is stale', () => {
  const selected = resolveVoiceOption('standard-female', 'steady-male')

  assert.equal(selected.id, 'steady-male')
  assert.equal(selected.voiceKey, 'steady-male')
})

test('voice selection keeps matching presets and resolves legacy keys', () => {
  assert.equal(resolveVoiceOption('standard-female', 'standard-female').name, '筱筱')
  assert.equal(resolveVoiceOption('', 'xiaoxiao').name, '筱筱')
})
