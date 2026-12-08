const { supportsNativeMap } = require('../../utils/finclip-platform')
const { cloud: weChatCloud } = require('../../utils/finclip-platform')
const store = require('../../utils/runtime-store')
const noticeService = require('../../utils/notice-service')
const { buildRouteGalleryGroups, flattenGalleryGroups } = require('../../utils/gallery-groups')
const { decorateRoute, decorateSpot, decoratePackage } = require('../../utils/content-decorators')
const { getDistanceMeters, formatCoordinateLabel, formatDistance } = require('../../utils/geo')
const LocationTrigger = require('../../utils/location-trigger')
const { openAssistant, safeBack } = require('../../utils/navigation')
const { announceScene, stopSceneVoice } = require('../../utils/scene-voice')
const globalVoice = require('../../utils/global-voice')
const digitalHuman = require('../../utils/digital-human-runtime')
const { robotPoses } = require('../../utils/robot-assets')
const { getWeather, getCachedWeather, decorateWeather } = require('../../utils/weather-service')
const { requestLocation, getRecommendedLocation, setRecommendedLocation, disableRecommendedLocation, positionCaption } = require('../../utils/location-service')
const { buildSpotArrivalNarration, buildGuideWeatherNarration } = require('../../utils/guide-narration')
const { getMapTheme, getMapLegend, MAP_TOKENS } = require('../../utils/map-theme')
const { buildScenicMapModel, stableMarkerId } = require('../../utils/scenic-map-model')
const { normalizeMapRegion } = require('../../utils/map-viewport')
const { isServiceFilter, matchesServiceFilter, normalizeServicePoint, visibleRouteLines } = require('../../utils/route-map-layers')
const journeyOrchestrator = require('../../utils/journey-orchestrator')
const {
  getDefaultVillage,
  getVillageById,
  getVillageGuidePlan,
  getVillageGeoZone,
  getScenicManifest,
  getVillageNarrative,
  getVillageSpots,
  getRoleTaskId,
  getTaskPackageById,
  getStoryLineById
} = require('../../utils/village-registry')
const mapFx = require('../../utils/map-transition')

const defaultVillage = getDefaultVillage()
const DEFAULT_VILLAGE_ID = defaultVillage ? defaultVillage.id : ''

const categoryLabels = {
  scenic: '景点',
  history: '历史',
  figure: '非遗',
  culture: '文化',
  service: '服务'
}

function requestGuideLocation({ success, fail }) {
  requestLocation({ success, fail })
}

function isLocationPermissionDenied(error) {
  const message = String((error && error.errMsg) || '')
  return /auth deny|auth denied|authorize no response|permission denied/i.test(message)
}

function formatGuideDistance(distance) {
  const value = Number(distance)
  if (!Number.isFinite(value)) return '等待位置更新'
  return formatDistance(value)
}

function openLocationPermissionSettings() {
  wx.showModal({
    title: '需要位置权限',
    content: '打开位置权限后，才能根据你的位置自动切换导览内容。',
    confirmText: '去设置',
    success: (res) => {
      if (res.confirm && typeof wx.openSetting === 'function') {
        wx.openSetting({})
      }
    }
  })
}

function containsLocation(bounds, location) {
  if (!bounds || !location) return false
  return (
    location.latitude >= bounds.minLatitude
    && location.latitude <= bounds.maxLatitude
    && location.longitude >= bounds.minLongitude
    && location.longitude <= bounds.maxLongitude
  )
}

function inferVillageByLocation(location) {
  const villages = [defaultVillage].filter(Boolean)
  const zones = villages
    .map((item) => getVillageGeoZone(item.id))
    .filter(Boolean)

  const exact = zones.find((item) => containsLocation(item.bounds, location))
  if (exact) {
    return { ...exact, matchType: 'inside' }
  }

  const nearest = zones
    .map((item) => ({
      ...item,
      distance: getDistanceMeters(location, item.center)
    }))
    .sort((a, b) => a.distance - b.distance)[0]

  return nearest ? { ...nearest, matchType: 'nearest' } : null
}

function buildRouteSpots(villageId, plan) {
  const spotMap = Object.fromEntries(getVillageSpots(villageId).map((item) => [item.id, decorateSpot(item)]))
  const seen = new Set()
  const orderedSpots = (plan && plan.route ? plan.route : [])
    .map((step) => spotMap[step.spotId])
    .filter((spot) => {
      if (!spot || seen.has(spot.id)) return false
      seen.add(spot.id)
      return true
    })
  if (orderedSpots.length) return orderedSpots
  return getVillageSpots(villageId).map(decorateSpot)
}

function buildSchematicPoints(mapPoints, routeSpots, zone) {
  const atlasPointMap = Object.fromEntries((mapPoints || []).map((item) => [item.refSpotId, item]))
  const latSpan = Math.max(zone.bounds.maxLatitude - zone.bounds.minLatitude, 0.0001)
  const lngSpan = Math.max(zone.bounds.maxLongitude - zone.bounds.minLongitude, 0.0001)

  return routeSpots.map((spot, index) => {
    const topRatio = (zone.bounds.maxLatitude - spot.latitude) / latSpan
    const leftRatio = (spot.longitude - zone.bounds.minLongitude) / lngSpan
    const atlasPoint = atlasPointMap[spot.id] || {}
    const left = Math.max(10, Math.min(90, Math.round(leftRatio * 70 + 12)))
    const top = Math.max(12, Math.min(84, Math.round(topRatio * 58 + 14)))
    const mapTheme = getMapTheme(spot)

    return {
      id: atlasPoint.id || `spot-point-${index + 1}`,
      refSpotId: spot.id,
      title: spot.name,
      index: index + 1,
      coverImage: spot.coverImage || '',
      duration: spot.duration || '',
      nextAction: spot.nextAction || '',
      summary: spot.storyValue,
      category: atlasPoint.category || 'scenic',
      categoryLabel: categoryLabels[atlasPoint.category || 'scenic'] || '点位',
      left,
      top,
      mapped: Boolean(spot.reference),
      isRouteStop: true,
      isPrimary: index === 0,
      latitude: spot.latitude,
      longitude: spot.longitude,
      address: spot.address || (spot.structured && spot.structured.address) || '',
      sourceTitle: spot.sourceTitle || '',
      sourceUrl: spot.sourceUrl || '',
      bestVisitTime: spot.bestVisitTime || (spot.structured && spot.structured.bestVisitTime) || '',
      coordinateLabel: spot.coordinateLabel || formatCoordinateLabel(spot.latitude, spot.longitude),
      themeLabel: mapTheme.label,
      themeIcon: mapTheme.badge,
      structured: spot.structured || {}
    }
  })
}

function matchesMapFilter(point, filter) {
  if (!point || filter === 'all') return true
  const category = `${point.name || ''}${point.title || ''}${point.type || ''}${point.category || ''}${point.categoryLabel || ''}${point.structured && point.structured.category || ''}`
  if (filter === 'scenic' || filter === 'classic') return /attraction|landmark|大佛|九龙|梵宫|坛城|景点/.test(category)
  if (filter === 'culture') return /culture|寺|梵宫|博览馆|坛城|浮雕|阿育王|塔|文化/.test(category)
  if (filter === 'service') return /service|toilet|parking|food|visitor|休息|卫生间|停车|餐饮|服务/.test(category)
  if (filter === 'safety') return /medical|first_aid|emergency|医疗|急救/.test(category)
  if (filter === 'family') return /九龙|弥勒|佛掌|梵宫|坛城/.test(category)
  if (filter === 'senior') return /九龙|博览馆|梵宫|弥勒|照壁/.test(category)
  return true
}

function buildMapMarkers(spots = [], filter = 'all') {
  return spots.filter((spot) => (spot.isServicePoint || spot.mapped) && matchesMapFilter(spot, filter)).map((spot) => {
    const routeIndex = Math.max(0, spots.findIndex((item) => item.id === spot.id))
    const theme = getMapTheme(spot)
    const name = spot.name || spot.title || '导览点位'
    if (spot.isServicePoint) {
      return {
        id: stableMarkerId({ id: spot.id, category: spot.category || 'service', name }),
        poiId: spot.id,
        title: name,
        latitude: spot.latitude,
        longitude: spot.longitude,
        iconPath: theme.iconPath,
        width: 34,
        height: 40,
        alpha: 1,
        callout: {
          content: `${theme.shortLabel || name}${spot.address ? `\n${spot.address}` : ''}`,
          display: 'BYCLICK',
          color: '#07538C',
          bgColor: '#FFFFFF',
          borderRadius: 10,
          padding: 8,
          fontSize: 12
        }
      }
    }
    const marker = {
      id: stableMarkerId({ id: spot.id, category: spot.category || 'attraction', name }),
      poiId: spot.id,
      title: name,
      routeIndex: spot.index || routeIndex + 1,
      latitude: spot.latitude,
      longitude: spot.longitude,
      iconPath: theme.iconPath,
      width: routeIndex === 0 ? 38 : 32,
      height: routeIndex === 0 ? 45 : 38,
      alpha: 1,
      callout: {
        content: routeIndex === 0
          ? `起点 · ${theme.shortLabel || name}`
          : `第 ${routeIndex + 1} 站 · ${theme.shortLabel || name}`,
        display: 'BYCLICK',
        color: '#07538C',
        bgColor: '#FFFFFF',
        borderRadius: 10,
        padding: 8,
        fontSize: 12
      }
    }
    if (routeIndex === 0) {
      marker.label = {
        content: `${theme.symbol || '●'} ${theme.shortLabel || name}`,
        color: '#07538C',
        bgColor: '#FFFFFF',
        borderColor: '#A9D5EE',
        borderWidth: 1,
        borderRadius: 8,
        padding: 5,
        anchorX: 0,
        anchorY: -28,
        fontSize: 11
      }
    }
    return marker
  })
}

function markRouteState(markers = [], currentIndex = 0) {
  return markers.map((marker, index) => ({
    ...marker,
    alpha: index < currentIndex ? 0.48 : 1,
    ...(marker.label ? {
      label: {
        ...marker.label,
        borderColor: index === currentIndex ? '#147BC1' : (index < currentIndex ? '#B7D9EB' : '#D7E6F0'),
        bgColor: index === currentIndex ? '#EAF6FD' : '#FFFFFF'
      }
    } : {})
  }))
}

Page({
  data: {
    nativeMap: supportsNativeMap(),
    atlasFocus: '',
    previewStop: null,
    route: null,
    activePackage: null,
    currentVillageId: '',
    currentVillageName: defaultVillage ? defaultVillage.name : '',
    currentVillage: null,
    spots: [],
    routeGuide: [],
    displayMapPoints: [],
    allDisplayMapPoints: [],
    activeMapFilter: 'all',
    immersiveMode: true,
    guideVoiceEnabled: true,
    guideAutoBroadcast: true,
    guideVoiceText: '小景会结合路线和当前位置持续讲解',
    guideVoiceStatusTitle: '导览中',
    guideRobotImage: robotPoses.guide,
    routeDistanceTotal: '路线距离计算中',
    mapFilterOptions: [
      { id: 'all', label: '全程', icon: '◎' },
      { id: 'scenic', label: '核心景点', icon: '★' },
      { id: 'culture', label: '文化空间', icon: '文' },
      { id: 'service', label: '便民服务', icon: '服' },
      { id: 'safety', label: '医疗急救', icon: '+' }
    ],
    focusedMapPoint: null,
    galleryGroups: [],
    galleryPreviewUrls: [],
    mapLatitude: defaultVillage ? getVillageGeoZone(defaultVillage.id).center.latitude : 31.4172,
    mapLongitude: defaultVillage ? getVillageGeoZone(defaultVillage.id).center.longitude : 120.0925,
    // 景区全景级别：最大化地图时至少覆盖整个景区，不退到全国级视野。
    mapScale: 14,
    mapMarkers: [],
    mapPolygons: [],
    mapBoundaryStatus: 'estimated',
    mapPolylines: [],
    servicePoints: [],
    mapLayerNotice: '',
    offRouteView: false,
    mapRouteStatus: '正在规划步行路线…',
    recommendedLocationEnabled: false,
    recommendedLocationSpotName: '',
    recommendedMapMarker: null,
    currentGuideSpot: null,
    nextGuideSpot: null,
    currentGuideDistance: '等待位置更新',
    routeProgressText: '0 / 0',
    routeProgressPercent: 0,
    externalMapPlace: null,
    externalMapMarker: null,
    visualTags: [],
    cultureCards: [],
    historyFigures: [],
    routeMoments: [],
    routeSegments: [],
    mapLegend: [
      ...getMapLegend(['attraction', 'culture', 'entrance_exit', 'toilet', 'parking', 'first_aid', 'waterbody', 'bridge'])
    ],
    mapZones: [
      { id: 'entrance', label: '入口文化区', tone: 'blue' },
      { id: 'performance', label: '九龙演艺区', tone: 'gold' },
      { id: 'buddha', label: '大佛礼佛区', tone: 'violet' },
      { id: 'culture', label: '梵宫文化区', tone: 'green' }
    ],
    locationStatus: defaultVillage ? `当前展示 ${defaultVillage.name} 的路线和点位` : '当前展示路线和点位',
    locatedVillageName: defaultVillage ? defaultVillage.name : '',
    explicitVillageLocked: false,
    autoTriggerEnabled: true,
    schematicLocationEnabled: false,
    weather: null,
    weatherUnavailable: false
  },
  locationTrigger: null,
  isAutoPlaying: false,
  autoNavigateTimer: null,
  autoPlayingResetTimer: null,
  onLoad(options) {
    if (getRecommendedLocation()) disableRecommendedLocation()
    this.setData({ schematicLocationEnabled: options.locate === '1' })
    const villageId = options.village || DEFAULT_VILLAGE_ID
    const route = decorateRoute(getStoryLineById(options.id, villageId))
    const state = store.getState()
    const assistantSettings = state.assistantSettings || {}
    const guideMapHandoff = state.guideMapHandoff && state.guideMapHandoff.place ? state.guideMapHandoff : null
    this.pendingFocusSpotId = options.spot || ''
    this.pendingExternalMapPlace = guideMapHandoff ? guideMapHandoff.place : null
    const packageId = options.package || state.activePackageId || getRoleTaskId(state.selectedRole || 'visitor', villageId) || 'package-1'
    const activePackage = decoratePackage(getTaskPackageById(packageId, villageId))
    const village = getVillageById(villageId) || defaultVillage

    if (!village) return

    store.saveState({
      ...state,
      selectedVillageId: villageId,
      selectedVillageName: village.name,
      activeRouteId: route.id,
      activePackageId: activePackage.id,
      guideMapHandoff: null
    })
    journeyOrchestrator.record('route_opened', { routeId: route.id, routeName: route.name, villageId, feature: 'guide' })

    this.setData({
      route,
      activePackage,
      guideVoiceEnabled: assistantSettings.sceneVoiceEnabled !== false && !globalVoice.isMuted(),
      guideAutoBroadcast: assistantSettings.guideAutoBroadcast !== false,
      guideVoiceText: `已进入${route.name}，小景将按路线陪你游览`,
      explicitVillageLocked: Boolean(options.village)
    })

    this.applyVillageRoute(route, villageId)
    const zone = getVillageGeoZone(villageId)
    if (zone && zone.center) {
      const cachedWeather = getCachedWeather(zone.center)
      this._weatherNarrationPending = !cachedWeather
      if (cachedWeather) this.setData({ weather: decorateWeather(cachedWeather), weatherUnavailable: false })
      getWeather(zone.center).then((weather) => {
        const currentWeather = decorateWeather(weather)
        this.setData({ weather: currentWeather, weatherUnavailable: false })
      }).catch(() => this.setData({ weatherUnavailable: true }))
    }
    this.refreshLocationVillage()
    const routeIntroduction = `已进入${route.name}。路线包含${(route.stages || []).length || '多个'}重点站点，开启定位后，小景会在接近景点时提醒你。`
    const cachedWeatherNarration = zone && zone.center
      ? buildGuideWeatherNarration(getCachedWeather(zone.center))
      : ''
    announceScene(
      `route:${route.id}`,
      [routeIntroduction, cachedWeatherNarration].filter(Boolean).join(' '),
      {
        cooldownMs: 120000,
        playFullText: false,
        firstSegmentLength: 180,
        fallbackAudioPath: ''
      }
    )
  },
  applyVillageRoute(route, villageId) {
    this.stopRoutePreview()
    const currentVillage = getVillageById(villageId) || defaultVillage
    const plan = getVillageGuidePlan(villageId, route && route.id) || { route: [] }
    const atlas = getVillageNarrative(villageId) || { mapPoints: [], cultureCards: [], historyFigures: [], routeMoments: [] }
    const zone = getVillageGeoZone(villageId) || getVillageGeoZone(DEFAULT_VILLAGE_ID)
    const spots = buildRouteSpots(villageId, plan)
    const routeDataIds = (route.moments || []).map((item) => item.spotId)
    const actualIds = spots.map((item) => item.id)
    if (routeDataIds.length && actualIds.join('|') !== [...new Set(routeDataIds)].join('|')) {
      console.warn('Route data mismatch', { routeId: route.id, routeDataIds, actualIds })
    }
    const displayMapPoints = buildSchematicPoints(atlas.mapPoints || [], spots, zone)
    const focusedMapPoint = displayMapPoints[0] || null
    const routeDistanceTotal = displayMapPoints.length ? `共 ${displayMapPoints.length} 站` : '路线站点待加载'

    const mapModel = buildScenicMapModel({ manifest: getScenicManifest(villageId), pois: spots, themeResolver: getMapTheme })
    const mapMarkers = markRouteState(buildMapMarkers(displayMapPoints, 'all'), 0)
    // Candidate boundaries are an internal fitting aid, not a user-facing
    // overlay. Showing them made the map look like a debug wireframe.
    const mapPolygons = []
    this.footprintPoints = []
    this.lastFootprintAt = 0
    const routeLines = []
    this.baseRouteLines = routeLines

    const routeGuide = (plan.route || [])
      .map((step, index) => {
        const spot = spots.find((item) => item.id === step.spotId)
        if (!spot) return null
        return {
          id: step.id,
          spotId: spot.id,
          index: index + 1,
          spotName: spot.name,
          instruction: step.instruction || spot.storyValue,
          type: spot.type,
          duration: spot.duration
        }
      })
      .filter(Boolean)

    const galleryGroups = buildRouteGalleryGroups(route, spots, currentVillage)

    // Keep the opening camera at the scenic overview. A location callback may
    // update guidance metadata, but must not move the first view unexpectedly.
    this.preserveInitialMapFocus = true
    this.setData({
      currentVillageId: villageId,
      currentVillageName: currentVillage.name,
      currentVillage,
      spots,
      routeGuide,
      displayMapPoints,
      allDisplayMapPoints: displayMapPoints,
      activeMapFilter: 'all',
      focusedMapPoint,
      routeDistanceTotal,
      galleryGroups,
      galleryPreviewUrls: flattenGalleryGroups(galleryGroups),
      mapLatitude: zone.center.latitude,
      mapLongitude: zone.center.longitude,
      mapScale: 14,
      mapMarkers,
      mapPolygons,
      mapBoundaryStatus: mapModel.boundaryStatus,
      atlasFocus: '',
      mapPolylines: routeLines,
      offRouteView: false,
      visualTags: ['实地坐标', '点位讲解', '便民服务', '文化看点'],
      cultureCards: atlas.cultureCards || [],
      historyFigures: atlas.historyFigures || [],
      routeMoments: route.moments || atlas.routeMoments || [],
      routeSegments: route.stages || [],
      currentGuideSpot: spots[0] || null,
      nextGuideSpot: spots[1] || null,
      routeProgressText: spots.length ? `1 / ${spots.length}` : '0 / 0',
      routeProgressPercent: spots.length ? Math.round(100 / spots.length) : 0,
      mapRouteStatus: '正在规划步行路线…'
    }, () => {
      this.applyInitialMapFocus(displayMapPoints)
      this.loadWalkingRoute(spots)
      this.loadServicePoints(villageId)
    })
  },
  loadServicePoints(villageId) {
    const localPoints = []
    this.setData({ servicePoints: localPoints })
    if (!weChatCloud || typeof weChatCloud.callFunction !== 'function') return
    weChatCloud.callFunction({
      name: 'scenic-map',
      data: { action: 'fetchPois', scenicAreaId: villageId, categories: ['toilet', 'parking', 'shuttle_stop', 'visitor_center', 'first_aid', 'food', 'shop', 'rest_area', 'water'] }
    }).then((response) => {
      const items = response && response.result && Array.isArray(response.result.items) ? response.result.items : []
      const cloudPoints = items.map(normalizeServicePoint).filter(Boolean)
      const servicePoints = cloudPoints.length ? cloudPoints : localPoints
      this.setData({ servicePoints })
      if (this.data.activeMapFilter === 'service' || this.data.activeMapFilter === 'safety') {
        this.applyMapFilter({ currentTarget: { dataset: { filter: this.data.activeMapFilter } } })
      }
    }).catch(() => {
      this.setData({ servicePoints: localPoints })
    })
  },
  applyInitialMapFocus(displayMapPoints = []) {
    const focused = this.pendingFocusSpotId
      ? displayMapPoints.find((item) => item.refSpotId === this.pendingFocusSpotId)
      : null
    if (focused) {
      this.setData({ focusedMapPoint: focused, atlasFocus: focused.id, mapLatitude: focused.latitude, mapLongitude: focused.longitude, mapScale: 16 })
      this.preserveInitialMapFocus = true
      this.pendingFocusSpotId = ''
      return
    }
    const place = this.pendingExternalMapPlace
    const latitude = Number(place && place.latitude)
    const longitude = Number(place && place.longitude)
    if (!place || !Number.isFinite(latitude) || !Number.isFinite(longitude)) return
    const theme = getMapTheme(place)
    const externalMapPlace = { ...place, latitude, longitude, themeLabel: theme.label, sourceLabel: place.sourceLabel || '发现页推荐' }
    const externalMapMarker = {
      id: 998,
      latitude,
      longitude,
      iconPath: theme.iconPath,
      width: 38,
      height: 45,
      callout: { content: place.name || place.title || '目标地点', display: 'ALWAYS', color: '#ffffff', bgColor: '#1686d9', padding: 8, borderRadius: 10, fontSize: 12 }
    }
    const mapMarkers = (this.data.mapMarkers || []).filter((item) => item.id !== 998).concat(externalMapMarker)
    this.setData({ externalMapPlace, externalMapMarker, mapMarkers, mapLatitude: latitude, mapLongitude: longitude, mapScale: 16 })
    this.preserveInitialMapFocus = true
    this.pendingExternalMapPlace = null
  },
  loadWalkingRoute(spots = []) {
    const points = spots.map((spot) => ({ latitude: spot.latitude, longitude: spot.longitude }))
      .filter((point) => Number.isFinite(point.latitude) && Number.isFinite(point.longitude))
    if (points.length < 2 || !weChatCloud || typeof weChatCloud.callFunction !== 'function') {
      this.setData({ mapRouteStatus: '暂未获取步行路线' })
      return
    }
    weChatCloud.callFunction({
      name: 'integrations',
      data: { action: 'walkingRoute', points },
      success: (response) => {
        const result = response && response.result ? response.result : {}
        const routePoints = Array.isArray(result.points) ? result.points : []
        if (routePoints.length < 2 || result.partial) {
          this.setData({ mapRouteStatus: '暂未获取步行路线' })
          return
        }
        const newPolyline = [{
          points: routePoints,
          color: MAP_TOKENS.route,
          borderColor: '#ffffff',
          borderWidth: 2,
          width: 7,
          arrowLine: true,
          dottedLine: false
        }]
        // 路线渐变：旧线淡出 → 新线淡入（足迹线一并保留）
        this.baseRouteLines = newPolyline
        if (!isServiceFilter(this.data.activeMapFilter)) {
          const footprintLines = (this.data.mapPolylines || []).filter((line) => line.footprint)
          mapFx.morphPolyline(this, newPolyline, 'mapPolylines', footprintLines)
        }
        this.setData({ mapRouteStatus: '步行路线已准备好' })
      },
      fail: () => this.setData({ mapRouteStatus: '暂未获取步行路线' })
    })
  },
  refreshLocationVillage() {
    if (!this.data.nativeMap && !getRecommendedLocation()) {
      const routeSpots = this.data.spots || []
      this.setData({
        locationStatus: '可按景点顺序浏览，开启定位后跟随你的位置。',
        currentGuideSpot: routeSpots[0] || null,
        nextGuideSpot: routeSpots[1] || null,
        currentGuideDistance: '未启用实时位置',
        routeProgressText: routeSpots.length ? `1 / ${routeSpots.length}` : '0 / 0',
        routeProgressPercent: routeSpots.length ? Math.round(100 / routeSpots.length) : 0
      })
      return
    }
    this.setData({
      locationStatus: '正在获取你的位置...'
    })

    requestGuideLocation({
      success: (res) => {
        const locationMatch = inferVillageByLocation({
          latitude: res.latitude,
          longitude: res.longitude
        })
        if (!locationMatch) {
          this.setData({
            locationStatus: defaultVillage ? `定位成功，先展示 ${defaultVillage.name} 的路线。` : '定位成功，展示默认路线。'
          })
          return
        }

        if (!this.data.explicitVillageLocked && locationMatch.villageId !== this.data.currentVillageId) {
          this.applyVillageRoute(this.data.route, locationMatch.villageId)
        }

        const recommendedMapMarker = res.isRecommended ? {
          id: 999,
          latitude: Number(res.latitude),
          longitude: Number(res.longitude),
          iconPath: '/assets/images/map/marker-current-blue.png',
          width: 34,
          height: 34,
          callout: { content: `当前导览位置 · ${res.spotName || '你在这里'}`, display: 'ALWAYS', color: '#ffffff', bgColor: '#147BC1', padding: 8, borderRadius: 10, fontSize: 12 }
        } : null
        const baseMarkers = (this.data.mapMarkers || []).filter((item) => item.id !== 999)
        const routeSpots = this.data.spots || []
        const nearestWithIndex = routeSpots.map((spot, index) => ({ spot, index, distance: getDistanceMeters({ latitude: res.latitude, longitude: res.longitude }, spot) }))
          .sort((left, right) => left.distance - right.distance)[0]
        const currentGuideSpot = nearestWithIndex ? nearestWithIndex.spot : (routeSpots[0] || null)
        const currentGuideIndex = nearestWithIndex ? nearestWithIndex.index : 0
        const nextGuideSpot = routeSpots[currentGuideIndex + 1] || null
        const locationData = {
          locatedVillageName: locationMatch.villageName,
          recommendedLocationEnabled: Boolean(res.isRecommended),
          recommendedLocationSpotName: res.spotName || '',
          recommendedMapMarker,
          mapMarkers: recommendedMapMarker ? baseMarkers.concat(recommendedMapMarker) : baseMarkers,
          locationStatus: locationMatch.matchType === 'inside'
            ? (res.isRecommended ? `当前导览位置：${res.spotName || locationMatch.villageName}` : `你当前在 ${locationMatch.villageName} 范围内`)
            : `按最近村落 ${locationMatch.villageName} 展示路线`,
          currentGuideSpot,
          nextGuideSpot,
          currentGuideDistance: formatGuideDistance(nearestWithIndex && nearestWithIndex.distance),
          routeProgressText: routeSpots.length ? `${Math.min(currentGuideIndex + 1, routeSpots.length)} / ${routeSpots.length}` : '0 / 0',
          routeProgressPercent: routeSpots.length ? Math.round((currentGuideIndex + 1) / routeSpots.length * 100) : 0
        }
        if (!this.preserveInitialMapFocus) {
          locationData.mapLatitude = Number(res.latitude)
          locationData.mapLongitude = Number(res.longitude)
        }
        this.preserveInitialMapFocus = false
        this.setData(locationData)
      },
      fail: (error) => {
        const routeSpots = this.data.spots || []
        this.setData({
          locationStatus: isLocationPermissionDenied(error)
            ? (defaultVillage ? `未开启位置权限，先展示 ${defaultVillage.name} 路线` : '未开启位置权限')
            : (defaultVillage ? `暂时无法定位，先展示 ${defaultVillage.name} 路线` : '暂时无法定位'),
          currentGuideSpot: routeSpots[0] || null,
          nextGuideSpot: routeSpots[1] || null,
          currentGuideDistance: '未启用实时位置',
          routeProgressText: routeSpots.length ? `1 / ${routeSpots.length}` : '0 / 0',
          routeProgressPercent: routeSpots.length ? Math.round(100 / routeSpots.length) : 0
        })
        if (isLocationPermissionDenied(error)) {
          openLocationPermissionSettings()
        }
      }
    })
  },
  selectMapPoint(event) {
    const pointId = event.currentTarget.dataset.id
    const focusedMapPoint = this.data.displayMapPoints.find((item) => item.id === pointId)
    if (!focusedMapPoint) return
    this.focusRoutePoint(focusedMapPoint, true)
  },
  handleMarkerTap(event) {
    const markerId = Number(event && event.detail ? event.detail.markerId : NaN)
    if (!Number.isFinite(markerId)) return
    this.stopRoutePreview()
    if (markerId === 998 || markerId === 999) return
    const marker = (this.data.mapMarkers || []).find((item) => item.id === markerId)
    const point = (this.data.displayMapPoints || []).find((item) => marker && (item.id === marker.poiId || item.refSpotId === marker.poiId))
      || (this.data.allDisplayMapPoints || []).find((item) => item.refSpotId === (marker && marker.poiId))
    if (point) this.focusRoutePoint(point, true)
  },
  handleMapRegionChange(event) {
    const detail = event && event.detail || {}
    const region = normalizeMapRegion(detail, { minScale: 14, maxScale: 16 })
    if (!region) return
    this.setData({
      mapLatitude: region.center.latitude,
      mapLongitude: region.center.longitude,
      ...(region.scale == null ? {} : { mapScale: region.scale }),
      offRouteView: false
    })
  },
  focusRoutePoint(point, withVoice = false) {
    if (!point) return
    this.stopRoutePreview()
    // 弧线镜头：缩放→平移→聚焦，比直跳更有空间感
    if (this.data.nativeMap && (point.mapped || point.isServicePoint)) mapFx.arcFocus(this, { latitude: point.latitude, longitude: point.longitude }, {
      fromScale: this.data.mapScale,
      toScale: 16
    })
    // 高亮当前标记
    const markerId = (this.data.mapMarkers || []).find((m) => m.latitude === point.latitude && m.longitude === point.longitude)
    if (markerId) mapFx.highlightMarker(this, markerId.id)
    this.setData({
      focusedMapPoint: point,
      atlasFocus: String(point.id),
      guideVoiceText: `正在讲解：${point.title}`
    })
    if (withVoice && this.data.guideVoiceEnabled) {
      const intro = point.summary || point.structured && point.structured.routeRole || '可以点击进入点位查看详细讲解'
      announceScene(
        `route-focus:${point.refSpotId || point.id}`,
        `这里是${point.title}。${intro}`,
        { priority: globalVoice.PRIORITIES.USER_ACTION, cooldownMs: 5000, once: false }
      )
    }
  },
  resetMapView() {
    this.stopRoutePreview()
    const zone = getVillageGeoZone(this.data.currentVillageId || DEFAULT_VILLAGE_ID)
    if (!zone || !zone.center) return
    // 平滑复位：弧线缩小→居中→恢复全景
    if (this.data.nativeMap) mapFx.smoothReset(this, zone, { toScale: 14 })
    else this.selectComponent?.('#route-atlas')?.reset()
    this.setData({
      focusedMapPoint: null,
      atlasFocus: '',
      offRouteView: false,
      locationStatus: `已回到${this.data.currentVillageName || '当前景区'}路线中心`
    })
  },
  toggleGuideVoice() {
    const enabled = !this.data.guideVoiceEnabled
    const state = store.getState()
    const assistantSettings = {
      ...(state.assistantSettings || {}),
      sceneVoiceEnabled: enabled,
      globalMuted: enabled ? false : (state.assistantSettings || {}).globalMuted
    }
    store.saveState({ ...state, assistantSettings })
    if (enabled) globalVoice.setMuted(false)
    else globalVoice.stopAll()
    this.setData({
      guideVoiceEnabled: enabled,
      guideVoiceText: enabled
        ? `小景已开启，将按${this.data.route ? this.data.route.name : '当前路线'}持续讲解`
        : '小景语音已关闭，仍可手动查看点位'
    })
    if (enabled && this.data.focusedMapPoint) this.focusRoutePoint(this.data.focusedMapPoint, true)
  },
  toggleImmersive() {
    this.stopRoutePreview()
    const immersiveMode = !this.data.immersiveMode
    this.setData({ immersiveMode })
    if (immersiveMode) {
      this.setData({ guideVoiceText: `已进入${this.data.route ? this.data.route.name : '当前路线'}导览示意` })
      this.startDigitalHumanDock()
      this.startLocationTrigger()
      if (this.data.focusedMapPoint) this.focusRoutePoint(this.data.focusedMapPoint, false)
      return
    }
    stopSceneVoice()
    this.stopLocationTrigger()
    this.setData({ livePosition: null })
    this.clearAutoNavigation()
    this.setData({ guideVoiceText: '路线概览已打开，可随时返回导览示意' })
  },
  goBack() {
    safeBack('/pages/index/index')
  },
  openRouteList() {
    const villageId = this.data.currentVillageId || DEFAULT_VILLAGE_ID
    wx.navigateTo({ url: `/pages/route-list/index?village=${villageId}` })
  },
  applyMapFilter(event) {
    this.stopRoutePreview()
    if (!this.data.nativeMap) {
      this.selectComponent?.('#route-atlas')?.reset()
      this.setData({ atlasFocus: '' })
    }
    const filter = event.currentTarget.dataset.filter || 'all'
    const allPoints = this.data.allDisplayMapPoints || this.data.displayMapPoints || []
    if (isServiceFilter(filter)) {
      const servicePoints = (this.data.servicePoints || []).filter((point) => matchesServiceFilter(point, filter))
      const displayMapPoints = servicePoints
      const nextMarkers = buildMapMarkers(servicePoints, 'all')
      const notice = servicePoints.length
        ? `${filter === 'safety' ? '医疗急救' : '便民服务'}点位来自地图资料，请以现场指引为准`
        : `${filter === 'safety' ? '医疗急救' : '便民服务'}暂无已核验点位，请先同步景区服务数据`
      if (this.data.nativeMap) mapFx.staggerMarkers(this, nextMarkers)
      else this.setData({ mapMarkers: nextMarkers })
      this.setData({ activeMapFilter: filter, displayMapPoints, focusedMapPoint: displayMapPoints[0] || null, mapPolylines: [], mapLayerNotice: notice })
      return
    }
    const displayMapPoints = allPoints.filter((point) => matchesMapFilter(point, filter))
    let nextMarkers = buildMapMarkers(allPoints, filter)
    if (this.data.recommendedMapMarker) nextMarkers.push(this.data.recommendedMapMarker)
    if (this.data.externalMapMarker) nextMarkers.push(this.data.externalMapMarker)
    const focusedMapPoint = displayMapPoints.includes(this.data.focusedMapPoint)
      ? this.data.focusedMapPoint
      : (displayMapPoints[0] || null)
    // 分阶段标记过渡：淡出移除的 → 淡入新增的
    if (this.data.nativeMap) mapFx.staggerMarkers(this, nextMarkers)
    else this.setData({ mapMarkers: nextMarkers })
    this.setData({ activeMapFilter: filter, displayMapPoints, focusedMapPoint, mapPolylines: visibleRouteLines(this.baseRouteLines || [], filter), mapLayerNotice: '' })
  },
  stopRoutePreview() {
    clearTimeout(this.previewTimer)
    this.previewTimer = null
    if (this.data.previewStop) this.setData({ previewStop: null })
  },
  toggleRoutePreview() {
    const finish = () => {
      this.stopRoutePreview()
      this.selectComponent?.('#route-atlas')?.reset()
      this.setData({ atlasFocus: '' })
    }
    if (this.data.previewStop) {
      finish()
      return
    }
    const stops = (this.data.allDisplayMapPoints || []).filter(point => point.mapped)
    if (!stops.length) return
    if (this.data.activeMapFilter !== 'all') this.applyMapFilter({ currentTarget: { dataset: { filter: 'all' } } })
    let index = 0
    const visit = () => {
      const point = stops[index++]
      if (!point) {
        finish()
        return
      }
      this.setData({ previewStop: point, atlasFocus: String(point.id) })
      this.previewTimer = setTimeout(visit, 2350)
    }
    visit()
  },
  async advanceToNextStop() {
    this.stopRoutePreview()
    const current = getRecommendedLocation()
    if (!current) return
    const spots = this.data.spots || []
    if (!spots.length) return
    const currentIndex = Math.max(-1, spots.findIndex((item) => item.id === current.spotId))
    const ordered = [...spots.slice(currentIndex + 1), ...spots.slice(0, currentIndex + 1)]
    const next = await noticeService.nextGuideStop(ordered)
    if (!next) return
    setRecommendedLocation({ latitude: next.latitude, longitude: next.longitude, spotId: next.id, spotName: next.name })
    const focusedMapPoint = (this.data.allDisplayMapPoints || []).find((item) => item.refSpotId === next.id) || this.data.focusedMapPoint
    this.focusRoutePoint(focusedMapPoint, true)
    this.refreshLocationVillage()
    wx.showToast({ title: `当前导览位置已更新至${next.name}`, icon: 'none' })
  },
  openExternalNavigation() {
    const place = this.data.externalMapPlace
    if (!place) return
    wx.openLocation({ latitude: place.latitude, longitude: place.longitude, name: place.name || place.title || '目标地点', address: place.address || '', scale: 17 })
  },
  async openSpot(event) {
    if (!(await noticeService.canGuide(event.currentTarget.dataset.id))) return
    wx.navigateTo({
      url: `/pages/scenic-detail/index?id=${event.currentTarget.dataset.id}`
    })
  },
  async openFirstSpot() {
    const first = this.data.spots[0]
    if (!first) return
    if (!(await noticeService.canGuide(first.id))) return
    wx.navigateTo({ url: `/pages/scenic-detail/index?id=${first.id}` })
  },
  async openFocusedSpot() {
    const focused = this.data.focusedMapPoint
    if (!focused || !focused.refSpotId) return
    if (focused.isServicePoint) {
      wx.openLocation({ latitude: focused.latitude, longitude: focused.longitude, name: focused.title, address: focused.address || '' })
      return
    }
    if (!(await noticeService.canGuide(focused.refSpotId))) return
    wx.navigateTo({ url: `/pages/scenic-detail/index?id=${focused.refSpotId}` })
  },
  onShow() {
    const assistantSettings = (store.getState() || {}).assistantSettings || {}
    this.setData({
      guideVoiceEnabled: assistantSettings.sceneVoiceEnabled !== false && !globalVoice.isMuted(),
      guideAutoBroadcast: assistantSettings.guideAutoBroadcast !== false
    })
    this.startDigitalHumanDock()
    if (this.data.immersiveMode) this.startLocationTrigger()
    else this.stopLocationTrigger()
  },
  onHide() {
    this.stopRoutePreview()
    this.stopDigitalHumanDock()
    this.stopLocationTrigger()
    this.setData({ livePosition: null })
    this.clearAutoNavigation()
    globalVoice.stopAll()
  },
  onUnload() {
    this.stopRoutePreview()
    this.stopDigitalHumanDock()
    this.stopLocationTrigger()
    this.setData({ livePosition: null })
    this.clearAutoNavigation()
    globalVoice.stopAll()
  },
  clearAutoNavigation() {
    if (this.autoNavigateTimer) clearTimeout(this.autoNavigateTimer)
    if (this.autoPlayingResetTimer) clearTimeout(this.autoPlayingResetTimer)
    this.autoNavigateTimer = null
    this.autoPlayingResetTimer = null
    this.isAutoPlaying = false
  },
  startDigitalHumanDock() {
    digitalHuman.refreshSettings()
    if (this.unsubscribeDigitalHuman) return
    this.unsubscribeDigitalHuman = digitalHuman.subscribe((runtime) => {
      this.setData({
        guideVoiceStatusTitle: runtime.statusTitle || '导览中',
        guideRobotImage: robotPoses[runtime.pose] || robotPoses.guide
      })
    })
  },
  stopDigitalHumanDock() {
    if (!this.unsubscribeDigitalHuman) return
    this.unsubscribeDigitalHuman()
    this.unsubscribeDigitalHuman = null
  },
  onRobotError() { digitalHuman.imageFailed(this.data.guideRobotImage) },
  toggleSchematicLocation() {
    if (this.data.schematicLocationEnabled) {
      this.stopLocationTrigger()
      this.setData({
        schematicLocationEnabled: false,
        livePosition: null, locationStatus: '已停止位置更新。',
        currentGuideDistance: '未启用实时位置'
      })
      return
    }
    if (!this.data.autoTriggerEnabled || getRecommendedLocation()) return
    this.setData({ schematicLocationEnabled: true, atlasFocus: '', locationStatus: '正在获取你的位置…' })
    this.selectComponent?.('#route-atlas')?.follow()
    this.startLocationTrigger()
  },
  startLocationTrigger() {
    if (!this.data.autoTriggerEnabled ||
      (!this.data.nativeMap && !getRecommendedLocation() && !this.data.schematicLocationEnabled)) return
    
    if (!this.locationTrigger) {
      this.locationTrigger = new LocationTrigger()
    }
    
    this.locationTrigger.start({
      deviceOnly: true,
      distanceThreshold: 30,
      onSpotEnter: (spot) => {
        this.handleSpotEnter(spot)
      },
      onSpotLeave: (spot) => {
        this.handleSpotLeave(spot)
      },
      onTransition: (payload) => {
        this.handleLocationTransition(payload)
      },
      onLocationUpdate: (location) => {
        this.handleLiveLocation(location)
      }
    })
  },
  handleLocationTransition(payload) {
    if (!payload || !payload.type) return
    if (payload.type === 'error') {
      this.setData({ livePosition: null, schematicLocationEnabled: false, locationStatus: payload.message || '定位功能暂时不可用' })
      wx.showToast({ title: payload.message || '定位功能暂时不可用', icon: 'none', duration: 3000 })
      return
    }
    if (payload.type === 'polling') {
      if (this.data.locationStatus !== payload.message) this.setData({ locationStatus: payload.message })
      return
    }
    if (payload.type === 'approaching') {
      this.setData({
        locationStatus: payload.message,
        guideVoiceText: payload.message
      })
      return
    }
    if (payload.type === 'walking') {
      this.setData({ locationStatus: payload.message })
    }
  },
  handleLiveLocation(location) {
    if (!location || !Number.isFinite(Number(location.latitude)) || !Number.isFinite(Number(location.longitude))) return
    const latitude = Number(location.latitude)
    const longitude = Number(location.longitude)
    const spots = this.data.spots || []
    if (!spots.length) return

    // 足迹线：累计真实走过的轨迹（跳点超过150米视为传送，不画）
    if (!Array.isArray(this.footprintPoints)) this.footprintPoints = []
    const lastPoint = this.footprintPoints[this.footprintPoints.length - 1]
    const stepDistance = lastPoint ? getDistanceMeters(lastPoint, { latitude, longitude }) : null
    if (stepDistance === null || (stepDistance >= 6 && stepDistance <= 150)) {
      this.footprintPoints.push({ latitude, longitude })
      if (this.footprintPoints.length > 800) this.footprintPoints.shift()
      const now = Date.now()
      if (this.footprintPoints.length > 1 && now - (this.lastFootprintAt || 0) > 3000) {
        this.lastFootprintAt = now
        const footprintLine = [{
          footprint: true,
          points: this.footprintPoints.slice(),
          color: '#8a97a3',
          borderColor: '#ffffff',
          borderWidth: 1,
          width: 4,
          arrowLine: false,
          dottedLine: true
        }]
        const routeLines = (this.data.mapPolylines || []).filter((line) => !line.footprint)
        this.setData({ mapPolylines: routeLines.concat(footprintLine) })
      }
    }

    // 实时距离：最近点位与进度跟随定位刷新
    const nearestWithIndex = spots
      .map((spot, index) => ({ spot, index, distance: getDistanceMeters({ latitude, longitude }, spot) }))
      .filter(item => item.spot.reference)
      .sort((left, right) => left.distance - right.distance)[0]
    if (!nearestWithIndex) {
      this.setData({ livePosition: location, locationStatus: positionCaption(location) })
      return
    }
    const currentGuideSpot = nearestWithIndex.spot
    const currentGuideIndex = nearestWithIndex.index
    const nextGuideSpot = spots[currentGuideIndex + 1] || null
    const rounded = Math.round(nearestWithIndex.distance)
    const update = { livePosition: location, locationStatus: positionCaption(location) }
    if (this.data.nativeMap && !this.data.atlasFocus) {
      update.mapLatitude = latitude
      update.mapLongitude = longitude
    }
    if (currentGuideSpot.id !== (this.data.currentGuideSpot && this.data.currentGuideSpot.id)) {
      update.currentGuideSpot = currentGuideSpot
      update.nextGuideSpot = nextGuideSpot
      update.routeProgressText = `${Math.min(currentGuideIndex + 1, spots.length)} / ${spots.length}`
      update.routeProgressPercent = Math.round((currentGuideIndex + 1) / spots.length * 100)
      update.mapMarkers = markRouteState(this.data.mapMarkers || [], currentGuideIndex)
    }
    if (this._lastGuideDistance !== rounded) {
      this._lastGuideDistance = rounded
      update.currentGuideDistance = formatGuideDistance(nearestWithIndex.distance)
    }
    if (Object.keys(update).length) this.setData(update)
  },
  stopLocationTrigger() {
    if (this.locationTrigger) {
      this.locationTrigger.stop()
    }
  },
  handleSpotEnter(spot) {
    if (this.isAutoPlaying) return
    
    this.isAutoPlaying = true
    
    wx.showToast({
      title: `到达${spot.name}`,
      icon: 'none',
      duration: 2500
    })
    
    const focusedMapPoint = (this.data.allDisplayMapPoints || []).find((item) => item.refSpotId === spot.id)
    if (focusedMapPoint) this.focusRoutePoint(focusedMapPoint, false)
    const routeSpots = this.data.spots || []
    const spotIndex = routeSpots.findIndex((item) => item.id === spot.id)
    const narration = buildSpotArrivalNarration({
      villageName: this.data.currentVillageName,
      spot,
      nextSpot: spotIndex >= 0 ? routeSpots[spotIndex + 1] : null,
      weather: this._weatherNarrationPending ? this.data.weather : null
    })
    const shouldSpeak = narration && this.data.guideVoiceEnabled && this.data.guideAutoBroadcast
    this.setData({ guideVoiceText: shouldSpeak ? `已到达${spot.name}，小景正在讲解` : `已到达${spot.name}` })
    if (shouldSpeak) {
      announceScene(`route-arrival:${spot.id}`, narration, {
        priority: globalVoice.PRIORITIES.GUIDE_ARRIVAL,
        cooldownMs: 90000,
        once: true,
        firstSegmentLength: 180
      })
      if (this._weatherNarrationPending && this.data.weather && this.data.weather.weather) {
        this._weatherNarrationPending = false
      }
    }
    journeyOrchestrator.record('spot_arrived', { spotId: spot.id, spotName: spot.name, routeId: this.data.route && this.data.route.id, feature: 'guide' })
    this.autoPlayingResetTimer = setTimeout(() => {
      this.autoPlayingResetTimer = null
      this.isAutoPlaying = false
    }, 3000)
  },
  handleSpotLeave(spot) {
    console.log('离开点位:', spot.name)
  },
  toggleAutoTrigger() {
    const enabled = !this.data.autoTriggerEnabled
    this.setData({ autoTriggerEnabled: enabled })
    
    if (enabled) {
      this.startLocationTrigger()
      wx.showToast({ title: '自动播报已开启', icon: 'none' })
    } else {
      this.stopLocationTrigger()
      wx.showToast({ title: '自动播报已关闭', icon: 'none' })
    }
  },
  openTask() {
    if (!this.data.activePackage) {
      wx.navigateTo({ url: '/pages/task-engine/index' })
      return
    }
    wx.navigateTo({ url: `/pages/task-detail/index?id=${this.data.activePackage.id}` })
  },
  openAssistant() {
    openAssistant({ prompt: '请结合当前路线和位置继续带我游览。', context: { villageId: this.data.currentVillageId, routeId: this.data.route.id, entry: 'route' } })
  },
  previewGallery(event) {
    const current = event.currentTarget.dataset.src
    wx.previewImage({
      current,
      urls: this.data.galleryPreviewUrls
    })
  }
})
