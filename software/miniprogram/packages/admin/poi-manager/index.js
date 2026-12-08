const { cloud: weChatCloud, supportsNativeMap } = require('../../../utils/finclip-platform')
const { protect } = require('../../../utils/admin-access')
const store = require('../../../utils/runtime-store')
const { getDefaultVillage, getVillageById, getVillageGeoZone } = require('../../../utils/village-registry')
const { buildInitialCollectorData } = require('../../../utils/operations-initial-data')

const presets = [
  { id: 'scenic', label: '景点', keyword: '景点|博物馆|古建筑', kind: '景点' },
  { id: 'food', label: '美食', keyword: '餐饮|小吃|饭店', kind: '美食' },
  { id: 'hotel', label: '住宿', keyword: '酒店|宾馆|民宿', kind: '酒店' },
  { id: 'service', label: '服务', keyword: '停车场|公共厕所|游客中心', kind: '服务' }
]
const initialCollector = buildInitialCollectorData()

function buildMarkers(items) {
  return (items || []).filter((item) => item.latitude && item.longitude).map((item, index) => ({
    id: item.markerId || index + 1,
    latitude: item.latitude,
    longitude: item.longitude,
    callout: { content: item.name, display: 'BYCLICK', padding: 6, borderRadius: 6 }
  }))
}

Page(protect({
  data: {
    nativeMap: supportsNativeMap(),
    center: { latitude: 31.4172, longitude: 120.0925 },
    mapScale: 14,
    presets,
    activePreset: 'scenic',
    keyword: presets[0].keyword,
    radius: 3000,
    items: initialCollector.items,
    markers: buildMarkers(initialCollector.items),
    selected: {},
    selectedCount: 0,
    loading: false,
    importing: false,
    collectorLoading: false,
    collectorReady: false,
    collectorCanManage: false,
    collectorSources: initialCollector.sources,
    collectorJobs: initialCollector.jobs,
    collectorErrors: initialCollector.errors,
    collectorStats: initialCollector.stats,
    villageId: '',
    villageName: '',
    statusText: '选择类别后查看当前景区周边地点'
  },
  onLoad() {
    const state = store.getState()
    const village = getVillageById(state.selectedVillageId) || getDefaultVillage()
    const zone = village ? getVillageGeoZone(village.id) : null
    this.setData({ villageId: village ? village.id : '', villageName: village ? village.name : '当前景区', center: zone && zone.center ? zone.center : this.data.center })
    this.checkHealth()
    this.loadCollectorStatus()
  },
  onUnload() {
    this.searchSequence = (this.searchSequence || 0) + 1
  },
  callCollector(data) {
    return new Promise((resolve, reject) => weChatCloud.callFunction({
      name: 'collector', data,
      success: (result) => resolve((result && result.result) || {}),
      fail: reject
    }))
  },
  async loadCollectorStatus() {
    let health = null
    try {
      health = await this.callCollector({ action: 'health' })
      if (!health.canManage) {
        this.setData({ collectorReady: Boolean(health.amapConfigured), collectorCanManage: false, statusText: '地点信息已整理，管理员可执行更新维护' })
        return
      }
      const status = await this.callCollector({ action: 'status' })
      this.setData({
        collectorReady: Boolean(health.amapConfigured),
        collectorCanManage: true,
        collectorSources: status.sources && status.sources.length ? status.sources : initialCollector.sources,
        collectorJobs: status.jobs && status.jobs.length ? status.jobs : initialCollector.jobs,
        collectorErrors: status.errors || [],
        collectorStats: status.activeCount || status.staleCount ? { activeCount: status.activeCount || 0, staleCount: status.staleCount || 0 } : initialCollector.stats
      })
    } catch (error) {
      this.setData({ collectorReady: Boolean(health && health.amapConfigured), collectorCanManage: Boolean(health && health.canManage), statusText: '地点信息已整理，连接更新服务后可继续维护' })
    }
  },
  async bootstrapCollector() {
    if (!this.data.collectorCanManage || this.data.collectorLoading) return
    this.setData({ collectorLoading: true })
    try {
      const result = await this.callCollector({ action: 'bootstrap' })
      if (result.error) throw new Error(result.error)
      wx.showToast({ title: '采集规则已准备', icon: 'success' })
      await this.loadCollectorStatus()
    } catch (error) {
      wx.showToast({ title: error.message === 'admin_required' ? '当前账号没有管理权限' : '地点更新准备失败', icon: 'none' })
    } finally { this.setData({ collectorLoading: false }) }
  },
  async runCollector() {
    if (!this.data.collectorCanManage || this.data.collectorLoading) return
    this.setData({ collectorLoading: true, statusText: '正在同步周边地点，完成后会自动更新发现页…' })
    try {
      const result = await this.callCollector({ action: 'run', villageId: this.data.villageId, maxSources: 4, maxPages: 2, maxItems: 80, imageLimit: 6 })
      if (result.error) throw new Error(result.error)
      const created = (result.results || []).reduce((sum, item) => sum + Number(item.created || 0), 0)
      const updated = (result.results || []).reduce((sum, item) => sum + Number(item.updated || 0), 0)
      wx.showToast({ title: `同步完成 新增${created} 更新${updated}`, icon: 'success', duration: 2500 })
      this.setData({ statusText: `最近同步完成 · 新增 ${created} · 更新 ${updated}` })
      const state = store.getState()
      store.saveState({ ...state, discoverRefreshRequested: Date.now() })
      await this.loadCollectorStatus()
    } catch (error) {
      wx.showToast({ title: error.message === 'admin_required' ? '当前账号没有管理权限' : '地点更新失败，请稍后重试', icon: 'none' })
    } finally { this.setData({ collectorLoading: false }) }
  },
  callIntegration(data) {
    return new Promise((resolve, reject) => weChatCloud.callFunction({
      name: 'integrations', data,
      success: (result) => resolve((result && result.result) || {}),
      fail: reject
    }))
  },
  async checkHealth() {
    try {
      const result = await this.callIntegration({ action: 'health' })
      if (!result.amapConfigured) this.setData({ statusText: '当前展示已整理地点，地点更新服务尚未连接' })
      else if (!result.adminConfigured) this.setData({ statusText: '地点信息已整理，管理员可执行更新维护' })
      else if (!this.searchSequence) this.search()
    } catch (error) {
      this.setData({ statusText: '当前展示已整理地点，稍后可继续更新' })
    }
  },
  choosePreset(event) {
    const preset = presets.find((item) => item.id === event.currentTarget.dataset.id)
    if (!preset) return
    this.setData({ activePreset: preset.id, keyword: preset.keyword })
    return this.search()
  },
  onKeywordInput(event) { this.setData({ keyword: event.detail.value }) },
  async search() {
    const sequence = (this.searchSequence || 0) + 1
    this.searchSequence = sequence
    const { center, keyword, radius, activePreset } = this.data
    this.setData({ loading: true, statusText: '正在获取周边地点…', selected: {}, selectedCount: 0 })
    try {
      const result = await this.callIntegration({ action: 'nearby', ...center, keyword, radius })
      if (sequence !== this.searchSequence) return
      if (result.error) throw new Error(result.error)
      const items = (result.items || []).map((item, index) => ({ ...item, markerId: index + 1 }))
      const markers = items.filter((item) => item.latitude && item.longitude).map((item) => ({
        id: item.markerId, latitude: item.latitude, longitude: item.longitude,
        callout: { content: item.name, display: 'BYCLICK', padding: 6, borderRadius: 6 }
      }))
      this.setData({ items, markers, statusText: `已获取 ${items.length} 个地点 · 来源：公开地图服务` })
    } catch (error) {
      if (sequence !== this.searchSequence) return
      const items = initialCollector.items.filter((item) => item.category === activePreset)
      this.setData({ items, markers: buildMarkers(items), statusText: '当前展示已整理地点，连接更新服务后可继续获取最新信息' })
    } finally {
      if (sequence === this.searchSequence) this.setData({ loading: false })
    }
  },
  toggleItem(event) {
    const externalId = event.currentTarget.dataset.id
    const selected = { ...this.data.selected, [externalId]: !this.data.selected[externalId] }
    this.setData({ selected, selectedCount: Object.keys(selected).filter((key) => selected[key]).length })
  },
  async importSelected() {
    const preset = presets.find((item) => item.id === this.data.activePreset) || presets[0]
    const items = this.data.items.filter((item) => this.data.selected[item.externalId]).map((item) => ({ ...item, category: preset.id, kind: preset.kind }))
    if (!items.length) return wx.showToast({ title: '请先选择地点', icon: 'none' })
    this.setData({ importing: true })
    try {
      const result = await this.callIntegration({ action: 'importPlaces', items, villageId: this.data.villageId, villageName: this.data.villageName })
      if (result.error) throw new Error(result.error)
      wx.showToast({ title: `已导入${result.imported}个`, icon: 'success' })
    } catch (error) {
      wx.showToast({ title: error.message === 'admin_required' ? '当前账号没有管理权限' : '地点导入失败', icon: 'none' })
    } finally { this.setData({ importing: false }) }
  }
}))
