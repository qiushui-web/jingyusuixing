const store = require('../../utils/runtime-store')
const { decoratePackage } = require('../../utils/content-decorators')
const { getDefaultVillage, getTaskPackageById, getVillageTaskPackages } = require('../../utils/village-registry')

Page({
  data: {
    taskPackage: null,
    taskStates: []
  },
  loadTaskStates() {
    if (!this.data.taskPackage) return
    this.setData({
      taskStates: store.getTaskState(this.data.taskPackage.id, this.data.taskPackage.tasks).map((item, index) => ({
        ...item,
        id: `${this.data.taskPackage.id}-${index}`
      }))
    })
  },
  onShow() {
    this.loadTaskStates()
  },
  onLoad(options) {
    const defaultVillage = getDefaultVillage()
    const state = store.getState()
    const villageId = state.selectedVillageId || (defaultVillage && defaultVillage.id)
    const taskPackage = decoratePackage(
      getTaskPackageById(options.id, villageId)
      || getVillageTaskPackages(villageId)[0]
    )
    const taskStates = store.getTaskState(taskPackage.id, taskPackage.tasks).map((item, index) => ({
      ...item,
      id: `${taskPackage.id}-${index}`
    }))
    this.setData({ taskPackage, taskStates })
    store.saveState({
      ...store.getState(),
      activePackageId: taskPackage.id
    })
  },
  toggleTask(event) {
    const index = Number(event.currentTarget.dataset.index)
    const taskStates = this.data.taskStates.map((item, taskIndex) => (
      taskIndex === index ? { ...item, done: !item.done } : item
    ))
    store.saveTaskState(this.data.taskPackage.id, taskStates)
    this.setData({ taskStates })
  },
  startExecute() {
    wx.navigateTo({
      url: `/pages/task-execute/index?id=${this.data.taskPackage.id}`
    })
  }
})
