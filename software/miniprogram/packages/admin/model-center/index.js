const { cloud: weChatCloud } = require('../../../utils/finclip-platform')
const { protect } = require('../../../utils/admin-access')
const RETRIEVAL_FIELDS = [
  { key: 'chunkTargetChars', label: '目标切片长度', min: 300, max: 1500, step: 50, unit: '字' },
  { key: 'chunkOverlapChars', label: '相邻切片重叠', min: 0, max: 300, step: 10, unit: '字' },
  { key: 'keywordTopK', label: '关键词召回', min: 5, max: 100, step: 5, unit: '条' },
  { key: 'vectorTopK', label: '向量召回', min: 5, max: 100, step: 5, unit: '条' },
  { key: 'rerankTopN', label: '精排候选', min: 3, max: 60, step: 1, unit: '条' },
  { key: 'finalTopK', label: '最终上下文', min: 2, max: 10, step: 1, unit: '条' },
  { key: 'similarityThreshold', label: '相似度阈值', min: 0, max: 1, step: 0.01, unit: '' }
]

const AGENT_FIELDS = [
  { key: 'agentConcurrency', label: '并行处理数量', min: 1, max: 3, step: 1, unit: '路' },
  { key: 'requestTimeoutMs', label: '单次请求超时', min: 3000, max: 20000, step: 500, unit: 'ms' },
  { key: 'maxRetries', label: '失败重试', min: 0, max: 3, step: 1, unit: '次' },
  { key: 'cacheTtlSeconds', label: '检索缓存', min: 0, max: 3600, step: 60, unit: '秒' }
]

const GENERATION_FIELDS = [
  { key: 'temperature', label: '回答灵活度', min: 0, max: 1, step: 0.05, unit: '' },
  { key: 'maxTokens', label: '回答长度上限', min: 256, max: 1600, step: 64, unit: 'Token' }
]

const MODEL_FIELDS = [
  { key: 'chatModel', label: '对话模型' },
  { key: 'summaryModel', label: '切片摘要模型' },
  { key: 'rewriteModel', label: '问题改写模型' },
  { key: 'embeddingModel', label: '语义检索模型' },
  { key: 'rerankModel', label: '相关度排序模型' },
  { key: 'verifyModel', label: '答案核验模型' }
]

function callCloud(name, data) {
  if (!weChatCloud || typeof weChatCloud.callFunction !== 'function') return Promise.reject(new Error('cloud_unavailable'))
  return weChatCloud.callFunction({ name, data }).then((response) => (response && response.result) || {})
}

function formatTime(timestamp) {
  const date = new Date(Number(timestamp || 0))
  if (Number.isNaN(date.getTime())) return '-'
  const pad = (value) => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

function paramRows(fields, config) {
  return fields.map((field) => ({ ...field, value: config[field.key] }))
}

function modelRows(config) {
  return MODEL_FIELDS.map((field) => ({ ...field, value: config[field.key] || '' }))
}

function errorMessage(result, fallback) {
  const code = String(result && (result.code || result.error || result.message) || '').toUpperCase()
  if (/ADMIN_REQUIRED|FORBIDDEN|UNAUTHORIZED/.test(code)) return '当前账号没有智能服务配置权限，请使用景区管理员账号进入。'
  if (code === 'MODEL_NOT_CONFIGURED') return '智能服务尚未配置，请联系维护人员完成连接。'
  if (code === 'MODEL_HEALTH_CHECK_FAILED') return '模型连通性未全部通过，配置未发布'
  return require('../../../utils/error-policy').userErrorMessage(result, fallback)
}

Page(protect({
  data: {
    loading: true,
    saving: false,
    probing: false,
    testing: false,
    accessDenied: false,
    error: '',
    configured: false,
    showAdvanced: false,
    config: {},
    presetOptions: [
      { id: 'fast', label: '极速', desc: '更少候选与更短回答' },
      { id: 'balanced', label: '均衡', desc: '演示与日常使用推荐' },
      { id: 'accurate', label: '精准', desc: '更多召回与答案核验' }
    ],
    presets: {},
    retrievalRows: [],
    agentRows: [],
    generationRows: [],
    modelRows: [],
    versions: [],
    jobs: [],
    healthChecks: [],
    testQuestion: '梵宫参观后，下雨天怎样安排后续路线？',
    testResult: null
  },

  onLoad() {
    this.loadConfig()
  },

  onPullDownRefresh() {
    this.loadConfig().finally(() => wx.stopPullDownRefresh())
  },

  async loadConfig() {
    this.setData({ loading: true, error: '', accessDenied: false })
    try {
      const result = await callCloud('knowledge', { action: 'adminGetConfig' })
      if (result.error) throw result
      const config = result.config || {}
      this.setData({
        loading: false,
        configured: Boolean(result.configured),
        config,
        presets: result.presets || {},
        versions: (result.versions || []).map((item) => ({ ...item, timeText: formatTime(item.publishedAt || item.createdAt), statusText: item.status === 'published' ? '当前使用' : '历史版本' })),
        jobs: (result.jobs || []).slice(0, 6).map((item) => ({ ...item, timeText: formatTime(item.updatedAt), progress: item.totalChunks ? Math.round(Number(item.processedChunks || 0) / Number(item.totalChunks) * 100) : 0 }))
      })
      this.refreshRows(config)
    } catch (error) {
      const denied = String(error.code || error.error || '') === 'ADMIN_REQUIRED'
      this.setData({ loading: false, accessDenied: denied, error: errorMessage(error, '模型配置加载失败') })
    }
  },

  refreshRows(config = this.data.config) {
    this.setData({
      retrievalRows: paramRows(RETRIEVAL_FIELDS, config),
      agentRows: paramRows(AGENT_FIELDS, config),
      generationRows: paramRows(GENERATION_FIELDS, config),
      modelRows: modelRows(config)
    })
  },

  toggleAdvanced() {
    this.setData({ showAdvanced: !this.data.showAdvanced })
  },

  selectPreset(event) {
    const preset = event.currentTarget.dataset.preset
    const config = { ...(this.data.presets[preset] || {}), ...this.data.config, preset }
    Object.keys(this.data.presets[preset] || {}).forEach((key) => { config[key] = this.data.presets[preset][key] })
    this.setData({ config })
    this.refreshRows(config)
  },

  changeParam(event) {
    const key = event.currentTarget.dataset.key
    const value = Number(event.detail.value)
    const config = { ...this.data.config, [key]: value }
    this.setData({ config })
    this.refreshRows(config)
  },

  changeToggle(event) {
    const key = event.currentTarget.dataset.key
    this.setData({ [`config.${key}`]: Boolean(event.detail.value) })
  },

  changeModel(event) {
    const key = event.currentTarget.dataset.key
    const config = { ...this.data.config, [key]: String(event.detail.value || '').trim() }
    this.setData({ config })
    this.refreshRows(config)
  },

  onTestQuestionInput(event) {
    this.setData({ testQuestion: String(event.detail.value || '') })
  },

  async probeModels(showToast = true) {
    if (this.data.probing) return null
    this.setData({ probing: true, healthChecks: [] })
    try {
      const result = await callCloud('knowledge', { action: 'adminProbeModels', config: this.data.config })
      if (result.error) throw result
      const labels = { chat: '对话生成', embedding: '向量编码', rerank: '候选精排' }
      const healthChecks = (result.checks || []).map((item) => ({ ...item, label: labels[item.type] || item.type, statusText: item.ok ? '正常' : '未通过' }))
      this.setData({ healthChecks })
      if (showToast) wx.showToast({ title: result.success ? '模型链路正常' : '部分模型未通过', icon: result.success ? 'success' : 'none' })
      return result
    } catch (error) {
      wx.showToast({ title: errorMessage(error, '模型检测失败'), icon: 'none' })
      return null
    } finally {
      this.setData({ probing: false })
    }
  },

  publishConfig() {
    if (this.data.saving) return
    wx.showModal({
      title: '发布模型配置',
      content: '发布前将检测对话、向量编码和精排模型，检测通过后新配置立即生效。',
      success: async (modal) => {
        if (!modal.confirm) return
        this.setData({ saving: true })
        try {
          const result = await callCloud('knowledge', { action: 'adminPublishConfig', config: this.data.config })
          if (result.error) throw result
          wx.showToast({ title: '配置已发布', icon: 'success' })
          await this.loadConfig()
        } catch (error) {
          wx.showToast({ title: errorMessage(error, '配置发布失败'), icon: 'none' })
        } finally {
          this.setData({ saving: false })
        }
      }
    })
  },

  rollbackConfig(event) {
    const versionId = event.currentTarget.dataset.id
    if (!versionId) return
    wx.showModal({
      title: '恢复历史配置',
      content: '恢复前同样会完成模型连通性检测。',
      success: async (modal) => {
        if (!modal.confirm) return
        this.setData({ saving: true })
        try {
          const result = await callCloud('knowledge', { action: 'adminRollbackConfig', versionId })
          if (result.error) throw result
          wx.showToast({ title: '历史配置已恢复', icon: 'success' })
          await this.loadConfig()
        } catch (error) {
          wx.showToast({ title: errorMessage(error, '配置恢复失败'), icon: 'none' })
        } finally {
          this.setData({ saving: false })
        }
      }
    })
  },

  async runTestQuestion() {
    const question = String(this.data.testQuestion || '').trim()
    if (!question || this.data.testing) return
    this.setData({ testing: true, testResult: null })
    try {
      const result = await callCloud('proxy', { action: 'chat', payload: { message: question, context: { villageId: 'wuxi-lingshan-scenic-area', villageName: '无锡灵山圣境', traceId: `admin-test-${Date.now()}` } } })
      if (result.error) throw result
      const timing = result.timing || {}
      const stages = [
        { label: '知识检索与协同', value: Number(timing.orchestrationMs || timing.retrievalMs || 0) },
        { label: '回答生成', value: Number(timing.llmMs || 0) },
        { label: '答案核验', value: Number(timing.verifierMs || 0) },
        { label: '总耗时', value: Number(timing.totalMs || 0) }
      ]
      const max = Math.max(1, ...stages.map((item) => item.value))
      this.setData({ testResult: { reply: result.reply || '', sourceCount: (result.sources || []).length, stages: stages.map((item) => ({ ...item, width: Math.max(4, Math.round(item.value / max * 100)) })) } })
    } catch (error) {
      wx.showToast({ title: errorMessage(error, '测试问题执行失败'), icon: 'none' })
    } finally {
      this.setData({ testing: false })
    }
  }
}))
