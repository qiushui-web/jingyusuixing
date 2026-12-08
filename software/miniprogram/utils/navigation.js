const store = require('./runtime-store')
const { stopSceneVoice } = require('./scene-voice')

function openAssistant({ prompt = '', context = {} } = {}) {
  stopSceneVoice()
  const state = store.getState()
  store.saveState({
    ...state,
    assistantHandoff: {
      id: Date.now(),
      prompt: String(prompt || '').slice(0, 2000),
      context,
      createdAt: Date.now()
    }
  })
  wx.switchTab({
    url: '/pages/ai-assistant/index',
    fail(error) {
      console.warn('切换到小景失败，尝试重新进入：', error)
      wx.reLaunch({
        url: '/pages/ai-assistant/index',
        fail(relaunchError) {
          console.error('重新进入小景失败：', relaunchError)
          wx.showToast({ title: '小景入口暂不可用，请稍后重试', icon: 'none' })
        }
      })
    }
  })
}

function safeBack(fallback = '/pages/index/index') {
  const pages = typeof getCurrentPages === 'function' ? getCurrentPages() : []
  if (pages.length > 1) {
    wx.navigateBack({ delta: 1, fail: () => wx.switchTab({ url: fallback }) })
    return
  }
  wx.switchTab({ url: fallback })
}

module.exports = { openAssistant, safeBack }
