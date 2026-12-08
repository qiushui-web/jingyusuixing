const { supportsNativeMap } = require('../../utils/finclip-platform')
const store = require('../../utils/runtime-store')
const { createAudioContext } = require('../../utils/finclip-platform')
const { buildSpotGalleryGroups, flattenGalleryGroups } = require('../../utils/gallery-groups')
const { decorateSpot } = require('../../utils/content-decorators')
const { getDefaultVillage, getSpotById, getVillageSpots } = require('../../utils/village-registry')
const { getSpotRoute } = require('../../utils/content-database')
const { formatCoordinateLabel, getDistanceMeters, formatDistance } = require('../../utils/geo')
const { synthesizeSpeech } = require('../../utils/assistant-client')
const { openAssistant } = require('../../utils/navigation')
const { announceScene } = require('../../utils/scene-voice')
const { downloadAudioSource } = require('../../utils/audio')
const digitalHuman = require('../../utils/digital-human-runtime')
const globalVoice = require('../../utils/global-voice')
const { getMapTheme } = require('../../utils/map-theme')
const journeyOrchestrator = require('../../utils/journey-orchestrator')

let innerAudio = null
let scenicPlaybackToken = 0

function clearAudioEventListeners() {
  if (!innerAudio) return
  if (typeof innerAudio.offTimeUpdate === 'function') innerAudio.offTimeUpdate()
  if (typeof innerAudio.offPlay === 'function') innerAudio.offPlay()
  if (typeof innerAudio.offEnded === 'function') innerAudio.offEnded()
  if (typeof innerAudio.offError === 'function') innerAudio.offError()
}

Page({
  data: {
    nativeMap: supportsNativeMap(),
    scenic: null,
    relatedSpots: [],
    allSpots: [],
    currentSpotIndex: 0,
    gallery: [],
    galleryGroups: [],
    galleryPreviewUrls: [],
    isPlaying: false,
    audioProgress: 0,
    audioCurrentTime: '0:00',
    audioTotalTime: '0:00',
    nearbyMarkers: [],
    nearbySpots: [],
    nearbyIncludePoints: [],
    showBackTop: false,
    showEvidence: false
  },
  onLoad(options) {
    innerAudio = createAudioContext()
    if (innerAudio) {
      innerAudio.autoplay = false
      innerAudio.obeyMuteSwitch = false
    }
    this.unregisterScenicAudio = globalVoice.registerStopper(() => {
      scenicPlaybackToken += 1
      if (innerAudio) innerAudio.stop()
      this.setData({ isPlaying: false })
    })
    this.unregisterScenicController = globalVoice.registerController('scenic-detail-voice', () => {
      scenicPlaybackToken += 1
      if (innerAudio) innerAudio.stop()
      this.setData({ isPlaying: false })
    })
    
    const defaultVillage = getDefaultVillage()
    const requestedSpot = getSpotById(options.id)
    const villageId = requestedSpot ? requestedSpot.villageId : (defaultVillage && defaultVillage.id)
    const exploreSpots = villageId ? getVillageSpots(villageId) : []
    const scenic = decorateSpot(requestedSpot || exploreSpots[0])
    if (!scenic) return
    const allSpots = exploreSpots
      .filter((item) => item.villageId === scenic.villageId)
      .map(decorateSpot)
    const currentSpotIndex = allSpots.findIndex((item) => item.id === scenic.id)
    const relatedSpots = allSpots
      .filter((item) => item.id !== scenic.id)
      .slice(0, 3)
    const galleryGroups = buildSpotGalleryGroups(scenic)
    const coordinateLabel = scenic.coordinateLabel || formatCoordinateLabel(scenic.latitude, scenic.longitude)
    const evidenceChain = buildEvidenceChain(scenic)
    const nearbyResult = buildNearbyMarkers(scenic, allSpots)
    this.nearbySpotMap = nearbyResult.spotMap
    const nearbyIncludePoints = [
      { latitude: scenic.latitude, longitude: scenic.longitude },
      ...nearbyResult.nearby.map((spot) => ({ latitude: spot.latitude, longitude: spot.longitude }))
    ].filter((point) => Number.isFinite(point.latitude) && Number.isFinite(point.longitude))

    this.setData({
      scenic,
      allSpots,
      currentSpotIndex: currentSpotIndex >= 0 ? currentSpotIndex : 0,
      relatedSpots,
      gallery: scenic.gallery || [scenic.coverImage],
      galleryGroups,
      galleryPreviewUrls: flattenGalleryGroups(galleryGroups),
      audioTotalTime: this.formatDuration(scenic.audioDuration || 180),
      coordinateLabel,
      evidenceChain,
      nearbyMarkers: nearbyResult.markers,
      nearbySpots: nearbyResult.nearby.map((spot) => ({
        id: spot.id,
        name: spot.name,
        distanceText: formatDistance(spot.distanceMeters)
      })),
      nearbyIncludePoints
    })
    journeyOrchestrator.record('spot_viewed', { spotId: scenic.id, spotName: scenic.name, villageId: scenic.villageId, feature: 'guide' })
    announceScene(`spot:${scenic.id}`, `已经进入${scenic.name}。你可以先看景点简介，也可以点击讲解或直接问小景。`, { once: true })
  },
  toggleEvidence() {
    this.setData({ showEvidence: !this.data.showEvidence })
  },
  openNavigation() {
    const scenic = this.data.scenic
    if (!scenic || !Number.isFinite(scenic.latitude) || !Number.isFinite(scenic.longitude)) {
      wx.showToast({ title: '该地点暂缺可用坐标', icon: 'none' })
      return
    }
    wx.openLocation({ latitude: scenic.latitude, longitude: scenic.longitude, name: scenic.name, address: scenic.address || '', scale: 17 })
  },
  openGuideMap() {
    const scenic = this.data.scenic
    if (!scenic) return
    const state = store.getState()
    const route = getSpotRoute(scenic.id)
    const routeId = route ? route.id : (state.activeRouteId || 'ls-route-classic')
    const villageId = scenic.villageId || state.selectedVillageId || 'wuxi-lingshan-scenic-area'
    wx.navigateTo({
      url: `/pages/route-detail/index?id=${routeId}&village=${villageId}&spot=${scenic.id}`
    })
  },
  askXiaojing() {
    const scenic = this.data.scenic
    openAssistant({ prompt: `请介绍${scenic.name}，并告诉我这里先看什么、下一站怎么走。`, context: { spotId: scenic.id, entry: 'place-detail' } })
  },
  scrollToSection(event) {
    wx.pageScrollTo({ selector: `#${event.currentTarget.dataset.target}`, duration: 300 })
  },
  onUnload() {
    scenicPlaybackToken += 1
    if (innerAudio) {
      clearAudioEventListeners()
      innerAudio.stop()
      innerAudio.destroy()
      innerAudio = null
    }
    if (this.unregisterScenicAudio) this.unregisterScenicAudio()
    if (this.unregisterScenicController) this.unregisterScenicController()
  },
  onHide() {
    scenicPlaybackToken += 1
    if (innerAudio) innerAudio.stop()
    if (this.unregisterScenicAudio) globalVoice.stopAll()
  },
  formatDuration(seconds) {
    const mins = Math.floor(seconds / 60)
    const secs = Math.floor(seconds % 60)
    return `${mins}:${secs.toString().padStart(2, '0')}`
  },
  async playGuideAudio() {
    if (globalVoice.isMuted()) return
    if (!innerAudio) {
      wx.showToast({ title: '当前设备暂无法播放讲解', icon: 'none' })
      return
    }
    if (!globalVoice.claim('scenic-detail-voice', globalVoice.PRIORITIES.USER_ACTION)) return
    const requestToken = ++scenicPlaybackToken
    if (this.data.isPlaying) {
      innerAudio.stop()
      digitalHuman.setStatus('idle', { source: 'spot-guide' })
      this.setData({ isPlaying: false })
      return
    }
    
    const { scenic } = this.data
    this._spotFallbackUsed = false
    this.setData({ isPlaying: true, audioProgress: 0 })
    digitalHuman.setStatus('thinking', { source: 'spot-guide' })

    const playBundledFallback = () => {
      if (requestToken !== scenicPlaybackToken || !globalVoice.isOwner('scenic-detail-voice')) return false
      if (!scenic.audioFile) return false
      clearAudioEventListeners()
      innerAudio.src = scenic.audioFile
      innerAudio.onPlay(() => digitalHuman.setStatus('speaking', { source: 'fixed-edge-tts' }))
      innerAudio.onEnded(() => {
        digitalHuman.setStatus('success', { source: 'fixed-edge-tts' })
        this.setData({ isPlaying: false, audioProgress: 0 })
      })
      innerAudio.onError(() => {
        digitalHuman.setStatus('error', { source: 'fixed-edge-tts' })
        this.setData({ isPlaying: false })
      })
      innerAudio.play()
      return true
    }
    
    try {
      const state = store.getState()
      const assistantSettings = state.assistantSettings || {}
      const result = await synthesizeSpeech({
        text: scenic.audioScript || scenic.intro,
        voice: assistantSettings.ttsVoice || 'zh-CN-XiaoxiaoNeural',
        provider: assistantSettings.ttsProvider || 'siliconflow-tts',
        speed: assistantSettings.ttsSpeed || 1,
        volume: assistantSettings.ttsVolume || 1
      })
      if (requestToken !== scenicPlaybackToken || globalVoice.isMuted() || !globalVoice.isOwner('scenic-detail-voice')) {
        this.setData({ isPlaying: false })
        return
      }
      
      if (!result) {
        if (!playBundledFallback()) {
          wx.showToast({ title: '语音生成失败', icon: 'none' })
          this.setData({ isPlaying: false })
        }
        return
      }
      
      const setupAudioEvents = () => {
        clearAudioEventListeners()
        innerAudio.onTimeUpdate(() => {
          const current = Math.floor(innerAudio.currentTime)
          const duration = Math.floor(innerAudio.duration) || 180
          this.setData({
            audioProgress: (current / duration) * 100,
            audioCurrentTime: this.formatDuration(current),
            audioTotalTime: this.formatDuration(duration)
          })
        })
        innerAudio.onEnded(() => {
          digitalHuman.setStatus('success', { source: 'spot-guide' })
          this.setData({ isPlaying: false, audioProgress: 0 })
          journeyOrchestrator.record('spot_completed', { spotId: scenic.id, spotName: scenic.name, villageId: scenic.villageId, feature: 'guide' })
        })
        innerAudio.onError(() => {
          if (!this._spotFallbackUsed && playBundledFallback()) {
            this._spotFallbackUsed = true
            return
          }
          digitalHuman.setStatus('error', { source: 'spot-guide' })
          this.setData({ isPlaying: false })
        })
        innerAudio.onPlay(() => digitalHuman.setStatus('speaking', { source: 'spot-guide' }))
        innerAudio.play()
        store.addGuideHistory({
          spotId: scenic.id,
          spotName: scenic.name,
          villageName: scenic.villageName,
          script: scenic.audioScript
        })
      }
      
      // 优先使用在线音频，其次读取云端音频文件
      const scenicAudioSource = result.audioUrl || result.fileID || ''
      if (scenicAudioSource) {
        downloadAudioSource(scenicAudioSource, result.fileID).then((filePath) => {
          if (requestToken !== scenicPlaybackToken || !globalVoice.isOwner('scenic-detail-voice')) return
          innerAudio.src = filePath
          setupAudioEvents()
        }).catch(() => {
          if (requestToken !== scenicPlaybackToken || !globalVoice.isOwner('scenic-detail-voice')) return
          if (!playBundledFallback()) {
            digitalHuman.setStatus('error', { source: 'spot-guide' })
            wx.showToast({ title: '音频下载失败', icon: 'none' })
            this.setData({ isPlaying: false })
          }
        })
      } else if (result.audioBase64) {
        const fs = wx.getFileSystemManager()
        const filePath = `${wx.env.USER_DATA_PATH}/jingyusuixing-spot-tts-${Date.now()}.mp3`
        fs.writeFile({
          filePath,
          data: result.audioBase64,
          encoding: 'base64',
          success: () => {
            if (requestToken !== scenicPlaybackToken || !globalVoice.isOwner('scenic-detail-voice')) return
            innerAudio.src = filePath
            setupAudioEvents()
          },
          fail: () => {
            if (!playBundledFallback()) {
              wx.showToast({ title: '音频保存失败', icon: 'none' })
              digitalHuman.setStatus('error', { source: 'spot-guide' })
              this.setData({ isPlaying: false })
            }
          }
        })
      } else {
      wx.showToast({ title: '语音生成失败', icon: 'none' })
      digitalHuman.setStatus('error', { source: 'spot-guide' })
        this.setData({ isPlaying: false })
      }
    } catch (error) {
      console.warn('Play guide audio failed:', error)
      if (!playBundledFallback()) {
        wx.showToast({ title: '播放失败', icon: 'none' })
        digitalHuman.setStatus('error', { source: 'spot-guide' })
        this.setData({ isPlaying: false })
      }
    }
  },
  goRelated(event) {
    const { id } = event.currentTarget.dataset
    wx.navigateTo({
      url: `/pages/scenic-detail/index?id=${id}`
    })
  },
  handleNearbyMarkerTap(event) {
    const markerId = Number(event && event.detail ? event.detail.markerId : NaN)
    if (!Number.isFinite(markerId) || markerId === 0) return
    const spotId = (this.nearbySpotMap || {})[markerId]
    if (!spotId) return
    wx.navigateTo({ url: `/pages/scenic-detail/index?id=${spotId}` })
  },
  doTask() {
    const state = store.getState()
    wx.navigateTo({ url: `/pages/task-detail/index?id=${state.activePackageId || 'ls-package-visitor'}` })
  },
  goNextSpot() {
    const { allSpots, currentSpotIndex } = this.data
    const nextIndex = currentSpotIndex + 1
    if (nextIndex >= allSpots.length) {
      wx.showToast({ title: '已经是最后一站了', icon: 'none' })
      return
    }
    const next = allSpots[nextIndex]
    wx.navigateTo({ url: `/pages/scenic-detail/index?id=${next.id}` })
  },
  previewGallery(event) {
    const current = event.currentTarget.dataset.src
    wx.previewImage({
      current,
      urls: this.data.galleryPreviewUrls.length ? this.data.galleryPreviewUrls : this.data.gallery
    })
  },
  onPageScroll(e) {
    const showBackTop = e.scrollTop > 600
    if (showBackTop !== this.data.showBackTop) {
      this.setData({ showBackTop })
    }
  },
  scrollToTop() {
    wx.pageScrollTo({ scrollTop: 0, duration: 400 })
  },
  askQuestion(event) {
    const question = event.currentTarget.dataset.question || event.currentTarget.textContent
    openAssistant({ prompt: question, context: { spotId: this.data.scenic.id, entry: 'place-detail' } })
  }
})

function buildEvidenceChain(scenic) {
  const items = []
  let filled = 0
  const total = 5

  if (scenic.coverImage) {
    items.push({ label: '实景照片', value: '已采集', icon: '📷' })
    filled++
  }
  if (scenic.videoUrl) {
    items.push({ label: '实景视频', value: '已采集', icon: '📹' })
    filled++
  } else if (scenic.videoSlides && scenic.videoSlides.length) {
    items.push({ label: '点位影像', value: scenic.videoSlides.length + '张图片', icon: '📹' })
    filled++
  }
  if (scenic.coordinateLabel || (typeof scenic.latitude === 'number' && typeof scenic.longitude === 'number')) {
    items.push({
      label: '真实坐标',
      value: scenic.coordinateLabel || formatCoordinateLabel(scenic.latitude, scenic.longitude),
      icon: '📍'
    })
    filled++
  }
  if (scenic.storyValue || scenic.intro) {
    items.push({ label: '文化说明', value: (scenic.storyValue || scenic.intro).substring(0, 20) + '...', icon: '📖' })
    filled++
  }
  if (scenic.serviceGuide && scenic.serviceGuide.length) {
    items.push({ label: '服务信息', value: scenic.serviceGuide.length + '条', icon: '💡' })
    filled++
  }

  if (scenic.address) {
    items.push({ label: '地址', value: scenic.address })
  } else if (scenic.structured && scenic.structured.address) {
    items.push({ label: '地址', value: scenic.structured.address })
  }
  if (scenic.mediaSource || scenic.mediaUpdatedAt) {
    items.push({ label: '图片更新', value: `${scenic.mediaSource || '景区资料'} · ${scenic.mediaUpdatedAt || '近期整理'}` })
  }
  if (scenic.bestVisitTime) {
    items.push({ label: '适合时段', value: scenic.bestVisitTime })
  }
  if (scenic.sourceUrl) {
    items.push({ label: '了解更多', value: scenic.sourceUrl })
  }

  return { items: items, completeness: { filled: filled, total: total, percent: Math.round(filled / total * 100) } }
}

function buildNearbyMarkers(currentSpot, allSpots) {
  const nearby = allSpots
    .filter(function (spot) {
      return spot.id !== currentSpot.id &&
        typeof spot.latitude === 'number' &&
        typeof spot.longitude === 'number'
    })
    .map(function (spot) {
      return { ...spot, distanceMeters: getDistanceMeters(currentSpot, spot) }
    })
    .sort(function (a, b) { return a.distanceMeters - b.distanceMeters })
    .slice(0, 4)
  const spotMap = {}
  const markers = []
  if (typeof currentSpot.latitude === 'number' && typeof currentSpot.longitude === 'number') {
    markers.push({
      id: 0,
      latitude: currentSpot.latitude,
      longitude: currentSpot.longitude,
      iconPath: getMapTheme(currentSpot).iconPath,
      width: 38,
      height: 45,
      callout: {
        content: currentSpot.name + '（当前）',
        display: 'ALWAYS',
        color: '#fff8ef',
        bgColor: '#1686d9',
        borderRadius: 8,
        padding: 6
      }
    })
  }
  nearby.forEach(function (spot, index) {
    spotMap[index + 1] = spot.id
    markers.push({
      id: index + 1,
      latitude: spot.latitude,
      longitude: spot.longitude,
      iconPath: getMapTheme(spot).iconPath,
      width: 30,
      height: 36,
      callout: {
        content: spot.name + ' · ' + formatDistance(spot.distanceMeters),
        display: 'BYCLICK',
        color: '#2f241f',
        bgColor: '#fff8ef',
        borderRadius: 8,
        padding: 4
      }
    })
  })
  return { markers: markers, spotMap: spotMap, nearby: nearby }
}
