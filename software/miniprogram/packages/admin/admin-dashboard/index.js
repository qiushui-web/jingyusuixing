const formatTime = (timestamp) => {
  if (!timestamp) return '-'
  const date = new Date(Number(timestamp))
  const pad = (value) => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

const { loadOperationsDashboard } = require('../../../utils/operations-cloud')
const { cloud } = require('../../../utils/finclip-platform')
const categoryLabel = { guide: '导览', service: '服务', study: '研学', chat: '问答', general: '综合' }

function getMaxValue(items, key) {
  return Math.max(1, ...items.map((item) => Number(item[key] || 0)))
}

Page({
  data: {
    isAdmin: true,
    loading: true,
    error: '',
    dataMode: 'live',
    dataModeLabel: '运营数据',
    dataModeNote: '正在获取近期运营记录…',
    generatedAtText: '',
    stats: {
      serviceCount: 0,
      serviceChangeRate: 0,
      satisfaction: 0,
      avgLatencyMs: 0,
      responseUnder5sRate: 0,
      activeUsers: 0,
      reviewCount: 0
    },
    dailyTrend: [],
    categoryChartItems: [],
    cloudDocumentCount: 0,
    periodDays: 7,
    periodOptions: [{ label: '近7天', days: 7 }, { label: '近30天', days: 30 }],
    periodIndex: 0,
    dataWarnings: [],
    experienceSampleCount: 0,
    showManagement: true
  },

  onLoad(options = {}) {
    if (Number(options.periodDays) === 30) this.setData({ periodDays: 30, periodIndex: 1 })
    this.loadDashboard()
  },

  onPullDownRefresh() {
    this.loadDashboard().finally(() => wx.stopPullDownRefresh())
  },

  async loadDashboard() {
    this.setData({ loading: true, error: '' })
    let result
    try {
      result = await loadOperationsDashboard(this.data.periodDays)
    } catch (error) {
      this.setData({
        loading: false,
        error: error.message,
        dataMode: 'unavailable',
        dataWarnings: [],
        experienceSampleCount: 0,
        dataModeLabel: '服务暂不可用',
        dataModeNote: '暂未获取到云端运营数据，请重新加载。',
        generatedAtText: ''
      })
      return
    }

    const dailyTrend = Array.isArray(result.dailyTrend) ? result.dailyTrend : []
    const categoryDistribution = Array.isArray(result.categoryDistribution) ? result.categoryDistribution : []
    const maxDailyCount = getMaxValue(dailyTrend, 'count')
    const maxCategoryCount = getMaxValue(categoryDistribution, 'count')

    this.setData({
      loading: false,
      error: '',
      dataMode: result.dataMode || 'live',
      dataModeLabel: result.dataModeLabel || '云端运营数据',
      dataModeNote: `统计近 ${this.data.periodDays} 天 · 更新于 ${formatTime(result.generatedAt)}`,
      dataWarnings: result.dataWarnings || [],
      experienceSampleCount: Number(result.experienceSampleCount) || 0,
      generatedAtText: formatTime(result.generatedAt),
      stats: {
        serviceCount: result.serviceCount || 0,
        serviceChangeRate: result.serviceChangeRate || 0,
        satisfaction: result.satisfaction || 0,
        avgLatencyMs: result.avgLatencyMs || 0,
        responseUnder5sRate: result.responseUnder5sRate || 0,
        activeUsers: result.activeUsers || 0,
        reviewCount: result.reviewAnalytics ? result.reviewAnalytics.sampleSize : (result.reviewCount || 0)
      },
      dailyTrend: dailyTrend.map((item) => ({ ...item, height: Math.max(6, Math.round(item.count / maxDailyCount * 100)) })),
      categoryChartItems: categoryDistribution
        .slice()
        .sort((left, right) => Number(right.count || 0) - Number(left.count || 0))
        .slice(0, 5)
        .map((item, index) => ({
          label: categoryLabel[item.name] || item.name,
          count: Number(item.count) || 0,
          width: Math.max(4, Math.round((Number(item.count) || 0) / maxCategoryCount * 100)),
          color: ['#1686d9', '#24a889', '#e6a33b', '#8b6bd6', '#df7181'][index]
        })),
      cloudDocumentCount: Number(result.cloudDocumentCount || (result.documents || []).length || 0)
    })
  },

  retry() {
    this.loadDashboard()
  },

  initializeDemoData() {
    wx.showModal({
      title: '初始化演示游客数据',
      content: '将写入 100 位合成游客及其 90 天的游览、咨询、评价和点位统计。数据会单独标记为演示样本。',
      success: async ({ confirm }) => {
        if (!confirm) return
        wx.showLoading({ title: '正在准备数据' })
        try {
          const response = await new Promise((resolve, reject) => cloud.callFunction({
            name: 'sim-seed', data: { action: 'seed_all' }, success: resolve, fail: reject
          }))
          if (!response.result || !response.result.success) throw new Error('SIM_SEED_FAILED')
          wx.showToast({ title: `已准备 ${response.result.written.users} 位游客`, icon: 'success' })
          await this.loadDashboard()
        } catch (_) {
          wx.showToast({ title: '演示数据准备失败，请检查服务连接', icon: 'none' })
        } finally {
          wx.hideLoading()
        }
      }
    })
  },

  removeDemoData() {
    wx.showModal({
      title: '清理演示游客数据',
      content: '只会移除当前标记的合成游客批次，不影响真实游客记录和已上传的资料。',
      success: async ({ confirm }) => {
        if (!confirm) return
        try {
          const response = await new Promise((resolve, reject) => cloud.callFunction({
            name: 'sim-seed', data: { action: 'reset' }, success: resolve, fail: reject
          }))
          if (!response.result || !response.result.success) throw new Error('SIM_RESET_FAILED')
          wx.showToast({ title: '演示数据已清理', icon: 'success' })
          await this.loadDashboard()
        } catch (_) {
          wx.showToast({ title: '演示数据清理失败，请检查服务连接', icon: 'none' })
        }
      }
    })
  },

  switchSection(event) {
    this.openInsights(event)
  },

  selectPeriod(event) {
    const periodDays = event.detail && event.detail.value !== undefined
      ? (Number(event.detail.value) === 1 ? 30 : 7)
      : (Number(event.currentTarget.dataset.days) === 30 ? 30 : 7)
    if (periodDays === this.data.periodDays) return
    this.setData({ periodDays, periodIndex: periodDays === 30 ? 1 : 0 })
    this.loadDashboard()
  },

  openInsights(event) {
    const section = event.currentTarget.dataset.section || 'service'
    const visualization = event.currentTarget.dataset.visualization || ''
    const query = `section=${encodeURIComponent(section)}&visualization=${encodeURIComponent(visualization)}&periodDays=${this.data.periodDays}`
    wx.navigateTo({ url: `/packages/admin/admin-insights/index?${query}` })
  },

  openPoiManager() {
    wx.navigateTo({ url: '/packages/admin/poi-manager/index' })
  },

  openServiceCheck() {
    wx.navigateTo({ url: '/packages/admin/service-check/index' })
  },

  openAvatarWorkbench() { wx.navigateTo({ url: '/packages/admin/avatar-workbench/index' }) },

  openKnowledgeSection() {
    wx.navigateTo({
      url: '/packages/admin/knowledge-documents/index',
      fail: () => wx.showToast({ title: '知识文档入口暂不可用，请稍后重试', icon: 'none' })
    })
  },
  openNoticeReview() {
    wx.navigateTo({ url: '/packages/admin/notice-review/index' })
  },

  openRetrievalCompare() {
    wx.navigateTo({
      url: '/packages/admin/retrieval-compare/index',
      fail: () => wx.showToast({ title: '检索对比入口暂不可用，请稍后重试', icon: 'none' })
    })
  },

  openModelCenter() {
    wx.navigateTo({
      url: '/packages/admin/model-center/index',
      fail: () => wx.showToast({ title: '模型中心暂不可用，请稍后重试', icon: 'none' })
    })
  },

})
