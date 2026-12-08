const { getVillageTaskPackages } = require('../../utils/village-registry')
const store = require('../../utils/runtime-store')
const journeyOrchestrator = require('../../utils/journey-orchestrator')
const TaskEngine = require('../../utils/task-engine')
const taskEngine = new TaskEngine()

Page({
  data: {
    taskPackage: null,
    taskStates: [],
    completedCount: 0,
    progressPercent: 0
  },
  loadTaskStates() {
    if (!this.data.taskPackage) return
    const taskStates = store.getTaskState(this.data.taskPackage.id, this.data.taskPackage.tasks).map((item, index) => ({
        ...item,
        id: `${this.data.taskPackage.id}-${index}`
      }))
    const completedCount = taskStates.filter((item) => item.done).length
    this.setData({
      taskStates,
      completedCount,
      progressPercent: taskStates.length ? Math.round(completedCount / taskStates.length * 100) : 0
    })
  },
  onShow() {
    this.loadTaskStates()
  },
  onLoad(options) {
    const state = store.getState()
    const villageId = state.selectedVillageId || 'wuxi-lingshan-scenic-area'
    const packages = getVillageTaskPackages(villageId)
    const taskPackage = packages.find((item) => item.id === options.id) || packages[0]
    if (!taskPackage) return
    const taskStates = store.getTaskState(taskPackage.id, taskPackage.tasks).map((item, index) => ({
        ...item,
        id: `${taskPackage.id}-${index}`
      }))
    const completedCount = taskStates.filter((item) => item.done).length
    this.setData({
      taskPackage,
      taskStates,
      completedCount,
      progressPercent: taskStates.length ? Math.round(completedCount / taskStates.length * 100) : 0
    })
  },
  markDone(event) {
    const index = Number(event.currentTarget.dataset.index)
    const taskStates = this.data.taskStates.map((item, taskIndex) => (
      taskIndex === index ? { ...item, done: !item.done } : item
    ))
    store.saveTaskState(this.data.taskPackage.id, taskStates)
    const completedCount = taskStates.filter((item) => item.done).length
    this.setData({ taskStates, completedCount, progressPercent: taskStates.length ? Math.round(completedCount / taskStates.length * 100) : 0 })
    const changedTask = taskStates[index]
    if (changedTask && changedTask.done) {
      const sourceTask = this.data.taskPackage.tasks[index]
      if (sourceTask && typeof sourceTask !== 'string') taskEngine.completeTask(sourceTask.id, { source: 'task-execute' })
      journeyOrchestrator.record('task_completed', { taskId: changedTask.id, taskName: changedTask.name, packageId: this.data.taskPackage.id, feature: 'guide' })
    }
  }
})
