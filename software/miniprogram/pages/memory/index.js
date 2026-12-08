const { cloud: weChatCloud, supportsNativeMap } = require('../../utils/finclip-platform')
const store = require('../../utils/runtime-store')
const { getDefaultVillage, getVillageById, getVillageGeoZone, getScenicManifest, getVillageSpots, getVillageServices, getRouteSpots } = require('../../utils/village-registry')
const { getPlaces } = require('../../utils/place-service')
const { themeToStyleString } = require('../../utils/theme')
const { openAssistant } = require('../../utils/navigation')
const { announceScene } = require('../../utils/scene-voice')
const globalVoice = require('../../utils/global-voice')
const { getDistanceMeters } = require('../../utils/geo')
const { requestLocation } = require('../../utils/location-service')
const { getSpotRoute } = require('../../utils/content-database')
const { getMapTheme } = require('../../utils/map-theme')
const { containsPoint } = require('../../utils/geo-boundary')
const { buildScenicMapModel } = require('../../utils/scenic-map-model')
const { normalizeMapRegion } = require('../../utils/map-viewport')
const { normalizePoi } = require('../../utils/poi-taxonomy')
const journeyOrchestrator = require('../../utils/journey-orchestrator')
const noticeService = require('../../utils/notice-service')

const defaultVillage = getDefaultVillage()
const DESTINATION_NEARBY_RADIUS_METERS = 20000
const DISCOVER_FALLBACK_IMAGES = {
  酒店: Array.from({ length: 8 }, (_, index) => `/assets/photos/discover-fallbacks/hotel-${String(index + 1).padStart(2, '0')}.jpg`),
  美食: Array.from({ length: 8 }, (_, index) => `/assets/photos/discover-fallbacks/food-${String(index + 1).padStart(2, '0')}.jpg`),
  景点: ['/assets/photos/lingshan/overview-aerial.jpg', '/assets/photos/lingshan/overview-axis.jpg', '/assets/photos/lingshan/overview-lake.jpg', '/assets/photos/lingshan/jiulong-bathing.jpg', '/assets/photos/lingshan/wuyin-tan-city.jpg', '/assets/photos/lingshan/first-palm.jpg', '/assets/photos/lingshan/manfeilong-pagoda.jpg'],
  服务: ['/assets/photos/places/service-center.jpg', '/assets/photos/places/service-accessible.jpg', '/assets/photos/places/service-shuttle.jpg', '/assets/photos/places/service-dining.jpg']
}

function stableNumber(value = '') {
  return Array.from(String(value)).reduce((total, character) => ((total * 31) + character.charCodeAt(0)) >>> 0, 0)
}

function assignUniqueFeedImages(feed = []) {
  const usedImages = new Set()
  const reservedRealImages = new Set(feed.filter((item) => item.hasRealImage && !item.isFallbackImage && item.image).map((item) => String(item.image)))
  const fallbackCursor = { 酒店: 0, 美食: 0, 景点: 0, 服务: 0 }
  const pickFallback = (item) => {
    const pool = DISCOVER_FALLBACK_IMAGES[item.kind] || []
    if (!pool.length) return ''
    const offset = stableNumber(item.id || item.title) % pool.length
    for (let step = 0; step < pool.length; step += 1) {
      const candidate = pool[(offset + fallbackCursor[item.kind] + step) % pool.length]
      if (!usedImages.has(candidate) && !reservedRealImages.has(candidate)) {
        fallbackCursor[item.kind] += step + 1
        return candidate
      }
    }
    return ''
  }
  return feed.map((item) => {
    const originalImage = item.hasRealImage && !item.isFallbackImage ? String(item.image || '') : ''
    if (originalImage && !usedImages.has(originalImage)) {
      usedImages.add(originalImage)
      return { ...item, image: originalImage, hasRealImage: true, isFallbackImage: false }
    }
    const fallbackImage = pickFallback(item)
    if (!fallbackImage) return { ...item, image: '', hasRealImage: false, isFallbackImage: false }
    usedImages.add(fallbackImage)
    return {
      ...item,
      image: fallbackImage,
      hasRealImage: true,
      isFallbackImage: true,
      mediaSource: item.kind === '酒店' ? '住宿推荐' : item.kind === '美食' ? '美食推荐' : '景区推荐'
    }
  })
}

function displayText(value, fallback = '') {
  if (value == null) return fallback
  if (typeof value === 'string' || typeof value === 'number') return String(value).trim() || fallback
  if (Array.isArray(value)) return value.map((item) => displayText(item)).filter(Boolean).join('、') || fallback
  if (typeof value === 'object') return displayText(value.name || value.title || value.label || value.description || value.desc, fallback)
  return fallback
}

function displayTags(value) {
  return (Array.isArray(value) ? value : []).map((item) => displayText(item)).filter(Boolean).slice(0, 3)
}

function formatLiveDistance(distance, reference) {
  const meters = Number(distance)
  if (!Number.isFinite(meters) || meters <= 0) return reference === 'destination' ? '距景区距离以地图为准' : '距离以地图为准'
  const value = meters < 1000 ? `${Math.round(meters)}m` : `${(meters / 1000).toFixed(1)}km`
  return `${reference === 'destination' ? '距景区约' : '距你约'}${value}`
}

function formatDataTime(timestamp) {
  const value = Number(timestamp)
  if (!Number.isFinite(value) || value <= 0) return ''
  const date = new Date(value)
  return `${date.getMonth() + 1}月${date.getDate()}日 ${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
}

function getCurrentLocation() {
  return new Promise((resolve) => {
    requestLocation({ success: resolve, fail: () => resolve(null) })
  })
}

function callNearby(category, location) {
  const keyword = category === 'hotel' ? '酒店|宾馆|民宿' : '餐饮|饭店|小吃'
  return new Promise((resolve) => {
    if (!weChatCloud || typeof weChatCloud.callFunction !== 'function') return resolve([])
    weChatCloud.callFunction({
      name: 'integrations',
      data: { action: 'nearby', latitude: location.latitude, longitude: location.longitude, keyword, radius: 5000 },
      success: (result) => resolve((result && result.result && result.result.items) || []),
      fail: () => resolve([])
    })
  })
}

function trackDiscoverEvent(eventType, payload = {}) {
  if (!weChatCloud || typeof weChatCloud.callFunction !== 'function') return
  const state = store.getState() || {}
  weChatCloud.callFunction({
    name: 'discover',
    data: {
      action: 'trackDiscoverEvent',
      eventType,
      villageId: state.selectedVillageId || defaultVillage && defaultVillage.id,
      clientAt: Date.now(),
      payload
    }
  }).catch(() => {})
}

function buildFeed(village) {
  if (!village) return []
  return getPlaces(village.id).map((place) => ({
    ...place,
    id: place.id,
    kind: place.placeType === 'hotel' ? '酒店' : place.placeType === 'food' ? '美食' : place.placeType === 'scenic' ? '景点' : '服务',
    title: displayText(place.title || place.name, '地点信息'),
    summary: displayText(place.summary, `${village.name}目的地服务信息。`),
    image: place.image || '/assets/images/lingshan/overview.svg',
    hasRealImage: Boolean(place.image),
    mediaSource: place.mediaSource || '景区资料',
    mediaUpdatedAt: place.mediaUpdatedAt || '',
    rating: (Number(place.rating) > 0 ? Number(place.rating) : 4.6).toFixed(1),
    reviewCount: Number(place.reviewCount || 32),
    distance: place.distance || `${village.name}范围内`,
    meta: place.duration || place.hours || '',
    tags: displayTags(place.highlights).length ? displayTags(place.highlights).slice(0, 2) : [displayText(place.categoryLabel, '地点'), place.verificationStatus === 'field_check_required' ? '以现场为准' : '值得一逛'],
    detailType: place.placeType === 'scenic' && place.verificationStatus === 'content_verified' ? 'spot' : 'service',
    service: place
  }))
}

function normalizeKind(value = '') {
  const kind = String(value)
  if (kind === 'hotel' || /酒店|住宿|宾馆|民宿/.test(kind)) return '酒店'
  if (kind === 'food' || /美食|餐饮|餐馆|饭店|小吃/.test(kind)) return '美食'
  if (kind === 'scenic' || /景点|景区|博物馆/.test(kind)) return '景点'
  return '服务'
}

function mergeFeed(cloudFeed = [], localFeed = []) {
  const cloudKeys = new Set(cloudFeed.flatMap((item) => [String(item.id || ''), String(item.title || '').replace(/\s+/g, '')]).filter(Boolean))
  return cloudFeed.concat(localFeed.filter((item) => !cloudKeys.has(String(item.id || '')) && !cloudKeys.has(String(item.title || '').replace(/\s+/g, ''))))
}

function mergeLiveWithCloud(liveFeed = [], cloudFeed = []) {
  const byExternalId = new Map()
  const byTitle = new Map()
  cloudFeed.forEach((item) => {
    if (item.externalId) byExternalId.set(String(item.externalId), item)
    const titleKey = String(item.title || '').replace(/\s+/g, '')
    if (titleKey) byTitle.set(titleKey, item)
  })
  return liveFeed.map((item) => {
    const saved = (item.externalId && byExternalId.get(String(item.externalId)))
      || byTitle.get(String(item.title || '').replace(/\s+/g, ''))
    if (!saved) return item
    const savedImage = saved.image || saved.coverImage || ''
    return {
      ...saved,
      ...item,
      id: saved.id || item.id,
      image: savedImage || item.image || '',
      hasRealImage: Boolean(savedImage || item.image),
      mediaSource: savedImage ? '高德开放平台 · 图片已存入云端' : item.mediaSource
    }
  })
}

Page({
  data: {
    nativeMap: supportsNativeMap(),
    activeFilter: '全部',
    filters: ['全部', '酒店', '美食', '景点', '服务'],
    feed: [],
    visibleFeed: [],
    viewMode: 'list',
    currentVillageName: defaultVillage ? defaultVillage.name : '无锡灵山圣境',
    mapCenter: { latitude: 31.4172, longitude: 120.0925 },
    mapScale: 14,
    mapMarkers: [],
    mapPolygons: [],
    mapBoundaryStatus: 'estimated',
    selectedMapPlace: null,
    themeStyle: '',
    rangeNotice: '按当前位置推荐附近地点'
  },
  onLoad() {
    this.syncDestinationFeed()
  },
  syncDestinationFeed() {
    const state = store.getState()
    const village = getVillageById(state.selectedVillageId) || defaultVillage
    this.localFeed = buildFeed(village)
    const liveFeed = mergeLiveWithCloud(this.liveFeed || [], this.cloudFeed || [])
    this.feed = mergeFeed(this.scenicFeed || [], mergeFeed(liveFeed, mergeFeed(this.cloudFeed || [], this.localFeed)))
    const zone = village ? getVillageGeoZone(village.id) : null
    this.setData({
      currentVillageName: village ? village.name : '无锡灵山圣境',
      mapCenter: zone && zone.center ? zone.center : { latitude: 31.4172, longitude: 120.0925 }
    })
    this.refreshFeed()
  },
  loadCloudFeed(force = false) {
    if (!weChatCloud || typeof weChatCloud.callFunction !== 'function' || this.cloudFeedLoading) return
    if (!force && this.cloudFeedLoadedAt && Date.now() - this.cloudFeedLoadedAt < 30000) return
    this.cloudFeedLoading = true
    weChatCloud.callFunction({
      name: 'discover',
      data: { action: 'list', category: 'all', villageId: (store.getState() || {}).selectedVillageId, page: 1, pageSize: 20 },
      success: (result) => {
        const items = result && result.result && Array.isArray(result.result.items)
          ? result.result.items
          : []
        if (!items.length) return
        const cloudFeed = items.filter((item) => item.status !== 'hidden' && item.status !== 'stale' && item.auditStatus !== 'rejected').map((item) => ({
          ...item,
          id: item._id || item.id,
          kind: normalizeKind(item.kind || item.category || item.type),
          title: displayText(item.title || item.name, '地点信息'),
          summary: displayText(item.summary || item.description, '目的地公开信息'),
          image: item.image || item.coverImage || '/assets/images/lingshan/overview.svg',
          hasRealImage: Boolean(item.image || item.coverImage),
          mediaSource: item.mediaSource || item.sourceTitle || '高德/景区资料',
          mediaUpdatedAt: formatDataTime(item.mediaUpdatedAt || item.updatedAt),
          rating: (Number(item.rating || 0) > 0 ? Number(item.rating) : 4.6).toFixed(1),
          reviewCount: Number(item.reviewCount || 32),
          distance: item.distance || '附近',
          meta: item.meta || item.priceText || '',
          tags: displayTags(item.tags),
          detailType: item.detailType || 'cloud'
        }))
        this.cloudFeed = cloudFeed
        this.cloudFeedLoadedAt = Date.now()
        const liveFeed = mergeLiveWithCloud(this.liveFeed || [], this.cloudFeed)
        this.feed = mergeFeed(this.scenicFeed || [], mergeFeed(liveFeed, mergeFeed(this.cloudFeed, this.localFeed || [])))
        this.refreshFeed()
      },
      fail: (error) => console.warn('discover cloud function unavailable', error),
      complete: () => { this.cloudFeedLoading = false }
    })
  },
  onShow() {
    journeyOrchestrator.record('discover_opened', { feature: 'places' })
    trackDiscoverEvent('discover_opened', { viewMode: this.data.viewMode, filter: this.data.activeFilter })
    const tabBar = this.getTabBar && this.getTabBar()
    if (tabBar && tabBar.updateSelected) tabBar.updateSelected('/pages/memory/index')
    const savedState = store.getState() || {}
    const discoverViewState = savedState.discoverViewState || {}
    this.setData({
      themeStyle: themeToStyleString(savedState.selectedRole || 'visitor'),
      activeFilter: discoverViewState.activeFilter || this.data.activeFilter,
      viewMode: discoverViewState.viewMode || this.data.viewMode
    })
    this.syncDestinationFeed()
    this.applyDiscoverHandoff()
    const currentState = store.getState() || {}
    const refreshRequested = Number(currentState.discoverRefreshRequested || 0) > Number(this.cloudFeedLoadedAt || 0)
    if (refreshRequested) store.saveState({ ...currentState, discoverRefreshRequested: 0 })
    this.loadCloudFeed(refreshRequested)
    this.loadScenicLayer(refreshRequested)
    this.loadLiveNearby()
    this.noticeHidden = false
    this.loadNoticeStates()
    announceScene('discover', '这里是发现。可以查看附近景点、餐饮、住宿和游客服务，需要建议时随时问小景。')
  },
  loadScenicLayer(force = false) {
    if (!weChatCloud || typeof weChatCloud.callFunction !== 'function' || this.scenicLayerLoading) return
    if (!force && this.scenicLayerLoadedAt && Date.now() - this.scenicLayerLoadedAt < 5 * 60 * 1000) return
    this.scenicLayerLoading = true
    const scenicAreaId = (store.getState() || {}).selectedVillageId || 'wuxi-lingshan-scenic-area'
    weChatCloud.callFunction({
      name: 'scenic-map',
      data: { action: 'fetchPois', scenicAreaId },
      success: (response) => {
        const result = response && response.result || {}
        if (!Array.isArray(result.items)) return
        this.scenicFeed = result.items.map((item) => ({
          ...item,
          id: item.id,
          kind: ['attraction', 'culture', 'viewpoint', 'bridge', 'waterbody'].includes(item.category) ? '景点' : '服务',
          placeType: item.category,
          title: item.name,
          summary: `${item.categoryLabel || '景区设施'} · ${item.address || '景区范围内'}`,
          image: '', hasRealImage: false, mediaSource: '高德开放平台 · 景区边界过滤', mediaUpdatedAt: formatDataTime(result.updatedAt),
          rating: '4.6', reviewCount: 32, distance: '景区范围内', meta: item.hours || '以现场指引为准', tags: [item.categoryLabel || '景区设施'],
          detailType: 'live-amap', sourceType: 'amap', sourceLabel: '高德开放平台', verificationStatus: item.provenance && item.provenance.verificationStatus
        }))
        this.scenicLayerLoadedAt = Date.now()
        this.feed = mergeFeed(this.scenicFeed, mergeFeed(this.liveFeed || [], mergeFeed(this.cloudFeed || [], this.localFeed || [])))
        this.refreshFeed()
      },
      fail: (error) => console.warn('scenic map cloud function unavailable', error),
      complete: () => { this.scenicLayerLoading = false }
    })
  },
  async loadLiveNearby(force = false) {
    if (this.liveFeedLoading) return
    if (!force && this.liveFeedLoadedAt && Date.now() - this.liveFeedLoadedAt < 60000) return
    this.liveFeedLoading = true
    const state = store.getState()
    const village = getVillageById(state.selectedVillageId) || defaultVillage
    const zone = village ? getVillageGeoZone(village.id) : null
    const destination = zone && zone.center ? zone.center : { latitude: 31.4172, longitude: 120.0925 }
    try {
      const current = await getCurrentLocation()
      const hasCurrent = current && Number.isFinite(Number(current.latitude)) && Number.isFinite(Number(current.longitude))
      const currentPoint = hasCurrent ? { latitude: Number(current.latitude), longitude: Number(current.longitude) } : null
      const distanceToDestination = currentPoint ? getDistanceMeters(currentPoint, destination) : null
      const inDestinationRange = Number.isFinite(distanceToDestination) && distanceToDestination <= DESTINATION_NEARBY_RADIUS_METERS
      const queryLocation = inDestinationRange ? currentPoint : destination
      const reference = inDestinationRange ? 'current' : 'destination'
      const rangeNotice = inDestinationRange
        ? (current && current.isRecommended
          ? `当前按推荐导览位置（${current.spotName || '灵山入口'}）查询附近地点。`
          : '按当前位置查询灵山景区周边地点。')
        : (currentPoint
          ? '你当前距离景区较远，先展示灵山景区周边地点。'
          : '暂未取得定位，先展示灵山景区周边地点。')
      const groups = await Promise.all(['hotel', 'food'].map(async (category) => ({ category, items: await callNearby(category, queryLocation) })))
      const liveFeed = groups.flatMap(({ category, items }) => items.slice(0, 8).map((item) => {
        const rating = Number(item.rating || 0)
        const cost = Number(item.cost || 0)
        const tags = String(item.type || '').split(';').map((text) => text.trim()).filter(Boolean).slice(0, 2)
        return {
          ...item,
          id: item.id || `amap:${item.externalId}`,
          kind: category === 'hotel' ? '酒店' : '美食',
          category,
          placeType: category,
          title: item.name || (category === 'hotel' ? '酒店住宿' : '餐馆美食'),
          summary: item.address ? `${item.type || (category === 'hotel' ? '住宿服务' : '餐饮服务')}，地址：${item.address}` : (item.type || '周边地点信息'),
          image: item.image || '',
          hasRealImage: Boolean(item.image),
          mediaSource: '高德开放平台实时地点',
          mediaUpdatedAt: new Date().toLocaleString(),
          rating: (rating > 0 ? rating : 4.6).toFixed(1), reviewCount: Number(item.reviewCount || 32),
          distance: formatLiveDistance(item.distanceMeters || item.distance, reference),
          meta: cost > 0 ? `参考人均约 ¥${cost}` : (item.hours || '营业信息以商家当天为准'),
          tags: tags.length ? tags : [category === 'hotel' ? '住宿' : '餐饮'],
          detailType: 'live-amap',
          sourceType: 'amap',
          sourceLabel: '高德开放平台',
          dynamicNotice: '评分、价格、营业状态、图片与电话可能随时变化，请以商家当天页面为准。'
        }
      }))
      this.liveFeed = mergeLiveWithCloud(liveFeed, this.cloudFeed || [])
      this.liveFeedLoadedAt = Date.now()
      this.feed = mergeFeed(this.scenicFeed || [], mergeFeed(this.liveFeed, mergeFeed(this.cloudFeed || [], this.localFeed || [])))
      this.setData({ rangeNotice })
      this.refreshFeed()
    } finally {
      this.liveFeedLoading = false
    }
  },
  applyDiscoverHandoff() {
    const state = store.getState()
    const handoff = state.discoverHandoff
    if (!handoff || !handoff.filter) return
    store.saveState({ ...state, discoverHandoff: null })
    this.setData({ activeFilter: handoff.filter, viewMode: 'list' }, () => this.refreshFeed())
  },
  onHide() {
    this.noticeHidden = true
    this.stopNoticeRefresh()
    const state = store.getState()
    store.saveState({ ...state, discoverViewState: { activeFilter: this.data.activeFilter, viewMode: this.data.viewMode, selectedPlaceId: this.data.selectedMapPlace && this.data.selectedMapPlace.id, updatedAt: Date.now() } })
    globalVoice.stopAll()
  },
  onUnload() {
    this.noticeHidden = true
    this.stopNoticeRefresh()
    this.feed = []
    this.localFeed = []
    this.cloudFeed = []
    this.liveFeed = []
    this.scenicFeed = []
    this.mapMarkerPlaces = null
  },
  stopNoticeRefresh() {
    if (this.noticeRefreshTimer) clearTimeout(this.noticeRefreshTimer)
    this.noticeRefreshTimer = null
  },
  async loadNoticeStates() {
    this.stopNoticeRefresh()
    const requestSequence = this.noticeRequestSequence = (this.noticeRequestSequence || 0) + 1
    if (!noticeService.enabled()) {
      this.noticeSnapshot = null
      this.refreshFeed()
      return
    }
    let snapshot = null
    try { snapshot = await noticeService.publicSnapshot() } catch (error) { snapshot = null }
    if (this.noticeHidden || requestSequence !== this.noticeRequestSequence) return
    this.noticeSnapshot = snapshot
    this.refreshFeed()
    const delay = this.noticeSnapshot ? Math.max(100, Date.parse(this.noticeSnapshot.validUntil) - Date.now()) : 30000
    this.noticeRefreshTimer = setTimeout(() => {
      this.noticeSnapshot = null
      this.refreshFeed()
      this.loadNoticeStates()
    }, delay)
  },
  refreshFeed() {
    this.feed = noticeService.decorateFeed(assignUniqueFeedImages(this.feed || []), this.noticeSnapshot)
    const activeFilter = this.data.activeFilter
    const visibleFeed = activeFilter === '全部'
      ? this.feed
      : this.feed.filter((item) => item.kind === activeFilter)
    const state = store.getState() || {}
    const villageId = state.selectedVillageId || (defaultVillage && defaultVillage.id)
    const manifest = getScenicManifest(villageId)
    const mapSourceFeed = this.data.viewMode === 'map' ? this.feed : visibleFeed
    const mapVisibleFeed = mapSourceFeed.filter((item) => containsPoint(manifest.boundary, item))
    const mapSourcePois = this.data.viewMode === 'map'
      ? getVillageSpots(villageId).concat(getVillageServices(villageId), mapVisibleFeed)
      : mapVisibleFeed
    const routeSpots = getRouteSpots(state.activeRouteId)
    const mapModel = buildScenicMapModel({
      manifest,
      pois: mapSourcePois,
      route: routeSpots,
      themeResolver: getMapTheme
    })
    const routeIndexByPoiId = new Map(routeSpots.map((spot, index) => [
      normalizePoi(spot, { scenicAreaId: manifest.id }).id,
      index + 1
    ]))
    const mapMarkerPlaces = mapSourcePois.reduce((result, place) => {
      const normalizedId = normalizePoi(place, { scenicAreaId: manifest.id }).id
      result[normalizedId] = place.id
      return result
    }, {})
    const mapMarkers = mapModel.markers.map((marker) => ({
      ...marker,
      placeId: mapMarkerPlaces[marker.poiId],
      routeIndex: routeIndexByPoiId.get(marker.poiId) || 0
    }))
    this.mapMarkerPlaces = mapMarkers.reduce((map, marker) => ({ ...map, [marker.id]: marker.placeId }), {})
    const savedPlaceId = ((store.getState() || {}).discoverViewState || {}).selectedPlaceId
    const currentSelectedId = this.data.selectedMapPlace && this.data.selectedMapPlace.id
    const selectedMapPlace = visibleFeed.find((item) => item.id === savedPlaceId)
      || visibleFeed.find((item) => item.id === currentSelectedId)
      || visibleFeed[0]
      || null
    this.setData({
      feed: this.feed,
      visibleFeed,
      mapMarkers,
      mapPolyline: mapModel.guidePolyline,
      mapLegend: mapModel.legend.slice(0, 6),
      mapPolygons: [],
      mapBoundaryStatus: mapModel.boundaryStatus,
      selectedMapPlace
    })
  },
  switchView(event) {
    const viewMode = event.currentTarget.dataset.mode || 'list'
    trackDiscoverEvent('discover_view_switched', { viewMode, filter: this.data.activeFilter })
    this.setData({ viewMode }, () => {
      this.refreshFeed()
      const state = store.getState()
      store.saveState({ ...state, discoverViewState: { activeFilter: this.data.activeFilter, viewMode, selectedPlaceId: this.data.selectedMapPlace && this.data.selectedMapPlace.id, updatedAt: Date.now() } })
    })
  },
  onFeedImageError(event) {
    const id = event.currentTarget.dataset.id
    const update = (list = []) => list.map((item) => item.id === id ? { ...item, hasRealImage: false, image: '' } : item)
    this.liveFeed = update(this.liveFeed)
    this.cloudFeed = update(this.cloudFeed)
    this.localFeed = update(this.localFeed)
    this.feed = update(this.feed)
    this.refreshFeed()
  },
  onMarkerTap(event) {
    const placeId = this.mapMarkerPlaces && this.mapMarkerPlaces[event.detail.markerId]
    const selectedMapPlace = this.feed.find((item) => item.id === placeId)
    if (selectedMapPlace) {
      trackDiscoverEvent('discover_marker_selected', { placeId: selectedMapPlace.id, category: selectedMapPlace.kind, viewMode: 'map', sourceType: selectedMapPlace.sourceType || '' })
      this.setData({ selectedMapPlace })
      const state = store.getState()
      store.saveState({ ...state, discoverViewState: { activeFilter: this.data.activeFilter, viewMode: 'map', selectedPlaceId: selectedMapPlace.id, updatedAt: Date.now() } })
    }
  },
  handleMapRegionChange(event) {
    const region = normalizeMapRegion(event && event.detail, { minScale: 13, maxScale: 16 })
    if (!region) return
    this.setData({
      mapCenter: region.center,
      ...(region.scale == null ? {} : { mapScale: region.scale })
    })
  },
  openSelectedMapPlace() {
    if (!this.data.selectedMapPlace) return
    this.openPost({ currentTarget: { dataset: { id: this.data.selectedMapPlace.id } } })
  },
  async openSelectedGuideMap() {
    const place = this.data.selectedMapPlace
    if (!place) return
    if (!(await noticeService.canGuide(place.id))) return
    const state = store.getState()
    trackDiscoverEvent('discover_guide_started', { placeId: place.id, category: place.kind, viewMode: 'map', sourceType: place.sourceType || '' })
    const villageId = place.villageId || state.selectedVillageId || 'wuxi-lingshan-scenic-area'
    if (place.detailType === 'spot') {
      const route = getSpotRoute(place.id)
      const routeId = route ? route.id : (state.activeRouteId || 'ls-route-classic')
      wx.navigateTo({ url: `/pages/route-detail/index?id=${routeId}&village=${villageId}&spot=${place.id}` })
      return
    }
    const latitude = Number(place.latitude)
    const longitude = Number(place.longitude)
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
      wx.showToast({ title: '该地点暂缺可用坐标', icon: 'none' })
      return
    }
    const routeId = state.activeRouteId || 'ls-route-classic'
    store.saveState({
      ...state,
      guideMapHandoff: {
        place: {
          id: place.id,
          name: place.title || place.name,
          latitude,
          longitude,
          address: place.address || '',
          category: place.category || '',
          type: place.kind || place.categoryLabel || ''
        },
        createdAt: Date.now()
      }
    })
    wx.navigateTo({ url: `/pages/route-detail/index?id=${routeId}&village=${villageId}` })
  },
  switchFilter(event) {
    const activeFilter = event.currentTarget.dataset.filter
    trackDiscoverEvent('discover_filter_changed', { filter: activeFilter, viewMode: this.data.viewMode })
    this.setData({ activeFilter }, () => {
      this.refreshFeed()
      const state = store.getState()
      store.saveState({ ...state, discoverViewState: { activeFilter, viewMode: this.data.viewMode, selectedPlaceId: this.data.selectedMapPlace && this.data.selectedMapPlace.id, updatedAt: Date.now() } })
    })
  },
  openProfile() {
    wx.switchTab({ url: '/pages/profile/index' })
  },
  askAssistant(event) {
    const prompt = event.currentTarget.dataset.prompt || '帮我推荐附近值得去的地方。'
    trackDiscoverEvent('discover_assistant_opened', { filter: this.data.activeFilter, viewMode: this.data.viewMode })
    openAssistant({ prompt, context: { entry: 'discover' } })
  },
  openPost(event) {
    const post = this.feed.find((item) => item.id === event.currentTarget.dataset.id)
    if (!post) return
    trackDiscoverEvent('discover_place_opened', { placeId: post.id, category: post.kind, viewMode: this.data.viewMode, sourceType: post.sourceType || '' })
    if (post.detailType === 'spot') {
      wx.navigateTo({ url: `/pages/scenic-detail/index?id=${post.id}` })
      return
    }
    const place = post.service ? { ...post.service, ...post, name: post.title } : { ...post, name: post.title }
    const state = store.getState()
    store.saveState({ ...state, placeDetailHandoff: { place, sourceLabel: '发现页推荐', returnFilter: this.data.activeFilter, returnViewMode: this.data.viewMode, createdAt: Date.now() } })
    wx.navigateTo({ url: `/pages/place-detail/index?id=${encodeURIComponent(post.id)}&source=${post.detailType || 'discover'}` })
  }
})
