const store = require('../../utils/runtime-store')
const { decorateRoute, decorateSpot } = require('../../utils/content-decorators')
const {
  getDefaultVillage,
  getVillageById,
  getVillageStoryLines,
  getVillageSpots
} = require('../../utils/village-registry')
const { themeToStyleString } = require('../../utils/theme')

const defaultVillage = getDefaultVillage()

Page({
  data: {
    currentVillage: defaultVillage,
    storyLines: [],
    activeStoryId: '',
    activeLine: null,
    visibleSpots: [],
    searchValue: '',
    routeSegments: [],
    displayLineCount: 0,
    displayVillageCount: 1,
    displaySpotCount: 0,
    villageCheckinCount: 0,
    totalSpotCount: 0,
    villageProgressPercent: 0,
    themeStyle: '',
  },
  onLoad() {
    const state = store.getState()
    const selectedRole = state.selectedRole || 'visitor'
    const currentVillage = getVillageById(state.selectedVillageId) || defaultVillage
    if (!currentVillage) return

    const storyLines = getVillageStoryLines(currentVillage.id).map(decorateRoute)
    const activeLine = storyLines[0] || null
    const totalSpotCount = getVillageSpots(currentVillage.id).length
    const villageCheckinCount = store.getCheckinCount(currentVillage.id)
    const villageProgressPercent = totalSpotCount ? Math.round(villageCheckinCount / totalSpotCount * 100) : 0

    const visibleSpots = getVillageSpots(currentVillage.id).map((spot) => {
      const decorated = decorateSpot(spot)
      return {
        ...decorated,
        checkedIn: store.isSpotCheckedIn(spot.id)
      }
    })

    this.setData({
      themeStyle: themeToStyleString(selectedRole),
      currentVillage,
      storyLines,
      activeStoryId: activeLine ? activeLine.id : '',
      activeLine,
      routeSegments: activeLine ? (activeLine.stages || []) : [],
      visibleSpots,
      displayLineCount: storyLines.length,
      displaySpotCount: visibleSpots.length,
      totalSpotCount,
      villageCheckinCount,
      villageProgressPercent,
    })
  },
  onShow() {
    const tabBar = this.getTabBar && this.getTabBar()
    if (tabBar && tabBar.updateSelected) {
      tabBar.updateSelected('/pages/story/index')
    }
    const state = store.getState()
    const selectedRole = state.selectedRole || 'visitor'
    this.setData({
      themeStyle: themeToStyleString(selectedRole),
    })
  },
  onSearchInput(event) {
    const searchValue = event.detail.value.trim()
    const currentVillage = this.data.currentVillage
    const visibleSpots = getVillageSpots(currentVillage.id)
      .map(decorateSpot)
      .filter((item) => {
        if (!searchValue) return true
        return [item.name, item.type, item.storyValue].some((field) => String(field || '').includes(searchValue))
      })
      .map((item) => ({
        ...item,
        checkedIn: store.isSpotCheckedIn(item.id)
      }))

    this.setData({
      searchValue,
      visibleSpots,
      displaySpotCount: visibleSpots.length
    })
  },
  changeStory(event) {
    const activeStoryId = event.currentTarget.dataset.id
    const activeLine = this.data.storyLines.find((item) => item.id === activeStoryId) || this.data.storyLines[0] || null
    this.setData({
      activeStoryId,
      activeLine,
      routeSegments: activeLine ? (activeLine.stages || []) : []
    })
  },
  startRoute() {
    if (!this.data.activeStoryId || !this.data.currentVillage) return
    wx.navigateTo({
      url: `/pages/route-detail/index?id=${this.data.activeStoryId}&village=${this.data.currentVillage.id}`
    })
  },
  goDetail(event) {
    const { id } = event.currentTarget.dataset
    wx.navigateTo({
      url: `/pages/scenic-detail/index?id=${id}`
    })
  },
  toggleCheckin(event) {
    const { id, name } = event.currentTarget.dataset
    const isChecked = store.isSpotCheckedIn(id)
    if (isChecked) {
      wx.showToast({
        title: '已打卡过该点位',
        icon: 'none'
      })
      return
    }
    store.addCheckin(id, { spotName: name })
    const currentVillage = this.data.currentVillage
    const villageCheckinCount = store.getCheckinCount(currentVillage.id)
    const totalSpotCount = this.data.totalSpotCount
    const villageProgressPercent = totalSpotCount ? Math.round(villageCheckinCount / totalSpotCount * 100) : 0
    const visibleSpots = this.data.visibleSpots.map((item) => ({
      ...item,
      checkedIn: store.isSpotCheckedIn(item.id)
    }))
    this.setData({
      visibleSpots,
      villageCheckinCount,
      villageProgressPercent
    })
    wx.showToast({
      title: '打卡成功',
      icon: 'success'
    })
  }
})
