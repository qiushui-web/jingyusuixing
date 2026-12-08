const store = require('../../utils/runtime-store')
const { getDefaultVillage } = require('../../utils/village-registry')
const { getThemeForRole, themeToStyleString } = require('../../utils/theme')
const { announceScene } = require('../../utils/scene-voice')
const globalVoice = require('../../utils/global-voice')

const defaultVillage = getDefaultVillage()

const roleNames = {
  visitor: '游客',
  student: '研学学生',
  party: '党建团队',
  team: '实践队',
  senior: '长辈模式'
}

const voiceOptions = [
  { id: 'standard-female', label: '筱筱' },
  { id: 'steady-male', label: '沉稳男声' },
  { id: 'story-male', label: '故事男声' },
  { id: 'warm-guide', label: '亲和导览声' },
  { id: 'shaanxi-female', label: '陕西口音' },
  { id: 'northeast-female', label: '东北口音' },
  { id: 'sichuan-style', label: '四川风格' }
]

Page({
  data: {
    guideHistory: [],
    guideHistoryCount: 0,
    currentRoleName: '普通游客',
    selectedRole: 'visitor',
    currentVillageName: (defaultVillage && defaultVillage.name) || '无锡灵山圣境',
    currentRouteName: '未开始',
    currentPackageName: '未领取',
    currentVoiceName: '筱筱',
    currentGuideStatus: '还没开始导览',
    currentSpeed: 1,
    speedLabel: '正常',
    autoPlayEnabled: true,
    assistantStatusCards: [],
    voiceOptions,
    adminToolsExpanded: false,
    themeStyle: '',
    themePrimary: '#1686d9'
    ,showRecords: false
  },
  onLoad() {
    this.syncProfileData()
  },
  onShow() {
    const tabBar = this.getTabBar && this.getTabBar()
    if (tabBar && tabBar.updateSelected) {
      tabBar.updateSelected('/pages/profile/index')
    }
    this.syncProfileData()
    announceScene('profile', '这里是我的行程。可以继续导览，也可以查看足迹和语音偏好。')
  },
  onHide() {
    globalVoice.stopAll()
  },
  syncProfileData() {
    const state = store.getState()
    const latestGuide = state.guideHistory[0]
    const currentVillageName = state.selectedVillageName || ((defaultVillage && defaultVillage.name) || '当前村落')
    const currentRoleName = roleNames[state.selectedRole || 'visitor'] || '普通游客'
    const selectedRole = state.selectedRole || 'visitor'
    const route = require('../../utils/village-registry').getStoryLineById(state.activeRouteId, state.selectedVillageId)
    const taskPackage = require('../../utils/village-registry').getTaskPackageById(state.activePackageId, state.selectedVillageId)
    const currentRouteName = route ? route.name : mapRouteIdToName(state.activeRouteId)
    const currentPackageName = taskPackage ? taskPackage.name : mapPackageIdToName(state.activePackageId)
    const currentVoiceName = mapVoiceIdToName(state.assistantSettings && state.assistantSettings.ttsVoice)
    const currentSpeed = (state.assistantSettings && state.assistantSettings.ttsSpeed) || 1
    const assistantSettings = state.assistantSettings || {}
    const autoPlayEnabled = !assistantSettings.globalMuted
    const speedLabel = this.getSpeedLabel(currentSpeed)
    const themeObj = getThemeForRole(selectedRole || 'visitor')
    const themePrimary = themeObj.primary
    const themeStyle = themeToStyleString(selectedRole || 'visitor')
    const currentGuideStatus = latestGuide
      ? `最近停留在 ${latestGuide.spotName}`
      : '可以直接开始导览，也可稍后调整游览方式'

    const assistantStatusCards = [
      { id: 'assistant-1', title: '首页欢迎', value: assistantSettings.homeWelcomeEnabled ? '开启' : '关闭', key: 'homeWelcomeEnabled' },
      { id: 'assistant-2', title: '语音跟读', value: assistantSettings.chatAutoSpeak ? '开启' : '关闭', key: 'chatAutoSpeak' },
      { id: 'assistant-3', title: '路线播报', value: assistantSettings.guideAutoBroadcast ? '开启' : '关闭', key: 'guideAutoBroadcast' },
      { id: 'assistant-4', title: '语速档位', value: speedLabel, key: '' }
    ]

    this.setData({
      themeStyle,
      themePrimary,
      currentRoleName,
      selectedRole,
      currentVillageName,
      currentRouteName,
      currentPackageName,
      currentVoiceName,
      currentGuideStatus,
      currentSpeed,
      speedLabel,
      autoPlayEnabled,
      assistantStatusCards,
      guideHistoryCount: state.guideHistory.length,
      guideHistory: state.guideHistory.slice(0, 4).map(function (item) {
        return {
          spotId: item.spotId || '',
          spotName: item.spotName || '未知点位',
          timestamp: item.timestamp || ''
        }
      })
    })
  },
  getSpeedLabel(speed) {
    if (speed < 0.7) return '慢速'
    if (speed < 0.9) return '稍慢'
    if (speed < 1.1) return '正常'
    if (speed < 1.3) return '稍快'
    return '快速'
  },
  onSpeedChange(event) {
    const speed = event.detail.value / 10
    const speedLabel = this.getSpeedLabel(speed)

    const state = store.getState()
    store.saveState({
      ...state,
      assistantSettings: {
        ...(state.assistantSettings || {}),
        ttsSpeed: speed
      }
    })

    this.setData({ currentSpeed: speed, speedLabel })
    wx.showToast({ title: `语速已调整为${speedLabel}`, icon: 'none' })
  },
  onAutoPlayToggle(event) {
    const enabled = event.detail.value
    globalVoice.setMuted(!enabled)
    this.setData({ autoPlayEnabled: enabled })
    wx.showToast({ title: enabled ? '已开启小景语音' : '已关闭小景语音', icon: 'none' })
  },
  toggleAssistant(event) {
    const key = event.currentTarget.dataset.key
    if (!key) return
    const state = store.getState()
    const nextValue = !(state.assistantSettings && state.assistantSettings[key])
    store.saveState({
      ...state,
      assistantSettings: {
        ...(state.assistantSettings || {}),
        [key]: nextValue
      }
    })
    this.syncProfileData()
  },
  selectRole(event) {
    const role = event.currentTarget.dataset.role
    const roleName = roleNames[role] || '未选择'

    const state = store.getState()
    store.saveState({
      ...state,
      selectedRole: role
    })

    this.setData({
      selectedRole: role,
      currentRoleName: roleName,
      currentGuideStatus: '身份已选，可以直接开始导览'
    })

    wx.showToast({ title: `已切换到${roleName}模式`, icon: 'none' })
  },
  goRoleSelect() {
    wx.navigateTo({ url: '/pages/role-select/index' })
  },
  toggleAdminTools() {
    this.setData({ adminToolsExpanded: !this.data.adminToolsExpanded })
  },
  switchVillage() {
    wx.navigateTo({ url: '/pages/village-list/index' })
  },
  switchRoute() {
    const state = store.getState()
    const routeId = state.activeRouteId || 'ls-route-classic'
    const villageId = state.selectedVillageId || ''
    const roleId = state.selectedRole || 'visitor'
    const packageId = state.activePackageId || 'ls-package-visitor'
    wx.navigateTo({ url: `/pages/route-detail/index?id=${routeId}&village=${villageId}&role=${roleId}&package=${packageId}` })
  },
  openVoiceSettings() {
    wx.showActionSheet({
      itemList: voiceOptions.map((item) => item.label),
      success: (res) => {
        const selected = voiceOptions[res.tapIndex]
        if (!selected) return
        const state = store.getState()
        store.saveState({
          ...state,
          assistantSettings: {
            ...(state.assistantSettings || {}),
            ttsVoice: selected.id,
            voiceOptionId: selected.id,
            voiceAutoSwitch: false
          }
        })
        this.syncProfileData()
        wx.showToast({ title: `已切换到${selected.label}`, icon: 'none' })
      }
    })
  },
  openServiceHub() {
    wx.navigateTo({ url: '/pages/service-hub/index' })
  },
  openAppSettings() {
    wx.navigateTo({ url: '/packages/admin/settings/index' })
  },
  openAdminDashboard() {
    wx.navigateTo({
      url: '/packages/admin/admin-dashboard/index',
      fail: (error) => {
        console.warn('[运营中心] 页面跳转失败', error)
        wx.showToast({ title: '运营中心暂时无法打开，请重新编译小程序后重试', icon: 'none' })
      }
    })
  },
  openKnowledgeDocuments() {
    wx.navigateTo({
      url: '/packages/admin/knowledge-documents/index',
      fail: () => wx.showToast({ title: '知识文档入口暂不可用，请稍后重试', icon: 'none' })
    })
  },
  openBookings() {
    wx.navigateTo({ url: '/pages/bookings/index' })
  },
  toggleRecords() {
    this.setData({ showRecords: !this.data.showRecords })
  },
  openServiceCheck() {
    wx.navigateTo({ url: '/packages/admin/service-check/index' })
  },
  openMemory() {
    wx.switchTab({ url: '/pages/memory/index' })
  },
  openPoiManager() {
    wx.navigateTo({ url: '/packages/admin/poi-manager/index' })
  },
  clearCache() {
    wx.showModal({
      title: '清除缓存',
      content: '将清除本地缓存的导览数据，但保留页面结构。是否继续？',
      success: (res) => {
        if (!res.confirm) return
        store.saveState({
          selectedRole: '',
          selectedVillageId: '',
          selectedVillageName: '',
          activeRouteId: '',
          activePackageId: '',
          guideHistory: [],
          collections: [],
          checkins: [],
          routeProgress: {},
          visitHistory: [],
          taskProgress: {},
          homeGuidePromptDismissed: false,
          recommendedLocationEnabled: false,
          homeGuideStarted: false,
          assistantSettings: {
            ttsVoice: 'standard-female',
            voiceOptionId: 'standard-female',
            remoteApiKey: '',
            ttsProvider: 'siliconflow-tts',
            ttsBlockedReason: '',
            homeWelcomeEnabled: true,
            chatAutoSpeak: true,
            guideAutoBroadcast: true,
            ttsSpeed: 1,
            ttsVolume: 1
          }
        })
        this.syncProfileData()
        wx.showToast({ title: '已清除', icon: 'none' })
      }
    })
  },
  resetState() {
    wx.showModal({
      title: '重置设置',
      content: '将恢复默认语音、身份和导览设置。是否继续？',
      success: (res) => {
        if (!res.confirm) return
        const state = store.getState()
        store.saveState({
          ...state,
          selectedRole: '',
          activeRouteId: '',
          activePackageId: '',
          recommendedLocationEnabled: false,
          homeGuidePromptDismissed: false,
          homeGuideStarted: false,
          guideHistory: [],
          assistantSettings: {
            ...(state.assistantSettings || {}),
            homeWelcomeEnabled: true,
            chatAutoSpeak: true,
            guideAutoBroadcast: true,
            voiceAutoSwitch: false,
            ttsSpeed: 1
          }
        })
        this.syncProfileData()
        wx.showToast({ title: '已重置', icon: 'none' })
      }
    })
  }
})

function mapRouteIdToName(routeId = '') {
  const map = {
    'ls-route-classic': '灵山经典必游线',
    'ls-route-culture': '历史文化深度线',
    'ls-route-family': '亲子轻松互动线',
    'story-2': '水乡商埠线',
    'story-3': '古建院落线',
    'story-4': '非遗共创线'
  }
  return map[routeId] || '未开始'
}

function mapPackageIdToName(packageId = '') {
  const map = {
    'ls-package-visitor': '经典文化导览',
    'package-2': '高校研学任务包',
    'package-3': '长辈友好导览包'
  }
  return map[packageId] || '未领取'
}

function mapVoiceIdToName(voiceId = '') {
  const map = {
    'standard-female': '筱筱',
    'steady-male': '沉稳男声',
    'story-male': '故事男声',
    'warm-guide': '亲和导览声',
    'clear-female': '清亮女声',
    'shaanxi-female': '陕西口音',
    'northeast-female': '东北口音',
    'sichuan-style': '四川风格'
  }
  return map[voiceId] || '筱筱'
}
