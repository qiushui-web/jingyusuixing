const POSITION_KEY = 'jingyusuixing_ai_float_position_v6'
const { getScenePlaylist, getScenePose, robotPoses } = require('../../utils/robot-assets')
const { stopSceneVoice } = require('../../utils/scene-voice')
const digitalHuman = require('../../utils/digital-human-runtime')
const globalVoice = require('../../utils/global-voice')

// 场景轮播间隔：APNG 本身在循环动画，切换姿态间隔可以更长
const POSE_LOOP_INTERVAL = 7200

const sceneMetrics = {
  default: { width: 176, height: 254 },
  home: { width: 156, height: 226 },
  guide: { width: 138, height: 200 },
  service: { width: 156, height: 226 }
}

Component({
  data: {
    x: 250,
    y: 360,
    robotImage: getScenePose('default'),
    viewWidth: sceneMetrics.default.width,
    viewHeight: sceneMetrics.default.height,
    globallyMuted: false,
    digitalHumanStatus: 'idle',
    digitalHumanStatusTitle: '待命中',
    digitalHumanSkin: 'lingshan',
    mouthFrame: 0,
    motionEnabled: true
  },
  properties: {
    size: {
      type: Number,
      value: 118
    },
    height: {
      type: Number,
      value: 138
    },
    scene: {
      type: String,
      value: 'default',
      observer() {
        this.poseIndex = 0
        this.applySceneMetrics()
        this.initPosition()
        this.startPoseLoop()
      }
    }
  },
  lifetimes: {
    attached() {
      this.poseIndex = 0
      this.applySceneMetrics()
      this.initPosition()
      this.unsubscribeGlobalVoice = globalVoice.subscribe((globallyMuted) => this.setData({ globallyMuted }))
      this.unsubscribeDigitalHuman = digitalHuman.subscribe((runtime) => {
        this.setData({
          digitalHumanStatus: runtime.status,
          digitalHumanStatusTitle: runtime.statusTitle,
          digitalHumanSkin: runtime.skin,
          mouthFrame: runtime.mouthFrame,
          lipSyncEnabled: runtime.lipSyncEnabled,
          motionEnabled: runtime.motionEnabled,
          robotImage: robotPoses[runtime.pose] || this.data.robotImage
        })
      })
      this.startPoseLoop()
    },
    detached() {
      this.stopPoseLoop()
      if (this.unsubscribeDigitalHuman) this.unsubscribeDigitalHuman()
      if (this.unsubscribeGlobalVoice) this.unsubscribeGlobalVoice()
    }
  },
  methods: {
    onRobotError() { digitalHuman.imageFailed(this.data.robotImage); this.setData({ robotImage: getScenePose(this.properties.scene) }) },
    toggleGlobalMute() {
      const globallyMuted = globalVoice.toggle()
      digitalHuman.refreshSettings()
      this.setData({ globallyMuted })
      wx.showToast({ title: globallyMuted ? '小景已静音' : '小景语音已开启', icon: 'none' })
    },
    getPoseList() {
      return getScenePlaylist(this.properties.scene)
    },
    getSceneMetrics() {
      return sceneMetrics[this.properties.scene] || sceneMetrics.default
    },
    applySceneMetrics() {
      const metrics = this.getSceneMetrics()
      this.setData({
        viewWidth: metrics.width,
        viewHeight: metrics.height
      })
    },
    initPosition() {
      let windowWidth = 375
      let windowHeight = 667
      try {
        const info = wx.getWindowInfo ? wx.getWindowInfo() : wx.getSystemInfoSync()
        windowWidth = info.windowWidth || windowWidth
        windowHeight = info.windowHeight || windowHeight
      } catch (error) {}

      const metrics = this.getSceneMetrics()
      const rpxToPx = windowWidth / 750
      const widthPx = metrics.width * rpxToPx
      const heightPx = metrics.height * rpxToPx
      const defaultPosition = {
        x: Math.max(8, windowWidth - widthPx - 8),
        y: Math.max(20, windowHeight - heightPx - Math.max(88, 96 * rpxToPx))
      }

      let savedPosition = null
      try {
        savedPosition = wx.getStorageSync(POSITION_KEY)
      } catch (error) {}

      if (savedPosition && typeof savedPosition.x === 'number' && typeof savedPosition.y === 'number') {
        this.setData({
          x: Math.max(8, Math.min(savedPosition.x, windowWidth - widthPx - 8)),
          y: Math.max(20, Math.min(savedPosition.y, windowHeight - heightPx - Math.max(88, 96 * rpxToPx)))
        })
        return
      }

      this.setData(defaultPosition)
    },
    startPoseLoop() {
      const poseList = this.getPoseList()
      const initialImage = poseList[0] || ''
      this.setData({ robotImage: initialImage })
      this.stopPoseLoop()
      this.poseTimer = setInterval(() => {
        if (digitalHuman.getState().status !== 'idle') return
        const currentPoseList = this.getPoseList()
        if (!currentPoseList.length) return
        this.poseIndex = (this.poseIndex + 1) % currentPoseList.length
        this.setData({
          robotImage: currentPoseList[this.poseIndex]
        })
      }, POSE_LOOP_INTERVAL)
    },
    stopPoseLoop() {
      if (!this.poseTimer) return
      clearInterval(this.poseTimer)
      this.poseTimer = null
    },
    onMove(event) {
      if (!event.detail || event.detail.source === '') return
      const nextPosition = {
        x: event.detail.x,
        y: event.detail.y
      }
      try {
        wx.setStorageSync(POSITION_KEY, nextPosition)
      } catch (error) {}
    },
    onTouchStart(event) {
      const touch = event.touches && event.touches[0]
      this.touchStartPoint = touch ? { x: touch.clientX, y: touch.clientY } : null
      this.touchMoved = false
    },
    onTouchEnd(event) {
      const touch = event.changedTouches && event.changedTouches[0]
      if (this.touchStartPoint && touch) {
        const deltaX = Math.abs(touch.clientX - this.touchStartPoint.x)
        const deltaY = Math.abs(touch.clientY - this.touchStartPoint.y)
        this.touchMoved = deltaX > 8 || deltaY > 8
      }
      this.touchStartPoint = null
    },
    openAssistant() {
      if (this.touchMoved) {
        this.touchMoved = false
        return
      }
      stopSceneVoice()
      globalVoice.stopAll()
      wx.switchTab({
        url: '/pages/ai-assistant/index',
        fail(error) {
          console.warn('打开小景失败，尝试重新进入：', error)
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
  }
})
