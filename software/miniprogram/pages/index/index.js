const { createAudioContext, isStudioPreview, supportsNativeMap, cloud: weChatCloud } = require('../../utils/finclip-platform')
const { synthesizeSpeech, config } = require('../../utils/assistant-client')
const store = require('../../utils/runtime-store')
const { getDefaultVillage, getVillageById, getVillageSpots, getRouteSpots, getVillageStoryLines, getRoleRouteId, getRoleTaskId, getScenicManifest, getVillageGeoZone } = require('../../utils/village-registry')
const { themeToStyleString, getRoleGreeting } = require('../../utils/theme')
const { normalizeAudioExt, writeAudioFile, removeAudioFile, downloadAudioSource } = require('../../utils/audio')
const { openAssistant: openAssistantTab } = require('../../utils/navigation')
const digitalHuman = require('../../utils/digital-human-runtime')
const globalVoice = require('../../utils/global-voice')
const { getMapTheme } = require('../../utils/map-theme')
const { buildScenicMapModel, markerForPoi } = require('../../utils/scenic-map-model')
const { normalizePoi } = require('../../utils/poi-taxonomy')
const { resolveVoice } = require('../../utils/voice-policy')
const { getWeather, getStoredWeather, decorateWeather, getWeatherHistory } = require('../../utils/weather-service')
const { village: lingshanVillage } = require('../../utils/lingshan-content')
const LocationTrigger = require('../../utils/location-trigger')
const { positionCaption } = require('../../utils/location-service')
const { searchPlaces } = require('../../utils/place-service')
const journeyOrchestrator = require('../../utils/journey-orchestrator')
const { normalizeMapRegion } = require('../../utils/map-viewport')

const defaultVillage = getDefaultVillage()

const homeRoleOptions = [
  { id: 'visitor', label: '普通游客', desc: '轻松看景和听讲解' },
  { id: 'student', label: '研学学生', desc: '带着观察任务游览' },
  { id: 'party', label: '主题团队', desc: '适合团队参访和文化学习' },
  { id: 'team', label: '实践队', desc: '适合实地走访和调研记录' },
  { id: 'senior', label: '长辈模式', desc: '放慢节奏，轻松游览' }
]

const assistantSettingDefaults = {
  ttsVoice: 'standard-female',
  ttsProvider: 'siliconflow-tts',
  ttsBlockedReason: '',
  homeWelcomeEnabled: true,
  ttsSpeed: 1,
  ttsVolume: 1
}

function getAssistantSettings(state) {
  return {
    ...assistantSettingDefaults,
    ...(state && state.assistantSettings ? state.assistantSettings : {})
  }
}

let homeAudio = null
let currentHomeAudioFile = ''
let homeWelcomePlayed = false
let homeWelcomeLastRole = ''
let pendingHomePlayTimer = null
let homePlaybackToken = 0
let homeWeatherTimer = null
let homeWelcomeTimer = null
let homeWeatherRequestAt = 0
let homeAudioFallbackSource = ''
let homeAudioFallbackAttempted = false
let homeRenderVersion = 0

async function playAudioSource(audioContext, source, fileID = '') {
  if (!audioContext || !source) return
  audioContext.stop()
  audioContext.autoplay = false
  audioContext.startTime = 0
  audioContext.obeyMuteSwitch = false
  const token = ++homePlaybackToken
  const filePath = await downloadAudioSource(source, fileID)
  if (token !== homePlaybackToken) return
  if (pendingHomePlayTimer) clearTimeout(pendingHomePlayTimer)
  let started = false
  const startPlayback = () => {
    if (started || token !== homePlaybackToken) return
    started = true
    if (pendingHomePlayTimer) clearTimeout(pendingHomePlayTimer)
    pendingHomePlayTimer = null
    if (typeof audioContext.offCanplay === 'function') audioContext.offCanplay(startPlayback)
    audioContext.play()
  }
  // FinClip may need time to index a freshly written local file. Prefer the
  // native readiness event and retain a bounded fallback for runtimes without it.
  if (typeof audioContext.onCanplay === 'function') {
    audioContext.onCanplay(startPlayback)
  }
  audioContext.src = filePath
  pendingHomePlayTimer = setTimeout(startPlayback, 150)
}

Page({
  data: {
    nativeMap: supportsNativeMap(),
    currentRoleName: '普通游客',
    selectedRoleId: 'visitor',
    homeRoleOptions,
    routeOptions: [],
    selectedRouteId: 'ls-route-classic',
    selectedRouteName: '灵山经典必游线',
    selectedRouteDuration: '',
    guideStarted: false,
    resumeSpotName: '',
    currentVillageName: '',
    themeStyle: '',
    mapCenter: { latitude: 31.4172, longitude: 120.0925 },
    mapScale: 15,
    mapMarkers: [],
    mapPolyline: [],
    planPanel: '',
    draftRoleId: '',
    draftRoleName: '',
    draftRouteId: '',
    draftRouteName: '',
    weatherLoading: false,
    weather: null,
    weatherHistory: [],
    weatherDetailOpen: false,
    weatherUnavailable: false,
    featuredVillage: defaultVillage,
    mapLegend: [],
    mapHighlights: [],
    mapBoundaryStatus: 'estimated',
    nearbyRecommendations: [],
    journeyModel: null,
    locationModeText: '景区导览图',
    recommendedLocationEnabled: false
  },
  onLoad() {
    homeAudio = createAudioContext()
    if (homeAudio) {
      homeAudio.autoplay = false
      homeAudio.obeyMuteSwitch = false
      homeAudio.onPlay(() => digitalHuman.setStatus('speaking', { source: 'home-welcome' }))
      homeAudio.onEnded(() => {
        digitalHuman.setStatus('idle', { source: 'home-welcome' })
        globalVoice.release('home-voice')
      })
      homeAudio.onStop(() => digitalHuman.setStatus('idle', { source: 'home-welcome' }))
      homeAudio.onError((error) => {
        console.warn('Home audio playback failed:', error)
        digitalHuman.setStatus('error', { source: 'home-welcome' })
        removeAudioFile(currentHomeAudioFile)
        currentHomeAudioFile = ''
        if (homeAudioFallbackSource && !homeAudioFallbackAttempted && globalVoice.isOwner('home-voice')) {
          homeAudioFallbackAttempted = true
          playAudioSource(homeAudio, homeAudioFallbackSource).catch(() => {
            globalVoice.release('home-voice')
          })
          return
        }
        globalVoice.release('home-voice')
      })
    }
    this.unregisterHomeAudio = globalVoice.registerStopper(() => {
      homePlaybackToken += 1
      if (pendingHomePlayTimer) clearTimeout(pendingHomePlayTimer)
      pendingHomePlayTimer = null
      if (homeAudio) homeAudio.stop()
      removeAudioFile(currentHomeAudioFile)
      currentHomeAudioFile = ''
    })
    this.unregisterHomeController = globalVoice.registerController('home-voice', () => {
      homePlaybackToken += 1
      if (pendingHomePlayTimer) clearTimeout(pendingHomePlayTimer)
      pendingHomePlayTimer = null
      if (homeAudio) homeAudio.stop()
    })
  },
  onShow() {
    const tabBar = this.getTabBar && this.getTabBar()
    if (tabBar && tabBar.updateSelected) {
      tabBar.updateSelected('/pages/index/index')
    }
    this.refreshHomeState()
    if (this.homeLocationEnabled) this.startHomeLocation()
    if (homeWeatherTimer) clearTimeout(homeWeatherTimer)
    homeWeatherTimer = setTimeout(() => {
      homeWeatherTimer = null
      this.loadWeather()
    }, 180)
  },
  onHide() {
    this.homeWatcher?.stop()
    this.setData({ livePosition: null })
    homeRenderVersion += 1
    if (homeWeatherTimer) {
      clearTimeout(homeWeatherTimer)
      homeWeatherTimer = null
    }
    if (homeWelcomeTimer) {
      clearTimeout(homeWelcomeTimer)
      homeWelcomeTimer = null
    }
    if (this.data.planPanel) this.closeGuidePlan()
    homePlaybackToken += 1
    if (pendingHomePlayTimer) clearTimeout(pendingHomePlayTimer)
    pendingHomePlayTimer = null
    if (homeAudio) homeAudio.stop()
    globalVoice.stopAll()
  },
  loadWeather(force = false) {
    if (this.data.weatherLoading) return
    if (!force && Date.now() - homeWeatherRequestAt < 30000) return
    const center = this.data.mapCenter || { latitude: 31.4172, longitude: 120.0925 }
    homeWeatherRequestAt = Date.now()
    const cached = getStoredWeather(center.latitude, center.longitude)
    this.setData({
      weather: cached ? decorateWeather(cached) : this.data.weather,
      weatherHistory: cached ? getWeatherHistory() : this.data.weatherHistory,
      weatherLoading: true,
      weatherUnavailable: false
    })
    getWeather({ latitude: center.latitude, longitude: center.longitude, force })
      .then((weather) => {
        const decorated = decorateWeather(weather)
        this.setData({
          weather: decorated,
          weatherHistory: getWeatherHistory(),
          weatherUnavailable: false
        })
      })
      .catch(() => this.setData({ weatherUnavailable: true }))
      .finally(() => this.setData({ weatherLoading: false }))
  },
  refreshWeather() { this.loadWeather(true) },
  openWeatherDetail() {
    this.setData({ weatherDetailOpen: true })
  },
  closeWeatherDetail() {
    this.setData({ weatherDetailOpen: false })
  },
  stopWeatherModalTap() {},
  askWeatherAdvice() {
    const weather = this.data.weather
    const prompt = weather
      ? `当前${weather.city || '景区'}天气为${weather.weather}，${weather.temperature}摄氏度。请结合天气为我推荐灵山游览路线和随身物品。`
      : '请根据今天的天气情况，告诉我游览灵山应该带伞、太阳镜还是防晒用品，并推荐室内外路线。'
    openAssistantTab({ prompt, context: { entry: 'home-weather' } })
  },
  onPullDownRefresh() {
    homeWelcomePlayed = false
    this.refreshHomeState()
    wx.stopPullDownRefresh()
  },
  onUnload() {
    this.homeWatcher?.stop()
    this.setData({ livePosition: null })
    homeRenderVersion += 1
    if (homeWeatherTimer) {
      clearTimeout(homeWeatherTimer)
      homeWeatherTimer = null
    }
    if (homeWelcomeTimer) {
      clearTimeout(homeWelcomeTimer)
      homeWelcomeTimer = null
    }
    homePlaybackToken += 1
    if (pendingHomePlayTimer) clearTimeout(pendingHomePlayTimer)
    pendingHomePlayTimer = null
    if (homeAudio) {
      homeAudio.destroy()
      homeAudio = null
    }
    if (this.unregisterHomeAudio) this.unregisterHomeAudio()
    if (this.unregisterHomeController) this.unregisterHomeController()
    removeAudioFile(currentHomeAudioFile)
    currentHomeAudioFile = ''
  },
  refreshHomeState() {
    const renderVersion = ++homeRenderVersion
    let state = store.getState()
    const initialVillage = getVillageById(state.selectedVillageId) || defaultVillage
    const selectedRole = state.selectedRole || 'visitor'
    const selectedVillageId = state.selectedVillageId || (initialVillage && initialVillage.id) || 'wuxi-lingshan-scenic-area'
    const selectedVillageName = state.selectedVillageName || (initialVillage && initialVillage.name) || '无锡灵山圣境'
    const routeOptions = getVillageStoryLines(selectedVillageId)
    const recommendedRouteId = getRoleRouteId(selectedRole, selectedVillageId) || 'ls-route-classic'
    const selectedRoute = routeOptions.find((item) => item.id === state.activeRouteId)
      || routeOptions.find((item) => item.id === recommendedRouteId)
      || routeOptions[0]
    const selectedRouteId = selectedRoute ? selectedRoute.id : 'ls-route-classic'
    const recommendedPackageId = getRoleTaskId(selectedRole, selectedVillageId) || 'ls-package-visitor'
    const selectedPackageId = /^ls-package-/.test(String(state.activePackageId || '')) ? state.activePackageId : recommendedPackageId
    if (!state.selectedRole || !state.selectedVillageId || !state.selectedVillageName || state.activeRouteId !== selectedRouteId || state.activePackageId !== selectedPackageId) {
      state = store.saveState({ ...state, selectedRole, selectedVillageId, selectedVillageName, activeRouteId: selectedRouteId, activePackageId: selectedPackageId })
    }
    const roleOption = homeRoleOptions.find((item) => item.id === selectedRole) || homeRoleOptions[0]
    const currentVillageName = state.selectedVillageName || selectedVillageName
    const featuredVillage = getVillageById(selectedVillageId) || defaultVillage
    const themeStyle = themeToStyleString(selectedRole)
    const scenicZone = getVillageGeoZone(selectedVillageId)
    const routeSpots = getRouteSpots(selectedRouteId)
    const spotsByPoiId = new Map(routeSpots.map((spot, index) => [normalizePoi(spot).id, { spot, index }]))

    const flow = state.journeyFlow || {}
    const guideStarted = Boolean(state.homeGuideStarted && flow.stage !== 'completed')
    const recentStop = guideStarted && (flow.events || []).find(({ payload = {} }) => (
      payload.routeId === selectedRouteId && routeSpots.some((spot) => spot.id === payload.spotId)
    ))
    const resumeSpot = recentStop && routeSpots.find((spot) => spot.id === recentStop.payload.spotId)
    const journeyModel = state.homeGuideStarted ? journeyOrchestrator.getHomeModel() : null
    this.resumeSpotId = resumeSpot ? resumeSpot.id : ''
    this.setData({
      currentRoleName: roleOption.label,
      featuredVillage,
      selectedRoleId: roleOption.id,
      routeOptions,
      selectedRouteId,
      selectedRouteName: selectedRoute ? selectedRoute.name : '灵山经典必游线',
      selectedRouteDuration: selectedRoute ? selectedRoute.duration : '',
      guideStarted,
      resumeSpotName: resumeSpot ? resumeSpot.name : '',
      recommendedLocationEnabled: false,
      locationModeText: this.data.livePosition ? positionCaption(this.data.livePosition) : '景区导览图',
      currentVillageName,
      themeStyle,
      mapCenter: this.data.livePosition || (scenicZone && scenicZone.center) || { latitude: 31.4172, longitude: 120.0925 },
      mapMarkers: [],
      mapPolyline: [],
      mapLegend: [],
      mapBoundaryStatus: 'estimated',
      nearbyRecommendations: [],
      journeyModel
    }, () => {
      // Paint the route card first. Map normalization is deliberately deferred
      // so a large or slow route cannot hold the first screen in a pending state.
      setTimeout(() => {
        if (renderVersion !== homeRenderVersion) return
        const mapModel = buildScenicMapModel({
          manifest: getScenicManifest(selectedVillageId),
          pois: routeSpots,
          route: [],
          userLocation: null,
          themeResolver: getMapTheme
        })
        const mapPoiById = new Map(mapModel.pois.concat(mapModel.layers.current || []).map((poi) => [normalizePoi(poi).id, poi]))
        const routeIndexByPoiId = new Map(routeSpots.map((spot, index) => [normalizePoi(spot).id, index + 1]))
        const mapMarkers = mapModel.markers.concat(mapModel.layers.current.map((poi, index) => markerForPoi(poi, index, getMapTheme(poi)))).map((marker) => ({
          ...marker,
          routeIndex: routeIndexByPoiId.get(marker.poiId) || 0
        }))
        this.homeMapMarkerSpots = mapMarkers.reduce((result, marker) => {
          const poi = mapPoiById.get(marker.poiId)
          result[marker.id] = {
            spot: spotsByPoiId.get(marker.poiId)?.spot || (poi && poi.id ? poi : null),
            category: poi && poi.category === 'current' ? 'current' : (poi && ['attraction', 'culture', 'viewpoint'].includes(poi.category) ? 'scenic' : 'service')
          }
          return result
        }, {})
        this.setData({
          mapMarkers,
          mapPolyline: [],
          mapRouteStatus: '正在获取步行路线…',
          mapLegend: mapModel.legend.slice(0, 3),
          mapBoundaryStatus: mapModel.boundaryStatus,
          nearbyRecommendations: searchPlaces({ villageId: featuredVillage && featuredVillage.id, limit: 6 }).slice(0, 3).map((item) => ({
            ...item,
            coverImage: item.image,
            name: item.title,
            ratingText: item.reviewCount ? `★ ${Number(item.rating || 0).toFixed(1)} · ${item.reviewCount}条评价` : '暂无评分'
          }))
        })
        this.loadHomeWalkingRoute(routeSpots, renderVersion)
      }, 0)
      // Let the first layout paint before starting remote audio synthesis.
      if (homeWelcomeTimer) clearTimeout(homeWelcomeTimer)
      homeWelcomeTimer = setTimeout(() => {
        homeWelcomeTimer = null
        this.maybePlayWelcome()
      }, 320)
    })
  },
  async maybePlayWelcome() {
    if (isStudioPreview()) return
    const _curRole = store.getState().selectedRole || 'visitor'
    if (homeWelcomePlayed && homeWelcomeLastRole === _curRole) return
    const state = store.getState()
    const assistantSettings = getAssistantSettings(state)
    if (globalVoice.isMuted() || !assistantSettings.homeWelcomeEnabled || assistantSettings.ttsBlockedReason) return
    if (!globalVoice.claim('home-voice', globalVoice.PRIORITIES.HOME_WELCOME)) return
    const claimVersion = globalVoice.getClaimVersion()
    homeWelcomePlayed = true
    homeWelcomeLastRole = store.getState().selectedRole || 'visitor'
    const selectedRole = state.selectedRole || 'visitor'
    const villageName = state.selectedVillageName || (defaultVillage && defaultVillage.name) || '无锡灵山圣境'
    homeAudioFallbackSource = villageName === lingshanVillage.name ? '/assets/audio/lingshan/welcome.mp3' : ''
    homeAudioFallbackAttempted = false
    const greetingData = getRoleGreeting(selectedRole, villageName)
    try {
      const result = await synthesizeSpeech({
        text: greetingData.ttsText,
        voice: resolveVoice(greetingData.ttsText, assistantSettings),
        provider: assistantSettings.ttsProvider,
        speed: assistantSettings.ttsSpeed,
        volume: assistantSettings.ttsVolume
      })
      if (globalVoice.isMuted() || !globalVoice.isCurrent('home-voice', claimVersion)) return
      if (!result) return
      if (result.audioBase64) {
        const filePath = await writeAudioFile(result.audioBase64, result.ext, 'jingyisuixing-home-tts-')
        if (globalVoice.isMuted() || !globalVoice.isCurrent('home-voice', claimVersion)) {
          removeAudioFile(filePath)
          return
        }
        if (currentHomeAudioFile && currentHomeAudioFile !== filePath) {
          removeAudioFile(currentHomeAudioFile)
        }
        currentHomeAudioFile = filePath
        await playAudioSource(homeAudio, filePath)
      } else {
        const homeAudioSource = result.audioUrl || result.fileID || ''
        if (!homeAudioSource || globalVoice.isMuted() || !globalVoice.isCurrent('home-voice', claimVersion)) return
        if (currentHomeAudioFile) {
          removeAudioFile(currentHomeAudioFile)
        }
        currentHomeAudioFile = ''
        await playAudioSource(homeAudio, homeAudioSource, result.fileID)
      }
    } catch (error) {
      console.warn('Home welcome speech failed:', error)
      if (villageName === lingshanVillage.name) {
        try {
          if (!globalVoice.isMuted() && globalVoice.isCurrent('home-voice', claimVersion)) {
            await playAudioSource(homeAudio, '/assets/audio/lingshan/welcome.mp3')
          }
        } catch (fallbackError) {
          console.warn('Home bundled speech fallback failed:', fallbackError)
        }
      }
    }
  },
  openGuidePlan() {
    this.setData({
      planPanel: 'summary',
      draftRoleId: this.data.selectedRoleId,
      draftRoleName: this.data.currentRoleName,
      draftRouteId: this.data.selectedRouteId,
      draftRouteName: this.data.selectedRouteName
    })
    if (wx.hideTabBar) wx.hideTabBar({ animation: false, fail() {} })
  },
  goProfile() { wx.switchTab({ url: '/pages/profile/index' }) },
  openAssistant() { openAssistantTab({ prompt: '请结合我当前的位置推荐下一步。', context: { entry: 'home' } }) },
  goDiscover() { wx.switchTab({ url: '/pages/memory/index' }) },
  goRoutes() { wx.navigateTo({ url: '/pages/route-list/index' }) },
  goStepRole() { wx.navigateTo({ url: `/pages/role-select/index?village=${store.getState().selectedVillageId || 'wuxi-lingshan-scenic-area'}` }) },
  openMapSpot(event) {
    const id = event && event.currentTarget && event.currentTarget.dataset && event.currentTarget.dataset.id
    if (!id) return
    const type = event.currentTarget.dataset.type
    wx.navigateTo({ url: type === 'scenic' ? `/pages/scenic-detail/index?id=${encodeURIComponent(id)}` : `/pages/place-detail/index?id=${encodeURIComponent(id)}&source=home` })
  },
  closeGuidePlan() {
    this.setData({ planPanel: '' })
    if (wx.showTabBar) wx.showTabBar({ animation: false, fail() {} })
  },
  stopPlanTap() {},
  blockPlanScroll() {},
  showPlanPanel(event) {
    this.setData({ planPanel: event.currentTarget.dataset.panel })
  },
  selectHomeRole(event) {
    const role = homeRoleOptions.find((item) => item.id === event.currentTarget.dataset.id)
    if (role) this.setData({ draftRoleId: role.id, draftRoleName: role.label, planPanel: 'summary' })
  },
  selectHomeRoute(event) {
    const route = this.data.routeOptions.find((item) => item.id === event.currentTarget.dataset.id)
    if (route) this.setData({ draftRouteId: route.id, draftRouteName: route.name, planPanel: 'summary' })
  },
  applyGuidePlan() {
    if (this.data.planPanel !== 'summary') return
    const state = store.getState()
    const selectedRole = this.data.draftRoleId
    const activeRouteId = this.data.draftRouteId
    if (selectedRole !== state.selectedRole || activeRouteId !== state.activeRouteId) {
      const activePackageId = selectedRole === state.selectedRole
        ? state.activePackageId
        : getRoleTaskId(selectedRole, state.selectedVillageId) || 'ls-package-visitor'
      store.saveState({
        ...state,
        selectedRole,
        activeRouteId,
        activePackageId,
        homeGuidePromptDismissed: true,
        homeGuideStarted: state.homeGuideStarted && activeRouteId === state.activeRouteId
      })
      if (activeRouteId !== state.activeRouteId) {
        journeyOrchestrator.record('route_selected', { routeId: activeRouteId, villageId: state.selectedVillageId }, { sync: false })
      }
      this.refreshHomeState()
    }
    this.closeGuidePlan()
  },
  handleHomeMarkerTap(event) {
    const markerId = Number(event && event.detail ? event.detail.markerId : 0)
    if (!markerId) return
    const target = this.homeMapMarkerSpots && this.homeMapMarkerSpots[markerId]
    if (!target) return
    if (target.category === 'current') return
    if (target.category === 'service' || !target.spot) {
      this.goServices()
      return
    }
    wx.navigateTo({ url: `/pages/scenic-detail/index?id=${target.spot.id}` })
  },
  handleHomeMapRegionChange(event) {
    const detail = event && event.detail ? event.detail : {}
    const region = normalizeMapRegion(detail, { minScale: 14, maxScale: 16 })
    if (!region) return
    this.setData({
      mapCenter: region.center,
      ...(region.scale == null ? {} : { mapScale: region.scale })
    })
  },
  loadHomeWalkingRoute(spots = [], renderVersion = homeRenderVersion) {
    const points = spots.map((spot) => ({ latitude: Number(spot.latitude), longitude: Number(spot.longitude) }))
      .filter((point) => Number.isFinite(point.latitude) && Number.isFinite(point.longitude))
    const setFallback = () => {
      if (renderVersion !== homeRenderVersion) return
      this.setData({ mapPolyline: [], mapRouteStatus: '按景点顺序浏览' })
    }
    if (points.length < 2 || !weChatCloud || typeof weChatCloud.callFunction !== 'function') {
      setFallback()
      return
    }
    weChatCloud.callFunction({
      name: 'integrations',
      data: { action: 'walkingRoute', points },
      success: (response) => {
        if (renderVersion !== homeRenderVersion) return
        const result = response && response.result || {}
        const routePoints = Array.isArray(result.points) ? result.points : []
        if (routePoints.length < 2 || result.partial) {
          setFallback()
          return
        }
        this.setData({
          mapPolyline: [{
            points: routePoints,
            color: '#147BC1',
            borderColor: '#FFFFFF',
            borderWidth: 2,
            width: 7,
            arrowLine: true,
            dottedLine: false
          }],
          mapRouteStatus: '步行路线已就绪'
        })
      },
      fail: setFallback
    })
  },
  startHomeLocation() {
    this.selectComponent?.('#home-atlas')?.follow()
    this.homeLocationEnabled = true
    if (!this.homeWatcher) this.homeWatcher = new LocationTrigger()
    this.setData({ locationModeText: '正在定位…' })
    this.homeWatcher.start({
      deviceOnly: true, positionOnly: true,
      onLocationUpdate: point => {
        if (!Number.isFinite(point.latitude) || !Number.isFinite(point.longitude)) return
        this.setData({ livePosition: point, mapCenter: point, locationModeText: positionCaption(point) })
      },
      onTransition: event => {
        if (event.type === 'error') {
          this.homeLocationEnabled = false
          this.setData({ livePosition: null, locationModeText: event.message })
        }
      }
    })
  },
  openRouteMap(event) {
    const preview = event && event.currentTarget.dataset.preview === 'yes'
    const state = store.getState()
    const villageId = state.selectedVillageId || (defaultVillage && defaultVillage.id) || 'wuxi-lingshan-scenic-area'
    const routeId = state.activeRouteId || 'ls-route-classic'
    const roleId = state.selectedRole || 'visitor'
    const packageId = state.activePackageId || getRoleTaskId(roleId, villageId) || 'ls-package-visitor'
    const targetStop = !preview && this.resumeSpotId ? `&spot=${encodeURIComponent(this.resumeSpotId)}` : ''
    wx.navigateTo({
      url: `/pages/route-detail/index?id=${routeId}&village=${villageId}&role=${roleId}&package=${packageId}${targetStop}&locate=${preview ? 0 : 1}`,
      success: () => {
        if (!preview) store.saveState({ ...store.getState(), homeGuideStarted: true })
      }
    })
  },
  goServices() {
    wx.navigateTo({ url: '/pages/service-hub/index' })
  }
})
