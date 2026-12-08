const assert = require('node:assert/strict')
const path = require('node:path')
const { test } = require('node:test')

test('服务自检只有在检测音频播完后才通过', async () => {
  const listeners = new Map()
  const audio = {
    onPlay: (callback) => listeners.set('play', callback),
    onError: (callback) => listeners.set('error', callback),
    onEnded: (callback) => listeners.set('ended', callback),
    onStop: (callback) => listeners.set('stop', callback),
    onCanplay: (callback) => listeners.set('canplay', callback),
    offPlay: (callback) => { if (listeners.get('play') === callback) listeners.delete('play') },
    offError: (callback) => { if (listeners.get('error') === callback) listeners.delete('error') },
    offEnded: (callback) => { if (listeners.get('ended') === callback) listeners.delete('ended') },
    offStop: (callback) => { if (listeners.get('stop') === callback) listeners.delete('stop') },
    offCanplay: (callback) => { if (listeners.get('canplay') === callback) listeners.delete('canplay') },
    play() {},
    stop() {}
  }
  let definition
  global.wx = { createInnerAudioContext: () => audio, getStorageSync: () => null }
  global.Page = (value) => { definition = value }

  try {
    require(path.join(__dirname, '../miniprogram/packages/admin/service-check/index.js'))
    const page = {
      data: { stages: [{ id: 'play', status: 'idle', detail: '等待检查' }] },
      setData(update) { Object.assign(this.data, update) },
      updateStage(id, status, detail) {
        const stage = this.data.stages.find((item) => item.id === id)
        if (stage) Object.assign(stage, { status, detail })
      },
      formatError(error) { return error.message }
    }
    definition.onLoad.call(page)

    let settled = false
    const playback = definition.playAudioFile.call(page, 'test.wav').then(() => { settled = true })
    listeners.get('canplay')()
    listeners.get('play')()
    await Promise.resolve()

    assert.equal(settled, false)
    assert.equal(page.data.lastPlayMessage, '播放中，等待音频播报完成')

    listeners.get('ended')()
    await playback

    assert.equal(settled, true)
    assert.equal(page.data.lastPlayMessage, '播放成功，检测音频已完整播报')
    assert.equal(page.data.stages.find((item) => item.id === 'play').status, 'success')
  } finally {
    delete global.wx
    delete global.Page
  }
})
