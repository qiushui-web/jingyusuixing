const { getDefaultVillage, getVillageStoryLines, getRouteSpots } = require('../../utils/village-registry')
const defaultVillage = getDefaultVillage()
const { announceScene } = require('../../utils/scene-voice')
const globalVoice = require('../../utils/global-voice')

Page({
  data: {
    storyLines: [],
    villageId: defaultVillage ? defaultVillage.id : '',
    villageName: defaultVillage ? defaultVillage.name : '无锡灵山圣境'
  },
  onLoad(options) {
    const state = require('../../utils/runtime-store').getState()
    const villageId = options.village || state.selectedVillageId || (defaultVillage && defaultVillage.id) || ''
    const village = require('../../utils/village-registry').getVillageById(villageId)
    this.setData({
      villageId,
      villageName: village ? village.name : '无锡灵山圣境',
      storyLines: getVillageStoryLines(villageId).map((route) => {
        const routeSpots = getRouteSpots(route.id)
        const previewNames = routeSpots.slice(0, 4).map((spot) => spot.name)
        return { ...route, coverImage: routeSpots[0] && routeSpots[0].coverImage, spotCount: routeSpots.length, previewNames, previewText: previewNames.join(' · ') }
      })
    })
    announceScene(`routes:${villageId}`, `这里是${village ? village.name : '当前景区'}路线。选择适合时间和体力的路线，小景会陪你继续走。`)
  },
  onHide() {
    globalVoice.stopAll()
  },
  openRoute(event) {
    const villageQuery = this.data.villageId ? `&village=${this.data.villageId}` : ''
    wx.navigateTo({
      url: `/pages/route-detail/index?id=${event.currentTarget.dataset.id}${villageQuery}`
    })
  }
})
