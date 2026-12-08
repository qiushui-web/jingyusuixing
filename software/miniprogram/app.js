const store = require('./utils/runtime-store')
const { getThemeForRole, themeToStyleString } = require('./utils/theme')
const { cloud } = require('./utils/finclip-platform')

App({
  globalData: {
    version: '2.0.0',
    systemInfo: null,
    statusBarHeight: 0,
    navBarHeight: 44,
    safeAreaBottom: 0
  },

  onLaunch() {
    this.collectSystemInfo()
    this.checkForUpdate()
    this.initStore()
    this.bindAudioInterruption()
    this.bindLocalVisitor()
  },

  bindLocalVisitor() {
    if (!cloud) return
    cloud.callFunction({ name: 'discover', data: { action: 'adminProbe' } }).then(({ result }) => {
      if (result && result.userScopeId) store.bindUserScope(result.userScopeId)
    }).catch(() => {})
  },

  bindAudioInterruption() {
    const globalVoice = require('./utils/global-voice')
    if (typeof wx.onAudioInterruptionBegin === 'function') {
      wx.onAudioInterruptionBegin(() => globalVoice.handleInterruptionBegin())
    }
    if (typeof wx.onAudioInterruptionEnd === 'function') {
      wx.onAudioInterruptionEnd(() => globalVoice.handleInterruptionEnd())
    }
  },

  onMemoryWarning() {
    try {
      const globalVoice = require('./utils/global-voice')
      globalVoice.stopAll()
    } catch (error) {}
  },

  collectSystemInfo() {
    try {
      const windowInfo = typeof wx.getWindowInfo === 'function'
        ? wx.getWindowInfo()
        : wx.getSystemInfoSync()
      const deviceInfo = typeof wx.getDeviceInfo === 'function' ? wx.getDeviceInfo() : {}
      const info = { ...deviceInfo, ...windowInfo }
      this.globalData.systemInfo = info
      this.globalData.statusBarHeight = windowInfo.statusBarHeight || 20
      this.globalData.safeAreaBottom = windowInfo.safeArea
        ? (windowInfo.screenHeight - windowInfo.safeArea.bottom)
        : 0
    } catch (err) {
      console.error('getSystemInfo failed:', err)
    }
  },

  initStore() {
    const state = store.getState()
    const contentVersion = 8
    const needsDestinationMigration = Number(state.contentVersion || 0) < contentVersion
    store.saveState({
      ...state,
      assistantSettings: {
        ...(state.assistantSettings || {}),
        ttsBlockedReason: '',
        ttsProvider: needsDestinationMigration
          ? 'siliconflow-tts'
          : ((state.assistantSettings && state.assistantSettings.ttsProvider) || 'siliconflow-tts'),
        chatAutoSpeak: needsDestinationMigration
          ? true
          : (state.assistantSettings && typeof state.assistantSettings.chatAutoSpeak === 'boolean'
            ? state.assistantSettings.chatAutoSpeak
            : true),
        voiceAutoSwitch: Boolean(state.assistantSettings && state.assistantSettings.voiceAutoSwitch),
        ttsVoice: needsDestinationMigration
          ? 'standard-female'
          : ((state.assistantSettings && state.assistantSettings.ttsVoice) || 'standard-female'),
        voiceOptionId: needsDestinationMigration
          ? 'standard-female'
          : ((state.assistantSettings && state.assistantSettings.voiceOptionId) || 'standard-female')
      },
      contentVersion,
      selectedRole: state.selectedRole || 'visitor',
      selectedVillageId: needsDestinationMigration ? 'wuxi-lingshan-scenic-area' : state.selectedVillageId,
      selectedVillageName: needsDestinationMigration ? '无锡灵山圣境' : state.selectedVillageName,
      activeRouteId: needsDestinationMigration ? 'ls-route-classic' : state.activeRouteId,
      activePackageId: needsDestinationMigration ? 'ls-package-visitor' : state.activePackageId
    })
  },

  checkForUpdate() {
    if (typeof wx.canIUse !== 'function' || !wx.canIUse('getUpdateManager')) return
    const manager = wx.getUpdateManager()
    manager.onCheckForUpdate((res) => {
      if (res.hasUpdate) {
        console.log('Found new version, updating...')
      }
    })
    manager.onUpdateReady(() => {
      wx.showModal({
        title: '更新提示',
        content: '新版本已准备好，是否重启应用？',
        success(res) {
          if (res.confirm) {
            manager.applyUpdate()
          }
        }
      })
    })
    manager.onUpdateFailed(() => {
      wx.showToast({ title: '更新失败，请删除小程序后重试', icon: 'none' })
    })
  },

  applyTheme(role) {
    const theme = getThemeForRole(role || 'visitor')
    return themeToStyleString(role || 'visitor')
  },

  getGlobalData() {
    return this.globalData
  }
})
