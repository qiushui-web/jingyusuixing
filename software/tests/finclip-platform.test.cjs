const assert = require('node:assert/strict')
const { test } = require('node:test')
const { supportsNativeMap, createAudioContext } = require('../miniprogram/utils/finclip-platform')
const fs = require('node:fs')
const path = require('node:path')

test('带原生地图与示意图分支的页面统一使用平台地图判断', () => {
  const miniProgram = path.resolve(__dirname, '../miniprogram')
  const config = require('../miniprogram/app.json')
  const pages = [...config.pages, ...config.subpackages.flatMap(group => group.pages.map(page => group.root + '/' + page))]
  const mapPages = pages.filter(page => {
    const template = fs.readFileSync(path.join(miniProgram, page + '.wxml'), 'utf8')
    return /<map\s/.test(template) && /<(?:guide-schematic|route-atlas)\b/.test(template)
  })
  assert.equal(mapPages.length, 6)
  for (const page of mapPages) {
    const script = fs.readFileSync(path.join(miniProgram, page + '.js'), 'utf8')
    assert.match(script, /Page\((?:protect\()?\{\s*data:\s*\{\s*nativeMap:\s*supportsNativeMap\(\)/, page)
  }
})

test('FinClip Studio preview uses the interactive map fallback', () => {
  const previousWx = global.wx
  global.wx = { getSystemInfoSync: () => ({ platform: 'devtools' }) }
  try {
    assert.equal(supportsNativeMap(), false)
  } finally {
    global.wx = previousWx
  }
})

test('FinClip mobile builds use the bundled map until native tiles are configured', () => {
  const previousWx = global.wx
  global.wx = { getSystemInfoSync: () => ({ platform: 'ios' }) }
  try {
    assert.equal(supportsNativeMap(), false)
  } finally {
    global.wx = previousWx
  }
})

test('audio context remains usable when optional event listeners are missing', () => {
  const previousWx = global.wx
  const audio = { play() {}, stop() {}, destroy() {} }
  global.wx = { createInnerAudioContext: () => audio }
  try {
    assert.equal(createAudioContext(), audio)
    assert.doesNotThrow(() => audio.onError(() => {}))
    assert.doesNotThrow(() => audio.onCanplay(() => {}))
  } finally {
    global.wx = previousWx
  }
})
