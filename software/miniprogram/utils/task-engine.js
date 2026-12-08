const store = require('./runtime-store')

const STAMP_NAMES = {
  'lingshan-show': '九龙灌浴',
  'lingshan-buddha': '大佛手印',
  'lingshan-architecture': '梵宫建筑',
  'lingshan-report': '研学讲解',
  'lingshan-care': '舒心慢游',
  'lingshan-art': '艺术欣赏'
}

const LEVEL_NAMES = ['初来乍到', '灵山新客', '路线熟客', '文化行者', '灵山达人', '智慧导览家']

class TaskEngine {
  constructor() {
    this.currentTask = null
    this.taskHistory = []
    this.onTaskTrigger = null
    this.onTaskComplete = null
    this.onStampCollected = null
  }

  setCallbacks(triggerCallback, completeCallback) {
    this.onTaskTrigger = triggerCallback
    this.onTaskComplete = completeCallback
  }

  getCurrentTaskForSpot(spotId) {
    const state = store.getState()
    const packageId = state.activePackageId
    
    if (!packageId) return null
    
    const { getTaskPackageById } = require('./village-registry')
    const taskPackage = getTaskPackageById(packageId, state.selectedVillageId)
    
    if (!taskPackage || !taskPackage.tasks) return null
    
    return taskPackage.tasks.find(t => {
      const triggerSpot = typeof t === 'string' ? null : t.triggerSpot
      return triggerSpot === spotId
    })
  }

  triggerTask(spotId) {
    const task = this.getCurrentTaskForSpot(spotId)
    
    if (!task) return null
    
    this.currentTask = task
    
    if (this.onTaskTrigger) {
      this.onTaskTrigger(task)
    }
    
    return task
  }

  completeTask(taskId, result = {}) {
    const task = this.findTaskById(taskId)
    
    if (!task) return false
    
    this.loadTaskHistory()
    if (this.taskHistory.some((item) => item.taskId === taskId && item.status === 'completed')) return false
    const completion = {
      taskId,
      taskName: task.name,
      spotId: task.triggerSpot || '',
      completedAt: new Date().toISOString(),
      result,
      status: 'completed',
      difficulty: task.difficulty || 'easy'
    }
    
    this.taskHistory.push(completion)

    if (task.stamp) {
      const stampName = STAMP_NAMES[task.stamp] || task.stamp
      const stampResult = store.collectStamp(task.stamp, stampName)
      if (stampResult.collected && this.onStampCollected) {
        this.onStampCollected(stampResult.stamp)
      }
    }

    const expMap = { easy: 10, medium: 20, hard: 30 }
    const exp = expMap[task.difficulty || 'easy'] || 10
    store.addExplorerExp(exp)
    
    if (this.onTaskComplete) {
      this.onTaskComplete(completion)
    }
    
    this.saveTaskHistory()
    this.currentTask = null
    
    return true
  }

  findTaskById(taskId) {
    const state = store.getState()
    const packageId = state.activePackageId
    
    if (!packageId) return null
    
    const { getTaskPackageById } = require('./village-registry')
    const taskPackage = getTaskPackageById(packageId, state.selectedVillageId)
    
    if (!taskPackage || !taskPackage.tasks) return null
    
    return taskPackage.tasks.find(t => {
      const id = typeof t === 'string' ? null : t.id
      return id === taskId
    })
  }

  saveTaskHistory() {
    const state = store.getState()
    store.saveState({
      ...state,
      taskHistory: this.taskHistory
    })
  }

  loadTaskHistory() {
    const state = store.getState()
    this.taskHistory = state.taskHistory || []
    return this.taskHistory
  }

  generateReport() {
    const state = store.getState()
    const visitedSpots = state.visitedSpots || []
    const completedTasks = this.taskHistory.filter(t => t.status === 'completed')
    
    const report = {
      generatedAt: new Date().toISOString(),
      villageName: state.selectedVillageName || '无锡灵山圣境',
      routeName: state.activeRouteId ? this.getRouteName(state.activeRouteId) : '',
      visitedCount: visitedSpots.length,
      completedTasks: completedTasks.length,
      totalTasks: this.getTotalTaskCount(),
      spots: visitedSpots,
      tasks: completedTasks,
      duration: this.calculateDuration(),
      achievements: this.calculateAchievements(completedTasks),
      stamps: store.getCollectedStamps(),
      explorerInfo: store.getExplorerInfo()
    }
    
    return report
  }

  getRouteName(routeId) {
    const { getStoryLineById } = require('./village-registry')
    const route = getStoryLineById(routeId)
    return route ? route.name : ''
  }

  getTotalTaskCount() {
    const state = store.getState()
    const packageId = state.activePackageId
    
    if (!packageId) return 0
    
    const { getTaskPackageById } = require('./village-registry')
    const taskPackage = getTaskPackageById(packageId, state.selectedVillageId)
    
    return taskPackage && taskPackage.tasks ? taskPackage.tasks.length : 0
  }

  calculateDuration() {
    const state = store.getState()
    const startTime = state.routeStartTime
    
    if (!startTime) return 0
    
    const start = new Date(startTime)
    const end = new Date()
    return Math.round((end - start) / 1000 / 60)
  }

  calculateAchievements(completedTasks) {
    const achievements = []
    const stamps = store.getCollectedStamps()
    
    if (completedTasks.length >= 1) {
      achievements.push({ id: 'starter', name: '起步', desc: '完成第1个任务', icon: '🌱' })
    }
    if (completedTasks.length >= 3) {
      achievements.push({ id: 'explorer', name: '探索者', desc: '完成3个任务', icon: '🧭' })
    }
    if (completedTasks.length >= 5) {
      achievements.push({ id: 'expert', name: '导览专家', desc: '完成5个任务', icon: '🏅' })
    }
    if (completedTasks.some(t => t.result && t.result.photo)) {
      achievements.push({ id: 'photographer', name: '摄影达人', desc: '拍摄照片', icon: '📸' })
    }
    if (stamps.length >= 3) {
      achievements.push({ id: 'stamp3', name: '集章新手', desc: '收集3枚印章', icon: '🎖' })
    }
    if (stamps.length >= 6) {
      achievements.push({ id: 'stamp6', name: '集章达人', desc: '收集6枚印章', icon: '🏆' })
    }
    if (completedTasks.some(t => t.difficulty === 'hard')) {
      achievements.push({ id: 'hardcore', name: '挑战者', desc: '完成高难度任务', icon: '⭐' })
    }
    
    return achievements
  }

  getTaskProgress() {
    const completed = this.taskHistory.filter(t => t.status === 'completed').length
    const total = this.getTotalTaskCount()
    
    return {
      completed,
      total,
      percentage: total > 0 ? Math.round((completed / total) * 100) : 0
    }
  }

  getStampSummary() {
    const stamps = store.getCollectedStamps()
    // 印章墙从真实任务包动态生成，内容更新后自动同步
    const collectedIds = new Set(stamps.map(s => s.stampId))
    const seen = new Set()
    const allStamps = []

    const { getEnabledVillages, getVillageTaskPackages } = require('./village-registry')
    getEnabledVillages().forEach(village => {
      const packages = getVillageTaskPackages(village.id) || []
      packages.forEach(pkg => {
        (pkg.tasks || []).forEach(task => {
          if (typeof task === 'string' || !task.stamp || seen.has(task.stamp)) return
          seen.add(task.stamp)
          allStamps.push({
            stampId: task.stamp,
            name: STAMP_NAMES[task.stamp] || task.stamp,
            collected: collectedIds.has(task.stamp),
            collectedAt: (stamps.find(s => s.stampId === task.stamp) || {}).collectedAt || null
          })
        })
      })
    })

    // 兜底：历史已收集但内容里已不存在的印章，也展示出来
    stamps.forEach(s => {
      if (!seen.has(s.stampId)) {
        allStamps.push({ stampId: s.stampId, name: s.name || s.stampId, collected: true, collectedAt: s.collectedAt || null })
      }
    })

    return {
      total: allStamps.length,
      collected: stamps.length,
      stamps: allStamps
    }
  }

  getExplorerLevel() {
    return store.getExplorerInfo()
  }

  getSocialProof() {
    const checkins = store.getCheckinCount()
    return {
      totalExplored: checkins,
      thisWeek: checkins,
      message: checkins ? `你已完成 ${checkins} 次点位探索` : '完成点位后，这里会记录你的探索进度'
    }
  }
}

module.exports = TaskEngine
