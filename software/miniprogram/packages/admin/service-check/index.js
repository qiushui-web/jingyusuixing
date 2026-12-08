const { cloud: weChatCloud } = require('../../../utils/finclip-platform')
const { protect } = require('../../../utils/admin-access')
const config = require('../../../utils/assistant-config')
const { normalizeAudioExt, writeAudioFile, removeAudioFile } = require('../../../utils/audio')
const { synthesizeSpeech } = require('../../../utils/assistant-client')
const globalVoice = require('../../../utils/global-voice')
const conflictLogUtil = require('../../../utils/voice-conflict-log')

const DEFAULT_TTS_TEXT = '你好，我是小景，语音讲解服务运行正常。'
const ttsProviderOptions = config.ttsProviderOptions || [
  { id: 'edge-tts', label: '自然语音', desc: '用于问答与景点讲解的在线语音。' },
  { id: 'auto', label: '自动回退', desc: '按后端可用性自动选择。' }
]

let innerAudio = null
let servicePlaybackToken = 0
let checkRunToken = 0
let currentAudioFile = ''
let autoRanOnce = false

function getStoredAssistantSettings() {
  try {
    const state = wx.getStorageSync('jingyusuixing_runtime_store') || {}
    const settings = state.assistantSettings || {}
    return {
      ...settings,
      remoteApiKey: String(settings.remoteApiKey || '').trim(),
      ttsProvider: String(settings.ttsProvider || config.ttsProvider || 'siliconflow-tts').trim()
    }
  } catch (error) {
    return {
      remoteApiKey: '',
      ttsProvider: config.ttsProvider || 'siliconflow-tts'
    }
  }
}

function getStoredRemoteApiKey() {
  return getStoredAssistantSettings().remoteApiKey || ''
}

function getTtsProviderLabel(provider) {
  const selectedProvider = String(provider || config.ttsProvider || 'siliconflow-tts').trim()
  const matched = ttsProviderOptions.find((item) => item.id === selectedProvider)
  return matched ? matched.label : selectedProvider
}

function saveStoredTtsProvider(provider) {
  try {
    const state = wx.getStorageSync('jingyusuixing_runtime_store') || {}
    const assistantSettings = {
      ...((state && state.assistantSettings) || {}),
      ttsProvider: provider
    }
    wx.setStorageSync('jingyusuixing_runtime_store', {
      ...state,
      assistantSettings
    })
  } catch (error) {}
}

function buildHealthText(summary = {}, healthData = {}) {
  const provider = summary.provider || healthData.ttsProvider || healthData.service || ''
  const model = summary.model || healthData.ttsModel || ''
  const fallbacks = Array.isArray(summary.fallbackProviders)
    ? summary.fallbackProviders
    : (Array.isArray(healthData.ttsFallbackProviders) ? healthData.ttsFallbackProviders : [])
  const parts = []
  if (provider) parts.push(provider)
  if (model) parts.push(model)
  const baseText = parts.length ? parts.join(' / ') : summary.detail || '已获取语音健康状态'
  return fallbacks.length ? `${baseText}，回退 ${fallbacks.join(' / ')}` : baseText
}

function requestPromise(options) {
  return new Promise((resolve, reject) => {
    wx.request({
      ...options,
      success: resolve,
      fail: reject
    })
  })
}

function requestArrayBuffer(url, header = {}) {
  return new Promise((resolve, reject) => {
    wx.request({
      url,
      method: 'GET',
      timeout: config.timeout || 45000,
      responseType: 'arraybuffer',
      header,
      success: resolve,
      fail: reject
    })
  })
}

function arrayBufferToBase64(buffer) {
  return wx.arrayBufferToBase64
    ? wx.arrayBufferToBase64(buffer)
    : ''
}

function createStageList() {
  return [
    { id: 'dns', title: '服务连接', status: 'idle', detail: '等待检查' },
    { id: 'health', title: '问答能力', status: 'idle', detail: '等待检查' },
    { id: 'tts', title: '语音生成', status: 'idle', detail: '等待检查' },
    { id: 'file', title: '音频准备', status: 'idle', detail: '等待检查' },
    { id: 'play', title: '语音播放', status: 'idle', detail: '等待检查' }
  ]
}

function dedupeBaseUrls(list = []) {
  const result = []
  list.forEach((item) => {
    const normalized = config.normalizeBaseUrl(item)
    if (normalized && !result.includes(normalized)) {
      result.push(normalized)
    }
  })
  return result
}

function buildTtsHealthSummary(healthData = {}) {
  if (!healthData) {
    return { ok: false, detail: '未获取到语音状态' }
  }
  if (healthData.ttsAvailable) {
    const fallbackProviders = Array.isArray(healthData.ttsFallbackProviders)
      ? healthData.ttsFallbackProviders
      : []
    const fallbackText = fallbackProviders.length ? `，可回退到 ${fallbackProviders.join(' / ')}` : ''
    return {
      ok: true,
      provider: healthData.ttsProvider || 'tts',
      model: healthData.ttsModel || '',
      fallbackProviders,
      detail: '语音生成服务可用'
    }
  }
  if (typeof healthData.ttsConfigured === 'boolean') {
    return {
      ok: healthData.ttsConfigured,
      provider: healthData.provider || 'siliconflow',
      model: healthData.ttsModel || config.ttsModel || '',
      fallbackProviders: [],
      detail: healthData.ttsConfigured ? '语音生成服务可用' : '语音生成服务暂未就绪'
    }
  }
  if (healthData.capabilities && typeof healthData.capabilities.tts === 'string') {
    const ttsText = String(healthData.capabilities.tts)
    const ready = /ready/i.test(ttsText)
    return {
      ok: ready,
      detail: ready ? '语音生成服务可用' : '语音生成服务暂未就绪'
    }
  }
  return {
    ok: false,
    detail: '语音生成服务暂未就绪'
  }
}

function isServicePayloadReady(payload = {}) {
  if (payload.ok) return true
  if (String(payload.status || '').toLowerCase() === 'ok') return true
  return false
}

Page(protect({
  data: {
    baseUrl: config.getBaseUrl(),
    baseUrlInput: config.getBaseUrl(),
    defaultBaseUrl: config.defaultBaseUrl,
    candidateBaseUrls: dedupeBaseUrls(config.getBaseUrlCandidates(config.getBaseUrl())),
    running: false,
    detectedBaseUrl: '',
    summaryTone: 'idle',
    summaryTitle: '等待检测',
    summaryDesc: '进入页面后会自动执行服务检测与语音自检。',
    testText: DEFAULT_TTS_TEXT,
    stages: createStageList(),
    healthAttempts: [],
    ttsAttempts: [],
    ttsProviderOptions,
    selectedTtsProvider: getStoredAssistantSettings().ttsProvider || config.ttsProvider || 'siliconflow-tts',
    selectedTtsProviderLabel: getTtsProviderLabel(getStoredAssistantSettings().ttsProvider || config.ttsProvider || 'siliconflow-tts'),
    strictTtsProvider: false,
    healthProvider: '',
    healthModel: '',
    proxyBuildId: '',
    healthFallbacks: '',
    healthText: '',
    lastAudioFile: '',
    lastAudioExt: '',
    lastPlayMessage: '尚未播放检测音频',
    serviceAdvice: '如果某项检测未通过，可以尝试切换语音引擎或联系管理员。',
    conflictLog: [],
    conflictStats: { total: 0, conflictEvents: 0, mostCommonTypeLabel: '暂无数据', mostPreemptedOwnerLabel: '暂无数据' },
    conflictLogEmpty: true
  },

  onLoad(options = {}) {
    const provider = options.provider ? decodeURIComponent(options.provider) : this.data.selectedTtsProvider
    this.setData({
      selectedTtsProvider: provider,
      selectedTtsProviderLabel: getTtsProviderLabel(provider)
    })
    innerAudio = wx.createInnerAudioContext()
    innerAudio.autoplay = false
    innerAudio.obeyMuteSwitch = false
    this.unregisterCheckAudio = globalVoice.registerStopper(() => {
      servicePlaybackToken += 1
      if (innerAudio) innerAudio.stop()
    })
    this.unregisterCheckController = globalVoice.registerController('service-check-voice', () => {
      servicePlaybackToken += 1
      if (innerAudio) innerAudio.stop()
    })
    innerAudio.onError((error) => {
      this.updateStage('play', 'error', this.formatError(error))
      this.setData({ lastPlayMessage: this.formatError(error) })
    })
  },

  onShow() {
    this.reloadBaseUrl()
    this.refreshConflictLog()
    if (!autoRanOnce) {
      autoRanOnce = true
      this.runAllChecks()
    }
  },

  onUnload() {
    checkRunToken += 1
    servicePlaybackToken += 1
    autoRanOnce = false
    if (innerAudio) {
      innerAudio.destroy()
      innerAudio = null
    }
    if (this.unregisterCheckAudio) this.unregisterCheckAudio()
    if (this.unregisterCheckController) this.unregisterCheckController()
    removeAudioFile(currentAudioFile)
    currentAudioFile = ''
  },

  onHide() {
    checkRunToken += 1
    servicePlaybackToken += 1
    if (innerAudio) innerAudio.stop()
    globalVoice.stopAll()
  },

  reloadBaseUrl() {
    const baseUrl = config.getBaseUrl()
    this.setData({
      baseUrl,
      baseUrlInput: baseUrl,
      defaultBaseUrl: config.defaultBaseUrl,
      candidateBaseUrls: dedupeBaseUrls(config.getBaseUrlCandidates(baseUrl))
    })
  },

  onBaseUrlInput(event) {
    this.setData({ baseUrlInput: event.detail.value })
  },

  onTestTextInput(event) {
    this.setData({ testText: event.detail.value })
  },

  chooseTtsProvider(event) {
    const provider = event.currentTarget.dataset.provider || 'auto'
    saveStoredTtsProvider(provider)
    this.setData({
      selectedTtsProvider: provider,
      selectedTtsProviderLabel: getTtsProviderLabel(provider)
    })
  },

  toggleStrictProvider() {
    this.setData({ strictTtsProvider: !this.data.strictTtsProvider })
  },

  saveBaseUrl() {
    const baseUrl = config.setBaseUrl(this.data.baseUrlInput)
    this.setData({
      baseUrl,
      baseUrlInput: baseUrl,
      candidateBaseUrls: dedupeBaseUrls(config.getBaseUrlCandidates(baseUrl))
    })
    wx.showToast({ title: '服务地址已保存', icon: 'success' })
  },

  restoreDefaultBaseUrl() {
    const baseUrl = config.resetBaseUrl()
    this.setData({
      baseUrl,
      baseUrlInput: baseUrl,
      candidateBaseUrls: dedupeBaseUrls(config.getBaseUrlCandidates(baseUrl))
    })
    wx.showToast({ title: '已恢复默认地址', icon: 'success' })
  },

  createFreshState() {
    this.setData({
      running: true,
      detectedBaseUrl: '',
      summaryTone: 'running',
      summaryTitle: '检测中',
      summaryDesc: '正在依次检查域名、服务、语音接口、落盘与播放能力。',
      stages: createStageList(),
      healthAttempts: [],
      ttsAttempts: [],
      healthProvider: '',
      healthModel: '',
      healthFallbacks: '',
      healthText: '',
      lastPlayMessage: '检测尚未完成'
    })
  },

  updateStage(stageId, status, detail) {
    const stages = this.data.stages.map((item) => (
      item.id === stageId ? { ...item, status, detail } : item
    ))
    this.setData({ stages })
  },

  async runAllChecks() {
    if (this.data.running) return
    const runToken = ++checkRunToken
    this.createFreshState()
    this.clearAudioFile()
    const configuredBaseUrl = config.normalizeBaseUrl(this.data.baseUrlInput || this.data.baseUrl)
    const candidates = dedupeBaseUrls(config.getBaseUrlCandidates(configuredBaseUrl))
    this.setData({
      baseUrl: configuredBaseUrl,
      baseUrlInput: configuredBaseUrl,
      candidateBaseUrls: candidates
    })

    if (configuredBaseUrl === 'cloud-function') {
      await this.runCloudChecks(runToken)
      return
    }

    try {
      this.updateStage('dns', 'running', `准备检查 ${candidates.length} 个候选地址`)
      const healthResult = await this.checkHealthCandidates(candidates)
      if (runToken !== checkRunToken || globalVoice.isMuted()) return
      if (!healthResult.ok) {
        this.setData({
          running: false,
          summaryTone: 'error',
          summaryTitle: '服务不可达',
          summaryDesc: '正式地址或候选地址未通过健康检查，真机语音播报不可上线。'
        })
        return
      }

      const orderedTtsCandidates = dedupeBaseUrls([healthResult.baseUrl].concat(candidates))
      const ttsResult = await this.checkTtsCandidates(orderedTtsCandidates, this.data.testText)
      if (runToken !== checkRunToken || globalVoice.isMuted()) return
      if (!ttsResult.ok) {
        this.setData({
          running: false,
          detectedBaseUrl: healthResult.baseUrl,
          summaryTone: 'error',
          summaryTitle: '语音接口异常',
          summaryDesc: '服务健康检查通过，但 /api/tts 没有返回可播放音频。'
        })
        return
      }

      this.updateStage('file', 'running', '正在写入本地临时音频文件')
      const filePath = await writeAudioFile(ttsResult.audioBase64, ttsResult.ext, 'jy-sx-tts-check-')
      if (runToken !== checkRunToken || globalVoice.isMuted()) {
        removeAudioFile(filePath)
        return
      }
      const audioExt = normalizeAudioExt(ttsResult.ext || 'mp3')
      this.clearAudioFile()
      currentAudioFile = filePath
      this.setData({
        lastAudioFile: filePath,
        lastAudioExt: audioExt
      })
      this.updateStage('file', 'success', `音频已写入 ${audioExt.toUpperCase()} 临时文件`)

      await this.playAudioFile(filePath)
      this.setData({
        running: false,
        detectedBaseUrl: ttsResult.baseUrl,
        summaryTone: 'success',
        summaryTitle: '检测通过',
        summaryDesc: `当前语音链路已通过：${ttsResult.baseUrl}`
      })
    } catch (error) {
      this.setData({
        running: false,
        summaryTone: 'error',
        summaryTitle: '检测中断',
        summaryDesc: this.formatError(error)
      })
    }
  },

  async runCloudChecks(runToken = checkRunToken) {
    try {
      if (!weChatCloud || typeof weChatCloud.callFunction !== 'function') throw new Error('当前版本暂不支持在线服务')
      this.updateStage('dns', 'running', '正在连接导览服务')
      const healthResponse = await new Promise((resolve, reject) => {
        weChatCloud.callFunction({ name: 'proxy', data: { action: 'health' }, success: resolve, fail: reject })
      })
      if (runToken !== checkRunToken || globalVoice.isMuted()) return
      const result = healthResponse && healthResponse.result ? healthResponse.result : {}
      const healthData = result.data || {}
      if (result.status !== 200 || !healthData.ok) throw new Error('智能服务暂未就绪')
      this.updateStage('dns', 'success', '智能服务已连接')
      const ttsSummary = buildTtsHealthSummary(healthData)
      const configuredItems = [
        `对话${healthData.chatConfigured ? '已配置' : '未配置'}`,
        `语音合成${healthData.ttsConfigured ? '已配置' : '未配置'}`,
        `语音识别${healthData.asrConfigured ? '已配置' : '未配置'}`
      ]
      this.setData({
        detectedBaseUrl: '智能服务中心',
        healthProvider: ttsSummary.provider,
        healthModel: ttsSummary.model,
        proxyBuildId: healthData.proxyBuildId || '',
        healthText: configuredItems.join(' · '),
        healthAttempts: [{ baseUrl: '智能服务中心', ok: ttsSummary.ok, detail: configuredItems.join('，') }]
      })
      if (!healthData.proxyBuildId) {
        this.updateStage('health', 'error', '问答服务版本需要更新')
        this.setData({ running: false, summaryTone: 'error', summaryTitle: '服务需要更新', summaryDesc: '当前服务版本暂不支持完整的问答与语音检查。' })
        return
      }
      if (!ttsSummary.ok) {
        this.updateStage('health', 'error', '语音讲解服务暂未就绪')
        this.setData({ running: false, summaryTone: 'error', summaryTitle: '语音服务暂不可用', summaryDesc: '服务中心已连接，但语音讲解暂未就绪。' })
        return
      }
      this.updateStage('health', 'success', configuredItems.join('，'))
      this.updateStage('tts', 'running', '正在生成小景检测语音')
      const audioResult = await synthesizeSpeech({
        text: String(this.data.testText || DEFAULT_TTS_TEXT).slice(0, 120),
        voice: config.ttsVoice,
        provider: this.data.selectedTtsProvider || config.ttsProvider || 'siliconflow-tts',
        strictProvider: Boolean(this.data.strictTtsProvider && this.data.selectedTtsProvider !== 'auto')
      })
      if (runToken !== checkRunToken || globalVoice.isMuted()) return
      const fallbackDetail = Array.isArray(audioResult.fallbackFrom) && audioResult.fallbackFrom.length
        ? `，已从 ${audioResult.fallbackFrom.join(' / ')} 回退`
        : ''
      this.setData({ ttsAttempts: [{ baseUrl: '语音服务', ok: true, detail: '已生成可播放音频' }] })
      this.updateStage('tts', 'success', '语音生成成功')
      this.updateStage('file', 'running', '正在准备播放音频')
      const filePath = audioResult.audioBase64
        ? await writeAudioFile(audioResult.audioBase64, audioResult.ext || 'mp3', 'jy-sx-tts-check-')
        : await this.downloadCloudAudio(audioResult)
      if (runToken !== checkRunToken || globalVoice.isMuted()) {
        removeAudioFile(filePath)
        return
      }
      this.clearAudioFile()
      currentAudioFile = filePath
      this.setData({ lastAudioFile: filePath, lastAudioExt: normalizeAudioExt(audioResult.ext || 'mp3') })
      this.updateStage('file', 'success', '播放音频已准备完成')
      await this.playAudioFile(filePath)
      this.setData({ running: false, summaryTone: 'success', summaryTitle: '语音检测通过', summaryDesc: '服务连接、语音生成与播放已通过；问答与语音识别仅核对配置，尚未实测。' })
    } catch (error) {
      if (runToken !== checkRunToken) return
      const detail = this.formatError(error)
      this.setData({ running: false, summaryTone: 'error', summaryTitle: '检测未通过', summaryDesc: detail })
      const stages = this.data.stages
      const currentStage = stages.find((item) => item.status === 'running')
      if (currentStage) this.updateStage(currentStage.id, 'error', detail)
    }
  },

  downloadCloudAudio(result = {}) {
    return new Promise((resolve, reject) => {
      if (result.fileID && weChatCloud) {
        weChatCloud.downloadFile({ fileID: result.fileID, success: (res) => resolve(res.tempFilePath), fail: reject })
        return
      }
      if (result.audioUrl) {
        wx.downloadFile({ url: result.audioUrl, success: (res) => res.statusCode === 200 ? resolve(res.tempFilePath) : reject(new Error('音频下载失败')), fail: reject })
        return
      }
      reject(new Error('语音合成未返回音频文件'))
    })
  },

  async checkHealthCandidates(candidates = []) {
    const healthAttempts = []
    let dnsFailureCount = 0

    for (let index = 0; index < candidates.length; index += 1) {
      const baseUrl = candidates[index]
      this.updateStage('dns', 'running', `正在尝试 ${baseUrl}`)
      const healthPaths = config.getHealthPathCandidates ? config.getHealthPathCandidates(baseUrl) : ['/health']
      this.updateStage('health', 'running', `检测 ${baseUrl}${healthPaths[0] || '/health'}`)
      try {
        for (let healthIndex = 0; healthIndex < healthPaths.length; healthIndex += 1) {
          const path = healthPaths[healthIndex]
          const res = await requestPromise({
            url: `${baseUrl}${path}`,
            method: 'GET',
            timeout: 8000
          })
          if (res.statusCode >= 200 && res.statusCode < 300 && isServicePayloadReady(res.data || {})) {
            const ttsSummary = buildTtsHealthSummary(res.data)
            const provider = res.data && (res.data.ttsProvider || res.data.service)
              ? `，service=${res.data.ttsProvider || res.data.service}`
              : ''
            healthAttempts.push({
              baseUrl,
              ok: ttsSummary.ok,
              detail: `${path} -> HTTP ${res.statusCode}${provider}，${ttsSummary.detail}`
            })
            this.setData({ healthAttempts })
            this.updateStage('dns', 'success', `已连通 ${baseUrl}`)
            if (!ttsSummary.ok) {
              this.updateStage('health', 'error', `服务已连通，但语音未就绪：${ttsSummary.detail}`)
              break
            }
            this.updateStage('health', 'success', `健康检查通过：${path} -> HTTP ${res.statusCode}${provider}`)
            this.setData({
              healthProvider: ttsSummary.provider || res.data.ttsProvider || '',
              healthModel: ttsSummary.model || res.data.ttsModel || '',
              healthFallbacks: Array.isArray(ttsSummary.fallbackProviders)
                ? ttsSummary.fallbackProviders.join(' / ')
                : '',
              healthText: buildHealthText(ttsSummary, res.data)
            })
            return { ok: true, baseUrl, response: res }
          }
        }

        healthAttempts.push({ baseUrl, ok: false, detail: '候选健康检查路径均未通过' })
        this.setData({ healthAttempts })
      } catch (error) {
        const detail = this.formatError(error)
        if (/resolve|domain|dns/i.test(detail)) {
          dnsFailureCount += 1
        }
        healthAttempts.push({ baseUrl, ok: false, detail })
        this.setData({ healthAttempts })
      }
    }

    this.updateStage(
      'dns',
      'error',
      dnsFailureCount ? '存在域名解析失败或公网地址不可达' : '网络未能连通任何候选服务地址'
    )
    this.updateStage('health', 'error', '没有任何候选地址通过 /health 检查')
    return { ok: false }
  },

  async checkTtsCandidates(candidates = [], text = DEFAULT_TTS_TEXT) {
    const ttsAttempts = []
    const remoteApiKey = getStoredRemoteApiKey()

    for (let index = 0; index < candidates.length; index += 1) {
      const baseUrl = candidates[index]
      const requestCandidates = config.getTtsRequestCandidates
        ? config.getTtsRequestCandidates(baseUrl, {
          text: String(text || DEFAULT_TTS_TEXT).slice(0, 120),
          voice: config.ttsVoice,
          model: config.ttsModel,
          responseFormat: config.ttsResponseFormat || 'mp3',
          provider: this.data.selectedTtsProvider === 'auto' ? '' : this.data.selectedTtsProvider,
          strictProvider: Boolean(this.data.strictTtsProvider && this.data.selectedTtsProvider !== 'auto'),
          speed: 1,
          volume: 1
        }, remoteApiKey)
        : []
      for (let requestIndex = 0; requestIndex < requestCandidates.length; requestIndex += 1) {
        const requestMeta = requestCandidates[requestIndex]
        this.updateStage('tts', 'running', `检测 ${baseUrl}${requestMeta.path}`)
        try {
          const res = await requestPromise({
            url: `${baseUrl}${requestMeta.path}`,
            method: requestMeta.method || 'POST',
            timeout: 45000,
            header: requestMeta.header || { 'Content-Type': 'application/json' },
            data: requestMeta.data
          })
          if (requestMeta.adapter === 'digital-human-runtime-tts') {
            const payload = (res.data && (res.data.data || res.data)) || {}
            if (res.statusCode >= 200 && res.statusCode < 300 && payload.audioUrl) {
              const audioRes = await requestArrayBuffer(payload.audioUrl, requestMeta.header || {})
              const audioBase64 = arrayBufferToBase64(audioRes.data)
              if (audioBase64) {
                ttsAttempts.push({
                  baseUrl,
                  ok: true,
                  detail: `${requestMeta.path} -> HTTP ${res.statusCode}，${this.data.selectedTtsProviderLabel} 返回远程音频地址`
                })
                this.setData({ ttsAttempts })
                this.updateStage('tts', 'success', '开放接口返回成功，远程音频已拉取')
                return { ok: true, baseUrl, audioBase64, ext: 'mp3' }
              }
            }
          } else {
            const hasAudio = Boolean(res.data && res.data.audioBase64)
            if (res.statusCode >= 200 && res.statusCode < 300 && hasAudio) {
              const ext = normalizeAudioExt(res.data.ext || 'mp3')
              ttsAttempts.push({
                baseUrl,
                ok: true,
                detail: `${requestMeta.path} -> HTTP ${res.statusCode}，provider=${res.data.provider || this.data.selectedTtsProviderLabel}，返回 ${ext.toUpperCase()} 音频`
              })
              this.setData({ ttsAttempts })
              this.updateStage('tts', 'success', `接口返回成功：${ext.toUpperCase()} 音频已生成`)
              return { ok: true, baseUrl, audioBase64: res.data.audioBase64, ext }
            }
          }

          ttsAttempts.push({
            baseUrl,
            ok: false,
            detail: `${requestMeta.path} -> HTTP ${res.statusCode}，未返回可播放音频`
          })
          this.setData({ ttsAttempts })
        } catch (error) {
          ttsAttempts.push({
            baseUrl,
            ok: false,
            detail: `${requestMeta.path} -> ${this.formatError(error)}`
          })
          this.setData({ ttsAttempts })
        }
      }
    }

    this.updateStage('tts', 'error', '所有候选地址的 /api/tts 都未返回可播放音频')
    return { ok: false }
  },

  playAudioFile(filePath) {
    return new Promise((resolve, reject) => {
      if (!globalVoice.claim('service-check-voice', globalVoice.PRIORITIES.SERVICE_CHECK)) {
        reject(new Error('当前已有更高优先级语音正在播放'))
        return
      }
      if (!innerAudio || !filePath) {
        globalVoice.release('service-check-voice')
        reject(new Error('未找到可播放音频'))
        return
      }

      const claimVersion = globalVoice.getClaimVersion()
      let settled = false
      const cleanup = () => {
        if (typeof innerAudio.offPlay === 'function') innerAudio.offPlay(onPlay)
        if (typeof innerAudio.offError === 'function') innerAudio.offError(onError)
        if (typeof innerAudio.offEnded === 'function') innerAudio.offEnded(onEnded)
        if (typeof innerAudio.offStop === 'function') innerAudio.offStop(onStop)
        if (typeof innerAudio.offCanplay === 'function') innerAudio.offCanplay(onCanplay)
      }
      const finish = (callback, value) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        if (typeof innerAudio.offPlay === 'function') innerAudio.offPlay(onPlay)
        callback(value)
      }
      const onPlay = () => {
        this.updateStage('play', 'running', '播放器已成功拉起，正在播报检测音频')
        this.setData({ lastPlayMessage: '播放中，等待音频播报完成' })
      }
      const onError = (error) => {
        const detail = this.formatError(error)
        this.updateStage('play', 'error', detail)
        this.setData({ lastPlayMessage: detail })
        finish(reject, error)
        cleanup()
        if (globalVoice.isCurrent('service-check-voice', claimVersion)) globalVoice.release('service-check-voice')
      }
      const onEnded = () => {
        this.updateStage('play', 'success', '检测音频已完整播报')
        this.setData({ lastPlayMessage: '播放成功，检测音频已完整播报' })
        cleanup()
        finish(resolve)
        if (globalVoice.isCurrent('service-check-voice', claimVersion)) globalVoice.release('service-check-voice')
      }
      const onStop = () => {
        cleanup()
        if (!settled) finish(reject, new Error('音频播放提前停止'))
        if (globalVoice.isCurrent('service-check-voice', claimVersion)) globalVoice.release('service-check-voice')
      }
      let playRequested = false
      const requestPlayback = () => {
        if (playRequested || settled) return
        playRequested = true
        innerAudio.play()
      }
      const onCanplay = () => requestPlayback()
      const timer = setTimeout(() => {
        const timeoutError = new Error('播放超时，可能是系统静音、音频解码或机型兼容问题')
        this.updateStage('play', 'error', timeoutError.message)
        this.setData({ lastPlayMessage: timeoutError.message })
        finish(reject, timeoutError)
        if (innerAudio) innerAudio.stop()
        cleanup()
        if (globalVoice.isCurrent('service-check-voice', claimVersion)) globalVoice.release('service-check-voice')
      }, 10000)

      this.updateStage('play', 'running', '正在调用播放器播放检测音频')
      innerAudio.autoplay = false
      innerAudio.startTime = 0
      innerAudio.obeyMuteSwitch = false
      if (typeof innerAudio.offPlay === 'function') innerAudio.offPlay(onPlay)
      if (typeof innerAudio.offError === 'function') innerAudio.offError(onError)
      if (typeof innerAudio.offEnded === 'function') innerAudio.offEnded(onEnded)
      if (typeof innerAudio.offStop === 'function') innerAudio.offStop(onStop)
      innerAudio.onPlay(onPlay)
      innerAudio.onError(onError)
      innerAudio.onEnded(onEnded)
      innerAudio.onStop(onStop)
      if (typeof innerAudio.offCanplay === 'function') innerAudio.offCanplay(onCanplay)
      if (typeof innerAudio.onCanplay === 'function') innerAudio.onCanplay(onCanplay)
      innerAudio.src = filePath
      const playbackToken = ++servicePlaybackToken
      if (typeof innerAudio.onCanplay !== 'function') {
        setTimeout(() => {
          if (playbackToken === servicePlaybackToken && globalVoice.isCurrent('service-check-voice', claimVersion)) requestPlayback()
        }, 120)
      }
    })
  },

  async replayAudio() {
    if (!currentAudioFile) {
      wx.showToast({ title: '暂无可重播音频', icon: 'none' })
      return
    }
    try {
      await this.playAudioFile(currentAudioFile)
    } catch (error) {}
  },

  clearAudioFile() {
    removeAudioFile(currentAudioFile)
    currentAudioFile = ''
    this.setData({
      lastAudioFile: '',
      lastAudioExt: ''
    })
  },

  refreshConflictLog() {
    const log = conflictLogUtil.getRecentConflicts(30)
    const stats = conflictLogUtil.getStats()
    this.setData({
      conflictLog: log,
      conflictStats: stats,
      conflictLogEmpty: log.length === 0
    })
  },

  clearConflictLog() {
    globalVoice.clearConflictLog()
    this.refreshConflictLog()
    wx.showToast({ title: '日志已清空', icon: 'success' })
  },

  formatError(error) {
    if (!error) return '未知错误'
    if (typeof error === 'string') return require('../../../utils/error-policy').userErrorMessage(error, '服务检查未完成，请稍后重试')
    const rawMessage = String(error.message || error.errMsg || '')
    if (rawMessage.includes('SILICONFLOW_API_KEY_not_configured')) return '智能问答服务暂不可用，请稍后重试'
    if (rawMessage.includes('edge_tts_empty_audio')) return '语音讲解暂未返回音频，请稍后重试'
    if (rawMessage.includes('upstream_timeout') || rawMessage.includes('ETIMEDOUT')) return '语音服务响应超时，请检查网络后重试'
    if (rawMessage.includes('tts_all_providers_failed')) return '语音讲解暂不可用，请稍后重试'
    if (rawMessage.includes('audio_download_failed')) return '语音已生成，但音频下载失败，请检查网络后重试'
    if (rawMessage.includes('cloud function') || rawMessage.includes('cloud_function')) return '智能服务连接失败，请稍后重试'
    return require('../../../utils/error-policy').userErrorMessage(error, '服务检查未完成，请稍后重试')
  }
}))
