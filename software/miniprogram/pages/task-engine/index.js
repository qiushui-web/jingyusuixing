const store = require('../../utils/runtime-store')
const { decoratePackage } = require('../../utils/content-decorators')
const {
  getDefaultVillage,
  getVillageTaskPackages
} = require('../../utils/village-registry')
const { getThemeForRole, themeToStyleString } = require('../../utils/theme')
const TaskEngine = require('../../utils/task-engine')

const taskEngine = new TaskEngine()

const defaultVillage = getDefaultVillage()
const defaultVillageName = defaultVillage ? defaultVillage.name : '当前村落'
const defaultPackages = getVillageTaskPackages(defaultVillage ? defaultVillage.id : '')

function buildPackages(villageId, activePackageId = '') {
  const villagePackages = getVillageTaskPackages(villageId)
  const selectedId = activePackageId || (villagePackages[0] && villagePackages[0].id) || ''
  return villagePackages.map((pkg) => {
    const taskStates = store.getTaskState(pkg.id, pkg.tasks)
    return {
      ...decoratePackage(pkg),
      expanded: pkg.id === selectedId,
      taskStates
    }
  })
}

Page({
  data: {
    themeStyle: '',
    themePrimary: '#1686d9',
    taskPackages: [],
    activePackageId: (defaultPackages[0] && defaultPackages[0].id) || '',
    currentVillageName: defaultVillageName,
    progressText: '0/0 已完成',
    roleCards: [
      { id: 'visitor', name: '游客模式', label: '轻松游览', desc: '适合首次到访游客，重点是听讲解、看路线并完成趣味互动。' },
      { id: 'study', name: '研学模式', label: '任务驱动', desc: '适合高校团队，强调知识讲解、现场观察和任务进度。' },
      { id: 'senior', name: '长辈模式', label: '慢速友好', desc: '优先给便民服务、重点点位和更清晰的语音导览。' }
    ],
    specialFunctions: [
      { id: 'func-1', title: '任务跟着路线走', desc: '沿着导览路线推进任务，不用单独找入口。' },
      { id: 'func-2', title: '任务进度清晰', desc: '已完成项目在本机显示，方便继续游览。' },
      { id: 'func-3', title: '完整学习闭环', desc: '依次完成任务选择、现场观察和知识复习。' }
    ],
    quickLinks: [
      { id: 'link-1', title: '打开地图路线', target: '/pages/story/index' },
      { id: 'link-2', title: '查看景点介绍', target: '/pages/memory/index' },
      { id: 'link-3', title: '文字问小景', target: '/pages/ai-assistant/index' }
    ],
    taskLog: [],
    currentTaskStates: [],
    explorerInfo: null,
    stampSummary: null,
    socialProof: null,
    progressPercent: 0
  },
  onLoad() {
    this.syncFromStore()
  },
  onShow() {
    const tabBar = this.getTabBar && this.getTabBar()
    if (tabBar && tabBar.updateSelected) {
      tabBar.updateSelected('/pages/task-engine/index')
    }
    this.syncFromStore()
  },
  syncFromStore() {
    const state = store.getState()
    const selectedRole = state.selectedRole || 'visitor'
    const themeObj = getThemeForRole(selectedRole)
    const villageId = state.selectedVillageId || (defaultVillage && defaultVillage.id) || ''
    const activePackageId = state.activePackageId || (getVillageTaskPackages(villageId)[0] && getVillageTaskPackages(villageId)[0].id) || ''
    const currentVillageName = state.selectedVillageName || defaultVillageName
    const packages = buildPackages(villageId, activePackageId)

    taskEngine.loadTaskHistory()

    this.setData({
      taskPackages: packages,
      activePackageId,
      currentVillageName,
      themeStyle: themeToStyleString(selectedRole),
      themePrimary: themeObj.primary,
      explorerInfo: store.getExplorerInfo(),
      stampSummary: taskEngine.getStampSummary(),
      socialProof: taskEngine.getSocialProof()
    })
    this.updateProgress(packages, activePackageId)
    this.updateTaskLog()
  },
  switchPackage(event) {
    const { id } = event.currentTarget.dataset
    const updated = this.data.taskPackages.map((item) => ({
      ...item,
      expanded: item.id === id
    }))

    store.saveState({
      ...store.getState(),
      activePackageId: id
    })

    this.setData({
      taskPackages: updated,
      activePackageId: id
    })
    this.updateProgress(updated, id)
    this.updateTaskLog()
  },
  toggleTask(event) {
    const { packageId, index } = event.currentTarget.dataset
    const updated = this.data.taskPackages.map((item) => {
      if (item.id !== packageId) return item
      return {
        ...item,
        taskStates: item.taskStates.map((task, taskIndex) => {
          if (taskIndex !== index) return task
          return { ...task, done: !task.done }
        })
      }
    })

    const current = updated.find((item) => item.id === packageId)
    if (current) {
      store.saveTaskState(packageId, current.taskStates)
      const changedIndex = Number(index)
      const changedTask = current.tasks && current.tasks[changedIndex]
      if (changedTask && typeof changedTask !== 'string' && current.taskStates[changedIndex].done) {
        taskEngine.completeTask(changedTask.id, { source: 'task-engine' })
      }
    }

    this.setData({ taskPackages: updated })
    this.updateProgress(updated, packageId)
    this.updateTaskLog()
  },
  updateProgress(packages, packageId) {
    const current = packages.find((item) => item.id === packageId) || packages[0]
    if (!current) {
      this.setData({ progressText: '0/0 已完成', progressPercent: 0 })
      return
    }
    const doneCount = current.taskStates.filter((item) => item.done).length
    const total = current.taskStates.length
    this.setData({
      progressText: `${doneCount}/${total} 已完成`,
      progressPercent: total > 0 ? Math.round((doneCount / total) * 100) : 0
    })
  },
  updateTaskLog() {
    const current = this.data.taskPackages.find((item) => item.id === this.data.activePackageId) || this.data.taskPackages[0]
    if (!current) return

    const taskLog = current.taskStates.map((item, index) => ({
      id: `${current.id}-${index}`,
      title: item.name,
      status: item.done ? '已完成' : '待完成'
    }))

    this.setData({
      taskLog,
      currentTaskStates: current.taskStates.map((item, index) => ({
        ...item,
        id: `${current.id}-${index}`,
        packageId: current.id,
        index
      }))
    })
  },
  openTaskDetail(event) {
    const { id } = event.currentTarget.dataset
    wx.navigateTo({
      url: `/pages/task-detail/index?id=${id}`
    })
  },
  openQuickLink(event) {
    const url = event.currentTarget.dataset.url
    const cleanUrl = String(url || '').split('?')[0]
    const tabPages = ['/pages/index/index', '/pages/memory/index', '/pages/ai-assistant/index', '/pages/profile/index']
    if (tabPages.includes(cleanUrl)) {
      wx.switchTab({ url: cleanUrl })
      return
    }
    wx.navigateTo({ url })
  }
})
