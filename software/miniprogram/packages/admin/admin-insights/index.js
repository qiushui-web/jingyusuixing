const { cloud: weChatCloud } = require('../../../utils/finclip-platform')
const { protect } = require('../../../utils/admin-access')
const { loadOperationsDashboard } = require('../../../utils/operations-cloud')
const sectionMeta = {
  service: {
    title: '游客服务分析', subtitle: '查看游客使用趋势和服务需求分布',
    visualizations: [
      ['serviceTrend', '服务趋势'], ['visitorTrend', '游客趋势'],
      ['serviceCategories', '咨询场景'], ['serviceEntries', '服务入口'], ['hotQuestions', '热门需求']
    ]
  },
  collection: {
    title: '内容与采集', subtitle: '查看采集任务、来源状态和知识资料进度',
    visualizations: [
      ['collectionTrend', '采集任务'], ['collectionSources', '数据来源'], ['knowledgeStatus', '知识状态']
    ]
  },
  quality: {
    title: '服务质量分析', subtitle: '查看响应表现和资料支撑情况',
    visualizations: [
      ['responseLatency', '响应分布'], ['responseTarget', '5秒响应率'], ['knowledgeCoverage', '知识依据']
    ]
  },
  feedback: {
    title: '游客反馈分析', subtitle: '只展示评价和反馈的聚合统计',
    visualizations: [
      ['ratingDistribution', '评分分布'], ['ratingTrend', '评分趋势'],
      ['feedbackTopics', '反馈主题'], ['feedbackStatus', '处理概况']
    ]
  }
}

const displayName = {
  guide: '导览', service: '便民服务', study: '研学', chat: '问答', general: '综合',
  positive: '正面', neutral: '中性', negative: '负面',
  success: '成功', failed: '失败', pending: '待执行'
}

const visualizationLayouts = {
  service: { serviceTrend: 'main', visitorTrend: 'half', serviceCategories: 'half', serviceEntries: 'half', hotQuestions: 'wide' },
  collection: { collectionTrend: 'half', collectionSources: 'half', knowledgeStatus: 'wide' },
  quality: { responseLatency: 'half', responseTarget: 'half', knowledgeCoverage: 'wide' },
  feedback: { ratingDistribution: 'half', ratingTrend: 'wide', feedbackTopics: 'half', feedbackStatus: 'half' }
}

const chartColors = ['#1686d9', '#20a68a', '#f0a33a', '#8b6bd6', '#e66b73', '#28a9bd', '#7796ab', '#c2783b']

function callCloud(name, data) {
  return new Promise((resolve, reject) => weChatCloud.callFunction({
    name, data, config: { timeout: 20000 },
    success: response => resolve(response && response.result || {}),
    fail: reject
  }))
}

function normalizeItems(items = []) {
  return (Array.isArray(items) ? items : []).map(item => ({
    name: displayName[item.name || item.label] || item.name || item.label || '',
    count: Number(item.count) || 0,
    average: Number(item.average) || 0,
    visitorCount: Number(item.visitorCount) || 0
  }))
}

function summarizeKnowledgeStatus(documents, chunkStatsAvailable) {
  const labels = ['可检索', '待索引', '待审核', '索引待确认']
  const counts = new Map(labels.map(label => [label, 0]))
  documents.forEach(document => {
    let status = '待索引'
    if (document.verificationStatus === 'pending') status = '待审核'
    else if (['indexed', 'published', 'ready'].includes(document.status) && !chunkStatsAvailable) status = '索引待确认'
    else if (['indexed', 'published', 'ready'].includes(document.status) && document.activeVersion) status = '可检索'
    counts.set(status, counts.get(status) + 1)
  })
  return [...counts].map(([name, count]) => ({ name, count }))
}

Page(protect({
  data: {
    section: 'service',
    meta: sectionMeta.service,
    dataMode: 'live',
    dataSourceLabel: '真实运营数据',
    periodDays: 7,
    periodOptions: [{ label: '近7天', days: 7 }, { label: '近30天', days: 30 }],
    periodIndex: 0,
    visualizationIndex: 0,
    dataWarnings: [],
    experienceSampleCount: 0,
    sectionCharts: [],
    sectionHasData: false,
    loading: true,
    error: '',
    visualizationOptions: sectionMeta.service.visualizations.map(([key, label]) => ({ key, label })),
    activeVisualization: '',
    chartTitle: '',
    chartNote: '',
    chartType: 'bars',
    chartItems: [],
    chartSampleCount: 0,
    emptyChart: false,
    aiLoading: false,
    aiError: '',
    aiAnalysis: null,
    aiGeneratedAt: ''
  },

  async onLoad(options = {}) {
    const section = sectionMeta[options.section] ? options.section : 'service'
    const periodDays = Number(options.periodDays) === 30 ? 30 : 7
    this.setData({
      section,
      meta: sectionMeta[section],
      dataMode: 'live',
      dataSourceLabel: '云端运营数据',
      periodDays,
      periodIndex: periodDays === 30 ? 1 : 0,
      visualizationOptions: sectionMeta[section].visualizations.map(([key, label]) => ({ key, label }))
    })
    await this.loadAnalytics()
    const firstVisualization = options.visualization || sectionMeta[section].visualizations[0][0]
    this.selectVisualization({ currentTarget: { dataset: { visualization: firstVisualization } } })
  },

  async loadAnalytics() {
    this.setData({ loading: true, error: '', activeVisualization: '', chartItems: [], aiAnalysis: null, aiError: '' })
    try {
      const dashboardPromise = loadOperationsDashboard(this.data.periodDays)
      const collectorPromise = this.data.section === 'collection'
        ? callCloud('collector', { action: 'status' }).catch(() => null)
        : Promise.resolve(null)
      const [dashboard, collector] = await Promise.all([dashboardPromise, collectorPromise])
      this.analyticsData = this.sanitizeDashboardData(dashboard)
      this.collectorData = collector && !collector.error ? collector : null
      const sectionCharts = this.buildSectionCharts()
      this.setData({
        dataWarnings: dashboard.dataWarnings || [],
        experienceSampleCount: Number(dashboard.experienceSampleCount) || 0,
        sectionCharts,
        sectionHasData: sectionCharts.some(chart => !chart.empty)
      })
      this.setData({ loading: false, error: '' })
    } catch (error) {
      this.analyticsData = null
      this.collectorData = null
      this.setData({ loading: false, error: error.message, sectionCharts: [], sectionHasData: false })
    }
  },

  retry() {
    const visualization = this.data.activeVisualization || sectionMeta[this.data.section].visualizations[0][0]
    this.loadAnalytics().then(() => this.selectVisualization({ currentTarget: { dataset: { visualization } } }))
  },

  buildSectionCharts() {
    const layouts = visualizationLayouts[this.data.section] || {}
    return this.data.visualizationOptions.map((option) => {
      const spec = this.getVisualization(option.key) || {}
      const items = spec.items || []
      const maximum = spec.type === 'percent'
        ? 100
        : spec.value === 'average'
          ? 5
          : Math.max(1, ...items.map(item => Number(item.count) || 0))
      const chartItems = items.map((item, index) => {
        const value = Number(item[spec.value || 'count']) || 0
        return {
          name: item.name,
          count: Number(item.count) || 0,
          valueText: spec.value === 'average' ? value.toFixed(1) : String(value),
          detailText: spec.value === 'average' ? `${Number(item.count) || 0} 份` : '',
          color: chartColors[index % chartColors.length],
          width: Math.max(value > 0 ? 5 : 0, Math.round(value / maximum * 100)),
          height: Math.max(value > 0 ? 5 : 0, Math.round(value / maximum * 100))
        }
      })
      return {
        key: option.key,
        title: spec.title || option.label,
        type: spec.type || 'ranking',
        typeLabel: ({ trend: '趋势', columns: '对比', segments: '构成', percent: '达成', ranking: '排行' })[spec.type || 'ranking'],
        layout: layouts[option.key] || 'wide',
        sample: spec.sample === undefined || spec.sample === null
          ? chartItems.reduce((sum, item) => sum + item.count, 0)
          : Number(spec.sample) || 0,
        empty: spec.type === 'percent' ? !spec.sample : !chartItems.some(item => item.count > 0),
        items: chartItems
      }
    })
  },

  sanitizeDashboardData(result) {
    const documents = Array.isArray(result.documents) ? result.documents : []
    return {
      periodDays: Number(result.periodDays) || this.data.periodDays,
      generatedAt: Number(result.generatedAt) || Date.now(),
      serviceCount: Number(result.serviceCount) || 0,
      experienceSampleCount: Number(result.experienceSampleCount) || 0,
      activeUsers: Number(result.activeUsers) || 0,
      avgLatencyMs: Number(result.avgLatencyMs) || 0,
      responseUnder5sRate: Number(result.responseUnder5sRate) || 0,
      satisfaction: Number(result.satisfaction) || 0,
      metrics: result.metrics || {},
      meta: result.meta || {},
      sentiment: result.sentiment || {},
      dailyTrend: normalizeItems(result.dailyTrend),
      categoryDistribution: normalizeItems(result.categoryDistribution),
      entryDistribution: normalizeItems(result.entryDistribution),
      hotQuestions: normalizeItems(result.hotQuestions),
      latencyDistribution: normalizeItems(result.latencyDistribution),
      knowledgeCoverageDistribution: normalizeItems(result.knowledgeCoverageDistribution),
      reviewAnalytics: result.reviewAnalytics || {},
      documents,
      knowledgeStatusDistribution: Array.isArray(result.knowledgeStatusDistribution)
        ? normalizeItems(result.knowledgeStatusDistribution)
        : summarizeKnowledgeStatus(documents, result.knowledgeChunkStatsAvailable !== false),
      collectionDailyTrend: normalizeItems(result.collectionDailyTrend),
      collectionSourceDistribution: normalizeItems(result.collectionSourceDistribution),
      feedbackTopicDistribution: normalizeItems(result.feedbackTopicDistribution),
      feedbackStatusDistribution: normalizeItems(result.feedbackStatusDistribution),
      collectionSuccessRate: Number(result.collectionSuccessRate) || 0,
      collectionTaskCount: Number(result.collectionTaskCount) || 0,
      staleContentCount: Number(result.staleContentCount) || 0
    }
  },

  getVisualization(visualization) {
    const data = this.analyticsData || {}
    const metrics = data
    const review = data.reviewAnalytics || {}
    const collector = this.collectorData || {}
    const jobs = Array.isArray(collector.jobs) ? collector.jobs : []
    const sources = Array.isArray(collector.sources) ? collector.sources : []
    const documents = Array.isArray(data.documents) ? data.documents : []
    const specs = {
      serviceTrend: { title: '每日服务量', type: 'trend', items: data.dailyTrend, sample: metrics.serviceCount },
      visitorTrend: { title: '每日活跃游客', type: 'trend', items: (data.dailyTrend || []).map(item => ({ ...item, count: item.visitorCount })), sample: metrics.activeUsers },
      serviceCategories: { title: '咨询场景排行', type: 'ranking', items: data.categoryDistribution, sample: metrics.serviceCount },
      serviceEntries: { title: '服务入口构成', type: 'segments', items: data.entryDistribution, sample: metrics.serviceCount },
      hotQuestions: { title: '游客高频需求', type: 'ranking', items: data.hotQuestions, sample: metrics.serviceCount },
      collectionTrend: {
        title: '近期采集任务结果', type: 'columns',
        items: ['已完成', '失败', '进行中'].map((status) => ({
          name: status,
          count: jobs.filter(job => status === '已完成' ? job.status === 'completed'
            : status === '失败' ? job.status === 'failed' : job.status === 'running').length
        })),
        sample: jobs.length
      },
      collectionSources: {
        title: '数据来源采集量', type: 'ranking',
        items: normalizeItems(sources.map(source => ({
          name: source.name,
          count: Number(source.lastCounters && source.lastCounters.fetched) || (source.lastStatus === 'completed' ? 1 : 0)
        }))),
        sample: sources.length
      },
      knowledgeStatus: {
        title: '知识资料状态构成', type: 'segments',
        items: data.knowledgeStatusDistribution,
        sample: documents.length
      },
      responseLatency: { title: '响应耗时区间', type: 'columns', items: data.latencyDistribution },
      responseTarget: { title: '5秒内响应比例', type: 'percent', items: [{ name: '5秒内响应', count: metrics.responseUnder5sRate }], sample: (data.latencyDistribution || []).reduce((sum, item) => sum + item.count, 0) },
      knowledgeCoverage: { title: '回答知识依据构成', type: 'segments', items: data.knowledgeCoverageDistribution },
      ratingDistribution: {
        title: '游客评分分布', type: 'columns', items: normalizeItems(review.ratingDistribution),
        sample: Number(review.sampleSize) || 0
      },
      ratingTrend: {
        title: '每日评分变化', type: 'trend', items: normalizeItems(review.dailyTrend),
        value: 'average', sample: Number(review.sampleSize) || 0
      },
      feedbackTopics: {
        title: '反馈主题排行', type: 'ranking', items: normalizeItems(review.topicDistribution),
        sample: Number(review.topicSampleSize) || 0
      },
      feedbackStatus: {
        title: '评价处理状态构成', type: 'segments', items: normalizeItems(review.statusDistribution),
        sample: Number(review.sampleSize) || 0
      }
    }
    return specs[visualization] || null
  },

  selectVisualization(event) {
    const selectedIndex = event.detail && event.detail.value !== undefined ? Number(event.detail.value) : -1
    const visualization = selectedIndex >= 0
      ? (this.data.visualizationOptions[selectedIndex] || {}).key
      : String(event.currentTarget.dataset.visualization || '')
    if (this.data.loading || !this.analyticsData || !this.data.visualizationOptions.some(item => item.key === visualization)) return
    const spec = this.getVisualization(visualization)
    if (!spec) return
    const items = spec.items || []
    const maximum = spec.type === 'percent' ? 100 : spec.value === 'average' ? 5 : Math.max(1, ...items.map(item => Number(item.count) || 0))
    const colors = ['#1686d9', '#20a68a', '#f0a33a', '#8b6bd6', '#e66b73', '#28a9bd', '#7796ab', '#c2783b']
    const chartItems = items.map((item, index) => {
      const value = Number(item[spec.value || 'count']) || 0
      return {
        name: item.name,
        count: Number(item.count) || 0,
        valueText: spec.value === 'average' ? value.toFixed(1) : String(value),
        detailText: spec.value === 'average' ? `${Number(item.count) || 0} 份` : '',
        color: colors[index % colors.length],
        width: Math.max(value > 0 ? 5 : 0, Math.round(value / maximum * 100)),
        height: Math.max(value > 0 ? 5 : 0, Math.round(value / maximum * 100))
      }
    })
    this.setData({
      activeVisualization: visualization,
      visualizationIndex: this.data.visualizationOptions.findIndex(item => item.key === visualization),
      chartTitle: spec.title,
      chartNote: `统计周期近 ${this.data.periodDays} 天。`,
      chartType: spec.type || 'bars',
      chartItems,
      chartSampleCount: spec.sample === undefined || spec.sample === null
        ? chartItems.reduce((sum, item) => sum + item.count, 0)
        : spec.sample,
      emptyChart: spec.type === 'percent' ? !spec.sample : !chartItems.some(item => item.count > 0),
      aiAnalysis: null,
      aiError: ''
    })
  },

  async selectPeriod(event) {
    const periodDays = event.detail && event.detail.value !== undefined
      ? (Number(event.detail.value) === 1 ? 30 : 7)
      : (Number(event.currentTarget.dataset.days) === 30 ? 30 : 7)
    if (this.data.loading || periodDays === this.data.periodDays) return
    const visualization = this.data.activeVisualization
    this.setData({ periodDays, periodIndex: periodDays === 30 ? 1 : 0 })
    await this.loadAnalytics()
    if (visualization) this.selectVisualization({ currentTarget: { dataset: { visualization } } })
  },

  buildAnalysisPayload() {
    const data = this.analyticsData || {}
    const metrics = data.metrics || {}
    const review = data.reviewAnalytics || {}
    const collector = this.collectorData || {}
    const jobs = Array.isArray(collector.jobs) ? collector.jobs : []
    const sources = Array.isArray(collector.sources) ? collector.sources : []
    const collectionStatus = [
      { name: 'success', count: jobs.filter(job => job.status === 'completed').length },
      { name: 'failed', count: jobs.filter(job => job.status === 'failed').length },
      { name: 'pending', count: jobs.filter(job => job.status === 'running').length }
    ]
    const sourceLabels = { scenic: '景点资料', food: '周边餐饮', hotel: '周边住宿', service: '地图点位' }
    const collectionSources = Object.entries(sources.reduce((counts, source) => {
      const label = sourceLabels[source.category]
      if (label) counts[label] = (counts[label] || 0) + 1
      return counts
    }, {})).map(([name, count]) => ({ name, count }))
    return {
      section: this.data.section,
      dataMode: data.experienceSampleCount > 0 ? 'demo' : this.data.dataMode,
      periodDays: this.data.periodDays,
      metrics: {
        serviceCount: data.serviceCount || metrics.serviceCount,
        activeUsers: data.activeUsers || metrics.activeUsers,
        avgLatencyMs: data.avgLatencyMs || metrics.avgLatencyMs,
        responseUnder5sRate: data.responseUnder5sRate || metrics.responseUnder5sRate,
        ratingAverage: review.averageRating,
        ratingSampleCount: review.sampleSize,
        reviewSampleCount: review.sampleSize,
        collectionTaskCount: jobs.length || data.collectionTaskCount,
        collectionSuccessRate: jobs.length
          ? Math.round(jobs.filter(job => job.status === 'completed').length / jobs.length * 1000) / 10
          : data.collectionSuccessRate,
        staleContentCount: Number(collector.staleCount) || data.staleContentCount
      },
      distributions: {
        dailyTrend: data.dailyTrend,
        visitorTrend: data.dailyTrend && data.dailyTrend.map(item => ({ name: item.name, count: item.visitorCount })),
        serviceCategories: data.categoryDistribution,
        serviceEntries: data.entryDistribution,
        hotQuestions: data.hotQuestions,
        ratingDistribution: review.ratingDistribution,
        ratingTrend: review.dailyTrend,
        feedbackTopics: review.topicDistribution,
        feedbackStatus: review.statusDistribution,
        responseLatency: data.latencyDistribution,
        knowledgeCoverage: data.knowledgeCoverageDistribution,
        collectionTrend: collectionStatus,
        collectionSources,
        knowledgeStatus: data.knowledgeStatusDistribution
      }
    }
  },

  async generateAiAnalysis() {
    if (this.data.aiLoading || !this.data.sectionHasData) return
    this.setData({ aiLoading: true, aiError: '', aiAnalysis: null })
    try {
      const result = await callCloud('proxy', { action: 'operationsAnalysis', payload: this.buildAnalysisPayload() })
      if (result.error) {
        const failure = new Error(result.message || result.error)
        failure.code = result.error
        throw failure
      }
      this.setData({ aiAnalysis: result.analysis, aiGeneratedAt: new Date(result.generatedAt || Date.now()).toLocaleString() })
    } catch (error) {
      const message = String(error && error.message || '')
      const diagnostic = `${message} ${String(error && error.errMsg || '')}`.toLowerCase()
      const errorMessages = {
        admin_required: '此功能仅对已配置的景区管理员开放。',
        model_not_configured: '分析服务暂未完成配置，请联系管理员。',
        model_rate_limited: '分析服务当前繁忙或可用额度不足，请稍后重试。',
        model_timeout: '分析服务响应超时，请稍后重新生成。',
        model_auth_failed: '分析服务配置异常，请联系管理员检查服务配置。',
        model_request_rejected: '分析服务暂时无法处理这次请求，请稍后重试。',
        model_unavailable: '分析服务暂时不可用，请稍后重试。',
        analysis_invalid_response: '分析结果格式异常，请重新生成。'
      }
      const userMessage = errorMessages[error && error.code] || (/quota|余额|额度|insufficient.*balance/.test(diagnostic)
        ? errorMessages.model_rate_limited
        : /timeout|timed out|超时/.test(diagnostic)
          ? errorMessages.model_timeout
          : message.includes('admin_required')
        ? errorMessages.admin_required
        : message.includes('model_not_configured')
          ? errorMessages.model_not_configured
          : '云端分析服务暂时无法连接，请稍后重试。')
      this.setData({ aiError: userMessage })
    } finally { this.setData({ aiLoading: false }) }
  },

  async switchSection(event) {
    const section = event.currentTarget.dataset.section
    if (!sectionMeta[section] || section === this.data.section) return
    const query = `section=${section}&periodDays=${this.data.periodDays}`
    wx.redirectTo({ url: `/packages/admin/admin-insights/index?${query}` })
  }
}))
