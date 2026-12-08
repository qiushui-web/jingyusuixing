const store = require('../../utils/runtime-store')
const journeyOrchestrator = require('../../utils/journey-orchestrator')
const { getThemeForRole, themeToStyleString } = require('../../utils/theme')
const {
  getDefaultVillage,
  getVillageById,
  getRoleRouteId,
  getRoleTaskId
} = require('../../utils/village-registry')

const defaultVillage = getDefaultVillage()
const { announceScene } = require('../../utils/scene-voice')
const globalVoice = require('../../utils/global-voice')

const roles = [
  { id: 'visitor', name: '游客', tag: '轻导览', desc: '适合第一次来，优先看核心路线、演艺与文化地标。', nextText: '进入推荐路线' },
  { id: 'student', name: '研学学生', tag: '研学', desc: '更偏观察任务、院落细节、非遗采集和成果输出。', nextText: '进入任务与路线' },
  { id: 'party', name: '党建团队', tag: '现场教学', desc: '更突出历史脉络、精神提炼和现场讲解逻辑。', nextText: '进入教学路线' },
  { id: 'team', name: '实践队', tag: '调研', desc: '更适合文化调研、点位观察和团队路线参观。', nextText: '进入调研路线' },
  { id: 'senior', name: '长辈模式', tag: '轻松听讲', desc: '减少操作，优先路线、服务点和慢速播报。', nextText: '进入轻松路线' }
].map((item) => {
  const theme = getThemeForRole(item.id)
  return {
    ...item,
    themeName: theme.name,
    themeStyle: themeToStyleString(item.id),
    primary: theme.primary,
    primaryBg: theme.primaryBg,
    primaryMuted: theme.primaryMuted,
    primaryDark: theme.primaryDark,
    secondary: theme.secondary,
    secondaryLight: theme.secondaryLight,
    gradientHero: theme.gradientHero,
    gradientBtn: theme.gradientBtn
  }
})

Page({
  data: {
    roles,
    themeStyle: '',
    villageName: defaultVillage ? defaultVillage.name : '',
    villageId: defaultVillage ? defaultVillage.id : '',
    pendingRoleId: '',
    pendingRoleName: '',
    pendingRouteId: '',
    pendingPackageId: '',
    showStartModal: false,
    modalThemeStyle: '',
    modalThemePrimary: '#1686d9',
    modalThemeSecondary: '#e7a23d'
  },
  onLoad(options = {}) {
    const state = store.getState()
    const villageId = options.village || state.selectedVillageId || (defaultVillage && defaultVillage.id)
    const village = getVillageById(villageId) || defaultVillage
    if (!village) return

    if (!state.selectedVillageId || state.selectedVillageId !== village.id) {
      store.saveState({
        ...state,
        selectedVillageId: village.id,
        selectedVillageName: village.name
      })
    }

    this.setData({
      villageId: village.id,
      villageName: village.name,
      themeStyle: themeToStyleString(state.selectedRole || 'visitor')
    })
    announceScene('role-select', '请选择更适合你的游览方式。普通游客、研学、团队和长辈模式都会调整路线与讲解节奏。')
  },
  onHide() {
    globalVoice.stopAll()
  },
  selectRole(event) {
    const roleId = event.currentTarget.dataset.id
    const role = roles.find((item) => item.id === roleId) || roles[0]
    const theme = getThemeForRole(roleId)
    const state = store.getState()
    const routeId = getRoleRouteId(roleId, this.data.villageId)
    const packageId = getRoleTaskId(roleId, this.data.villageId)

    store.saveState({
      ...state,
      selectedRole: roleId,
      selectedVillageId: this.data.villageId,
      selectedVillageName: this.data.villageName,
      homeGuidePromptDismissed: false,
      activeRouteId: routeId,
      activePackageId: packageId
    })
    journeyOrchestrator.record('route_selected', { routeId, packageId, roleId, villageId: this.data.villageId, feature: 'guide' })

    this.setData({
      pendingRoleId: roleId,
      pendingRoleName: role.name,
      pendingRouteId: routeId,
      pendingPackageId: packageId,
      showStartModal: true,
      modalThemeStyle: themeToStyleString(roleId),
      modalThemePrimary: theme.primary,
      modalThemeSecondary: theme.secondary
    })
  },
  closeStartModal() {
    this.setData({
      showStartModal: false
    })
  },
  startGuideNow() {
    const { pendingRouteId, villageId, pendingRoleId, pendingPackageId } = this.data
    const state = store.getState()
    store.saveState({
      ...state,
      homeGuideStarted: true
    })
    wx.navigateTo({
      url: `/pages/route-detail/index?id=${pendingRouteId}&village=${villageId}&role=${pendingRoleId}&package=${pendingPackageId}`
    })
  },
  backToHome() {
    this.setData({
      showStartModal: false
    })
    wx.switchTab({ url: '/pages/index/index' })
  }
})
