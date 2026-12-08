const store = require('../../utils/runtime-store')
const { getDefaultVillage, getVillageStoryLines, getAllVillages } = require('../../utils/village-registry')

const village = getDefaultVillage()

Page({
  data: {
    village: null,
    routeCount: 0,
    villagePhotos: [],
    otherVillages: []
  },
  onLoad() {
    if (!village) return
    const storyLines = getVillageStoryLines(village.id) || []
    const villagePhotos = (village.gallery && village.gallery.length ? village.gallery : [village.coverImage]).filter(Boolean)

    const allVillages = getAllVillages() || []
    const otherVillages = allVillages
      .filter(v => v.id !== village.id)
      .map(v => ({
        id: v.id,
        name: v.name,
        status: v.status || '扩展预留',
        coverImage: v.coverImage || '',
        isReserved: v.managementGroup === 'reserved' || v.dataStatus === 'reserved',
        isAvailable: v.dataStatus !== 'reserved'
      }))

    this.setData({
      village,
      routeCount: storyLines.length,
      villagePhotos,
      otherVillages
    })
  },
  onShow() {},
  previewPhoto(e) {
    const src = e.currentTarget.dataset.src
    if (!src) return
    wx.previewImage({
      current: src,
      urls: this.data.villagePhotos
    })
  },
  enterVillage(event) {
    const requestedId = event && event.currentTarget && event.currentTarget.dataset ? event.currentTarget.dataset.id : ''
    const selectedVillage = requestedId ? (getAllVillages().find((item) => item.id === requestedId) || village) : village
    if (!selectedVillage || selectedVillage.dataStatus === 'reserved') return
    const state = store.getState()
    store.saveState({
      ...state,
      selectedVillageId: selectedVillage.id,
      selectedVillageName: selectedVillage.name,
      activeRouteId: '',
      activePackageId: '',
      journeyFlow: {
        ...(state.journeyFlow || {}),
        stage: 'planning',
        currentSpotId: '',
        completedSpotIds: [],
        lastFeature: 'journey',
        lastEventAt: Date.now(),
        backendStage: '',
        backendResolvedAt: 0,
        backendNextActions: []
      }
    })
    wx.navigateTo({
      url: `/pages/role-select/index?village=${selectedVillage.id}`
    })
  }
})
