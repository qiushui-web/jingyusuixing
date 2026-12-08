const { cloud: weChatCloud } = require('../../../utils/finclip-platform')
const { protect } = require('../../../utils/admin-access')
const { userErrorMessage } = require('../../../utils/error-policy')
function callKnowledge(data) {
  if (!weChatCloud || typeof weChatCloud.callFunction !== 'function') return Promise.reject(new Error('cloud_unavailable'))
  return weChatCloud.callFunction({ name: 'knowledge', data }).then((response) => (response && response.result) || {})
}

function callDiscover(data) {
  if (!weChatCloud || typeof weChatCloud.callFunction !== 'function') return Promise.reject(new Error('cloud_unavailable'))
  return weChatCloud.callFunction({ name: 'discover', data }).then((response) => (response && response.result) || {})
}

function emptyMethod(name, label) {
  return { name, label, loading: false, error: '', timing: 0, results: [] }
}

function classifyScore(score, maxScore) {
  if (!maxScore || maxScore <= 0) return 'miss'
  const ratio = Number(score || 0) / maxScore
  if (ratio >= 0.7) return 'best'
  if (ratio >= 0.35) return 'partial'
  return 'miss'
}

Page(protect({
  data: {
    query: '',
    running: false,
    hasResult: false,
    keyword: emptyMethod('keyword', '关键词检索'),
    vector: emptyMethod('vector', '向量检索'),
    hybrid: emptyMethod('hybrid', '综合检索与排序'),
    presetQuestions: [
      '灵山大佛有多高',
      '梵宫里面有什么',
      '景区游览路线推荐',
      '九龙灌浴表演时间',
      '灵山小镇拈花湾好玩吗'
    ]
  },

  onLoad() {},

  onQueryInput(event) {
    this.setData({ query: event.detail.value })
  },

  pickPreset(event) {
    const text = event.currentTarget.dataset.text || ''
    this.setData({ query: text })
  },

  async runComparison() {
    const query = String(this.data.query || '').trim()
    if (!query) {
      wx.showToast({ title: '请输入测试问题', icon: 'none' })
      return
    }
    if (this.data.running) return

    this.setData({
      running: true,
      hasResult: true,
      keyword: { ...emptyMethod('keyword', '关键词检索'), loading: true },
      vector: { ...emptyMethod('vector', '向量检索'), loading: true },
      hybrid: { ...emptyMethod('hybrid', '综合检索与排序'), loading: true }
    })

    const runOne = async (methodKey, callFn, actionName) => {
      const startedAt = Date.now()
      try {
        const result = await callFn({ action: actionName, query })
        if (result.error === 'embedding_unavailable') {
          this.setData({
            [`${methodKey}.loading`]: false,
            [`${methodKey}.timing`]: Number(result.timing) || (Date.now() - startedAt),
            [`${methodKey}.error`]: '向量服务暂不可用，仍可查看关键词与综合检索。'
          })
          return
        }
        if (result.error) throw new Error(result.message || result.error)
        const timing = Number(result.timing) || (Date.now() - startedAt)
        const results = Array.isArray(result.results) ? result.results : []
        const maxScore = results.length ? Math.max(...results.map((item) => Number(item.score || 0))) : 0
        const enriched = results.map((item) => ({
          ...item,
          scoreText: (Number(item.score || 0)).toFixed(4),
          tier: classifyScore(item.score, maxScore),
          reasonsText: Array.isArray(item.matchReasons) ? item.matchReasons.join('、') : ''
        }))
        this.setData({
          [`${methodKey}.loading`]: false,
          [`${methodKey}.timing`]: timing,
          [`${methodKey}.results`]: enriched,
          [`${methodKey}.error`]: ''
        })
      } catch (error) {
        this.setData({
          [`${methodKey}.loading`]: false,
          [`${methodKey}.timing`]: Date.now() - startedAt,
          [`${methodKey}.results`]: [],
          [`${methodKey}.error`]: userErrorMessage(error, '资料查询暂时失败，请稍后重试。')
        })
      }
    }

    await Promise.all([
      runOne('keyword', callDiscover, 'testKeywordSearch'),
      runOne('vector', callKnowledge, 'testVectorSearch'),
      runOne('hybrid', callKnowledge, 'testHybridSearch')
    ])

    this.setData({ running: false })
  }
}))
