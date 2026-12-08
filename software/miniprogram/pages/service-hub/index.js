const store = require('../../utils/runtime-store')
const { serviceHub: lingshanServiceHub } = require('../../utils/lingshan-content')
const { getDefaultVillage, getVillageById, getVillageServices } = require('../../utils/village-registry')
const { announceScene } = require('../../utils/scene-voice')
const globalVoice = require('../../utils/global-voice')
const { openAssistant } = require('../../utils/navigation')
const journeyOrchestrator = require('../../utils/journey-orchestrator')

const defaultVillage = getDefaultVillage()

Page({
  data: {
    villageName: '',
    serviceHub: []
  },
  onLoad() {
    this.syncServices()
  },
  onHide() {
    globalVoice.stopAll()
  },
  syncServices() {
    const state = store.getState()
    const village = getVillageById(state.selectedVillageId) || defaultVillage
    const villageName = (village && village.name) || '无锡灵山圣境'
    const detailServices = (village && getVillageServices(village.id)) || []
    const serviceHub = lingshanServiceHub.map((item) => {
      const detail = detailServices.find((service) => service.id === item.id) || {}
      return {
        ...item,
        distance: detail.distance || '',
        hours: detail.hours || '',
        canNavigate: Number.isFinite(Number(item.latitude)) && Number.isFinite(Number(item.longitude))
      }
    })

    this.setData({
      villageName,
      heroImage: village ? village.coverImage : '/assets/photos/lingshan/overview-lake.jpg',
      serviceHub
    })
  },
  onShow() {
    journeyOrchestrator.record('service_opened', { feature: 'places' })
    const tabBar = this.getTabBar && this.getTabBar()
    if (tabBar && tabBar.updateSelected) {
      tabBar.updateSelected('/pages/index/index')
    }
    this.syncServices()
    announceScene('services', '这里是便民服务。可以查询演出提醒、观光车、卫生间、休息点和餐饮信息。')
  },
  openMapLink(event) {
    const ds = event.currentTarget.dataset
    const lat = parseFloat(ds.lat)
    const lng = parseFloat(ds.lng)
    const name = ds.name || ''
    const address = ds.address || ''
    if (lat && lng) {
      wx.openLocation({
        latitude: lat,
        longitude: lng,
        name: name,
        address: address,
        scale: 16
      })
      return
    }
    const url = ds.url
    if (!url) {
      openAssistant({ prompt: `我想去${name || '这个服务点'}，请结合灵山景区路线和我的位置告诉我怎么走。`, context: { entry: 'service-hub' } })
      return
    }
    wx.setClipboardData({
      data: url,
      success() {
        wx.showModal({
          title: '导航链接已复制',
          content: '打开高德地图或浏览器粘贴链接即可导航。',
          showCancel: false,
          confirmText: '知道了'
        })
      }
    })
  },
  openAssistant() {
    openAssistant({ prompt: '请结合我的位置推荐最近的卫生间、休息点、游客服务和餐饮区域。', context: { entry: 'service-hub' } })
  }
})
