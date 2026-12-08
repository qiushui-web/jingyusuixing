const assert = require('node:assert/strict')
const { test } = require('node:test')
const { splitSpeechText, splitAssistantSpeech } = require('../miniprogram/utils/voice-cache')

test('小景分别读完整短句，刚好十五字的句子连同句号一次播出', () => {
  const exact = '一二三四五六七八九十一二三四五。'
  assert.deepEqual(splitAssistantSpeech('你好！' + exact + '请走这边。'), ['你好！', exact, '请走这边。'])
  assert.deepEqual(splitAssistantSpeech('走累了，先休息。'), ['走累了，先休息。'])
})

test('长句按自然停顿拆开并保留景点、时间和数量单位', () => {
  const names = ['灵山大照壁', '九龙灌浴', '游客中心']
  assert.deepEqual(splitAssistantSpeech('从灵山大照壁出发，先到九龙灌浴，再步行前往梵宫参观。', names),
    ['从灵山大照壁出发，', '先到九龙灌浴，', '再步行前往梵宫参观。'])
  const route = '今天下午15:30从游客中心出发步行约1.5公里后就能到达九龙灌浴。'
  const parts = splitAssistantSpeech(route, names)
  assert.equal(parts.join(''), route)
  for (const token of ['下午15:30', '游客中心', '约1.5公里', '九龙灌浴']) {
    assert.ok(parts.some(part => part.includes(token)), token)
  }
  assert.ok(parts.every(part => part.replace(/[。，:.\s]/g, '').length < 15))
})

test('语音长文本分段后保留全部原文并控制每段长度', () => {
  const source = `${'灵山大佛的历史与文化值得慢慢了解。'.repeat(40)}最后一句也要完整播报。`
  const segments = splitSpeechText(source, 120)

  assert.ok(segments.length > 1)
  assert.ok(segments.every((segment) => segment.length <= 120))
  assert.equal(segments.join(''), source)
})

test('短句语音不做多余拆分', () => {
  assert.deepEqual(splitSpeechText('欢迎来到灵山。'), ['欢迎来到灵山。'])
})

test('首段播出前不等待后续语音分段合成完成', async (t) => {
  const Module = require('node:module')
  const sceneVoicePath = require.resolve('../miniprogram/utils/scene-voice')
  const previousLoad = Module._load
  const previousWx = global.wx
  const calls = []
  const played = []
  let finishSecondSegment
  let ended
  let owner = ''
  let claimVersion = 0
  const audio = {
    autoplay: false,
    obeyMuteSwitch: false,
    onPlay() {},
    onEnded(listener) { ended = listener },
    onStop() {},
    onError() {},
    stop() {},
    play() { played.push(true) }
  }
  const globalVoice = {
    PRIORITIES: { PAGE_HINT: 20 },
    isMuted: () => false,
    isOwner: () => false,
    getPriority: (value) => Number(value),
    getActivePriority: () => -1,
    claim(name) { owner = name; claimVersion += 1; return true },
    getClaimVersion: () => claimVersion,
    isCurrent: (name, version) => owner === name && claimVersion === version,
    release() { owner = '' },
    registerStopper() {},
    registerController() {},
    _logConflict() {},
    markAnnounced() {}
  }
  const stubs = {
    './finclip-platform': { createAudioContext: () => audio },
    './runtime-store': { getState: () => ({ assistantSettings: {} }) },
    './assistant-client': {
      synthesizeSpeech({ text, cacheKey }) {
        calls.push({ text, cacheKey })
        if (calls.length === 1) return Promise.resolve({ audioBase64: 'AA==', ext: 'mp3' })
        return new Promise((resolve) => { finishSecondSegment = () => resolve({ audioBase64: 'AA==', ext: 'mp3' }) })
      }
    },
    './audio': {
      writeAudioFile: async () => '/tmp/scene-voice-test.mp3',
      removeAudioFile() {},
      downloadAudioSource: async (source) => source
    },
    './digital-human-runtime': { setStatus() {} },
    './global-voice': globalVoice,
    './voice-policy': { resolveVoice: () => 'test-voice' },
    './voice-cache': require('../miniprogram/utils/voice-cache'),
    './scene-voice-cache': { getPersistentAudio: () => '', rememberPersistentAudio() {} }
  }
  Module._load = function (request, parent, isMain) {
    if (parent && parent.filename === sceneVoicePath && stubs[request]) return stubs[request]
    return previousLoad.call(this, request, parent, isMain)
  }
  global.wx = {
    createInnerAudioContext: () => audio,
    env: { USER_DATA_PATH: '/tmp' },
    getFileSystemManager: () => ({ writeFile: ({ success }) => success(), unlink() {} })
  }
  delete require.cache[sceneVoicePath]
  const { playSceneVoice, stopSceneVoice } = require(sceneVoicePath)
  t.after(() => {
    stopSceneVoice()
    Module._load = previousLoad
    global.wx = previousWx
    delete require.cache[sceneVoicePath]
  })

  assert.equal(await playSceneVoice('灵山景点讲解。'.repeat(30)), true)
  assert.equal(calls.length, 2)
  assert.ok(calls[0].text.length <= 120)
  const { createVoiceCacheKey } = stubs['./voice-cache']
  for (const call of calls) {
    assert.equal(call.cacheKey, 'scene-v2:siliconflow-tts:' + createVoiceCacheKey({ text: call.text, voice: 'test-voice' }))
  }
  await new Promise((resolve) => setTimeout(resolve, 35))
  assert.equal(played.length, 1)

  finishSecondSegment()
  await new Promise((resolve) => setImmediate(resolve))
  ended()
  await new Promise((resolve) => setTimeout(resolve, 35))
  assert.equal(played.length, 2)
})
