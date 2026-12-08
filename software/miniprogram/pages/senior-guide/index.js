const store = require('../../utils/runtime-store')
const { getDefaultVillage } = require('../../utils/village-registry')

Page({
  onShow() {
    let state = store.getState()
    if (state.selectedRole !== 'senior') {
      store.saveState({
        ...state,
        selectedRole: 'senior',
        assistantSettings: {
          ...(state.assistantSettings || {}),
          ttsSpeed: 0.8
        }
      })
    }
    state = store.getState()
    if (!state.selectedVillageId || !state.selectedVillageName) {
      const defaultVillage = getDefaultVillage()
      if (defaultVillage) {
        store.saveState({
          ...state,
          selectedVillageId: defaultVillage.id,
          selectedVillageName: defaultVillage.name
        })
      }
    }
  },
  startGuide() {
    wx.switchTab({ url: '/pages/ai-assistant/index' })
  },
  goServices() {
    wx.navigateTo({ url: '/pages/service-hub/index' })
  },
  goMap() {
    wx.navigateTo({ url: '/pages/route-list/index' })
  },
  goAssistant() {
    wx.switchTab({ url: '/pages/ai-assistant/index' })
  },
  goHome() {
    wx.switchTab({ url: '/pages/index/index' })
  },
  goSenior() {
    wx.showToast({ title: '已在长辈模式', icon: 'none' })
  },
  goProfile() {
    wx.switchTab({ url: '/pages/profile/index' })
  }
})
