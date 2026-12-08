const { supportsNativeMap } = require('../../utils/finclip-platform')
const store = require('../../utils/runtime-store')
const { getPlaceById } = require('../../utils/place-service')
const { getCloudPlaceDetail, getPlaceReviews, submitPlaceReview } = require('../../utils/place-client')
const { createBookingDraft } = require('../../utils/tool-client')
const { openAssistant } = require('../../utils/navigation')
const journeyOrchestrator = require('../../utils/journey-orchestrator')

function displayText(value, fallback = '') {
  if (value == null) return fallback
  if (typeof value === 'string' || typeof value === 'number') return String(value).trim() || fallback
  if (Array.isArray(value)) return value.map((item) => displayText(item)).filter(Boolean).join('、') || fallback
  if (typeof value === 'object') return displayText(value.name || value.title || value.label || value.description || value.desc, fallback)
  return fallback
}

function displayList(value) {
  return (Array.isArray(value) ? value : []).map((item) => displayText(item)).filter(Boolean)
}

function normalizePlace(place = {}) {
  const category = place.category || place.placeType || 'service'
  const categoryLabel = category === 'hotel' ? '酒店住宿' : category === 'food' ? '餐馆美食' : category === 'scenic' ? '周边景点' : '游客服务'
  const rating = Number(place.rating || 0)
  return {
    ...place,
    id: place.id || place._id || '',
    name: displayText(place.name || place.title, '地点详情'),
    title: displayText(place.title || place.name, '地点详情'),
    category,
    categoryLabel,
    image: place.image || place.coverImage || '/assets/images/lingshan/overview.svg',
    hasRealImage: Boolean(place.image || place.coverImage),
    summary: displayText(place.summary || place.tip || place.description, '地点资料正在持续完善。'),
    address: displayText(place.address, '详细地址请以地图平台为准'),
    phone: displayText(place.phone || place.tel).split(';')[0].trim(),
    ratingText: (rating > 0 ? rating : 4.6).toFixed(1),
    reviewCount: Number(place.reviewCount || 32),
    cost: Number(place.cost || 0),
    features: displayList(place.features || place.tags),
    bestFor: displayList(place.bestFor),
    bestForText: displayList(place.bestFor).join('、'),
    hours: displayText(place.hours || place.openingHours, '营业时间请以商家当天信息为准'),
    sourceLabel: displayText(place.mediaSource || place.sourceLabel || place.sourceTitle, place.sourceType === 'amap' ? '高德开放平台' : '景区公开资料'),
    dynamicNotice: place.dynamicNotice || '营业、价格、评分、库存和房态请以当天地图平台或商家确认为准。',
    latitude: Number(place.latitude) || null,
    longitude: Number(place.longitude) || null,
    canBook: category === 'hotel' || category === 'food'
  }
}

Page({
  data: {
    nativeMap: supportsNativeMap(),
    place: null,
    placeMarkers: [],
    reviews: [],
    visitorRatingText: '',
    visitorReviewCount: 0,
    reviewRating: 5,
    ratingOptions: [1, 2, 3, 4, 5],
    reviewText: '',
    submittingReview: false,
    savingBooking: false,
    reviewSubmitted: false
    ,handoffSourceLabel: ''
  },
  onShow() {
    if (this.data.place) this.retryPendingReviews()
  },
  async retryPendingReviews() {
    const placeId = this.data.place && this.data.place.id
    if (!placeId) return
    const pending = store.getLocalReviews(placeId).filter((item) => !item.synced && item.status === 'pending')
    for (const item of pending) {
      try {
        const result = await submitPlaceReview({ itemId: item.itemId, placeName: item.placeName, rating: item.rating, content: item.content, clientReviewId: item.clientReviewId })
        if (result && result.success) store.updateLocalReview(item._id, { _id: result.reviewId || item._id, synced: true, status: 'published', syncError: '' })
      } catch (error) {
        store.updateLocalReview(item._id, { syncError: String(error.message || error) })
      }
    }
    if (pending.length) await this.loadReviews(placeId)
  },
  onLoad(options = {}) {
    const placeId = decodeURIComponent(options.id || '')
    const state = store.getState()
    const handoff = state.placeDetailHandoff
    const handedPlace = handoff && handoff.place && String(handoff.place.id || handoff.place._id) === placeId ? handoff.place : null
    const localPlace = getPlaceById(placeId)
    const place = normalizePlace(handedPlace || localPlace || { id: placeId })
    this.setData({ handoffSourceLabel: handoff && handoff.sourceLabel ? handoff.sourceLabel : '' })
    this.setPlace(place)
    journeyOrchestrator.record('place_viewed', { placeId, placeName: place.name, category: place.category, feature: 'places' })
    if (handoff) store.saveState({ ...state, placeDetailHandoff: null })
    if (options.source === 'cloud' && !handedPlace) this.loadCloudDetail(placeId)
    this.loadReviews(placeId)
  },
  setPlace(place) {
    const placeMarkers = Number.isFinite(place.latitude) && Number.isFinite(place.longitude)
      ? [{ id: 1, latitude: place.latitude, longitude: place.longitude, callout: { content: place.name, display: 'ALWAYS', padding: 6, borderRadius: 6 } }]
      : []
    this.setData({ place, placeMarkers })
  },
  async loadCloudDetail(placeId) {
    try {
      const result = await getCloudPlaceDetail(placeId)
      if (result && result.item) this.setPlace(normalizePlace({ ...this.data.place, ...result.item, id: placeId }))
    } catch (error) {
      console.warn('Cloud place detail unavailable:', error)
    }
  },
  async loadReviews(placeId) {
    if (!placeId) return
    try {
      const result = await getPlaceReviews(placeId)
      const localReviews = store.getLocalReviews(placeId)
      const cloudReviews = result.reviews || []
      const seen = new Set()
      const reviews = localReviews.concat(cloudReviews).filter((item) => {
        const key = item._id || item.clientReviewId || `${item.createdAt}-${item.content || item.text}`
        if (seen.has(key)) return false
        seen.add(key)
        return true
      }).map((item) => ({
        ...item,
        content: displayText(item.content || item.text, '游客已完成评价'),
        rating: Number(item.rating || 0),
        dateText: item.createdAt ? new Date(item.createdAt).toLocaleDateString() : ''
      }))
      this.setData({ reviews })
      this.setData({ visitorRatingText: Number(result.rating) > 0 ? Number(result.rating).toFixed(1) : '', visitorReviewCount: Number(result.reviewCount) || 0 })
    } catch (error) {
      const reviews = store.getLocalReviews(placeId).map((item) => ({ ...item, dateText: item.createdAt ? new Date(item.createdAt).toLocaleDateString() : '' }))
      this.setData({ reviews })
    }
  },
  chooseReviewRating(event) {
    this.setData({ reviewRating: Number(event.currentTarget.dataset.rating) || 5 })
  },
  onReviewInput(event) {
    this.setData({ reviewText: event.detail.value || '' })
  },
  async submitReview() {
    const content = String(this.data.reviewText || '').trim()
    if (content.length < 2) return wx.showToast({ title: '请写下至少两个字的评价', icon: 'none' })
    if (this.data.submittingReview) return
    this.setData({ submittingReview: true })
    const clientReviewId = `review-${this.data.place.id}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
    try {
      const result = await submitPlaceReview({ itemId: this.data.place.id, placeName: this.data.place.name, rating: this.data.reviewRating, content, clientReviewId })
      if (!result.success) throw new Error('save_failed')
      store.addLocalReview({ _id: result.reviewId, clientReviewId, itemId: this.data.place.id, placeName: this.data.place.name, rating: this.data.reviewRating, content, synced: true, status: 'published' })
      this.setData({ reviewSubmitted: true })
      wx.showToast({ title: '评价已发布', icon: 'success' })
    } catch (error) {
      store.addLocalReview({ clientReviewId, itemId: this.data.place.id, placeName: this.data.place.name, rating: this.data.reviewRating, content, synced: false, status: 'pending', syncError: String(error.message || error) })
      this.setData({ reviewSubmitted: false })
      wx.showToast({ title: '已保存到本机，联网后自动提交', icon: 'none' })
    } finally {
      journeyOrchestrator.record('review_submitted', { placeId: this.data.place.id, placeName: this.data.place.name, rating: this.data.reviewRating, feature: 'places' })
      this.setData({ submittingReview: false, reviewText: '', reviewRating: 5 })
      await this.loadReviews(this.data.place.id)
    }
  },
  openOperations() {
    wx.navigateTo({ url: '/packages/admin/admin-insights/index?section=feedback&visualization=ratingDistribution&periodDays=30' })
  },
  saveBookingDraft() {
    if (!this.data.place || !this.data.place.canBook || this.data.savingBooking) return
    wx.showModal({
      title: '保存预订意向',
      content: `将“${this.data.place.name}”保存到我的预订，实际房态、餐位和付款仍需向商家确认。`,
      confirmText: '保存',
      success: async (modal) => {
        if (!modal.confirm) return
        this.setData({ savingBooking: true })
        try {
          const result = await createBookingDraft({ itemId: this.data.place.id, itemType: this.data.place.category, itemName: this.data.place.name, note: '待向商家确认' })
          if (!result.success) throw new Error('save_failed')
          journeyOrchestrator.record('booking_saved', { placeId: this.data.place.id, placeName: this.data.place.name, category: this.data.place.category, feature: 'places' })
          wx.showToast({ title: '已保存到我的预订', icon: 'success' })
        } catch (error) {
          const booking = store.addLocalBooking({
            itemId: this.data.place.id,
            itemType: this.data.place.category,
            itemName: this.data.place.name,
            note: '待向商家确认'
          })
          if (booking) {
            journeyOrchestrator.record('booking_saved', { placeId: this.data.place.id, placeName: this.data.place.name, category: this.data.place.category, status: 'pending_sync', feature: 'places' })
            wx.showToast({ title: '云端暂不可用，已保存在本机', icon: 'none' })
          } else {
            wx.showToast({ title: '暂时无法保存，请稍后再试', icon: 'none' })
          }
        } finally {
          this.setData({ savingBooking: false })
        }
      }
    })
  },
  callPhone() {
    const phone = this.data.place && this.data.place.phone
    if (!phone) return wx.showToast({ title: '暂无公开客服电话', icon: 'none' })
    wx.makePhoneCall({ phoneNumber: phone })
  },
  onImageError() {
    this.setData({ 'place.hasRealImage': false, 'place.image': '' })
  },
  openNavigation() {
    const place = this.data.place
    if (!place || !Number.isFinite(place.latitude) || !Number.isFinite(place.longitude)) return wx.showToast({ title: '暂无可用导航坐标', icon: 'none' })
    wx.openLocation({ latitude: place.latitude, longitude: place.longitude, name: place.name, address: place.address, scale: 17 })
  },
  openGuideMap() {
    const place = this.data.place
    if (!place || !Number.isFinite(place.latitude) || !Number.isFinite(place.longitude)) return wx.showToast({ title: '该地点暂缺可用坐标', icon: 'none' })
    const state = store.getState()
    const villageId = state.selectedVillageId || 'wuxi-lingshan-scenic-area'
    const routeId = state.activeRouteId || 'ls-route-classic'
    const sourceLabel = this.data.handoffSourceLabel || '地点详情'
    store.saveState({ ...state, guideMapHandoff: { place: { id: place.id, name: place.name, latitude: place.latitude, longitude: place.longitude, address: place.address, category: place.category, type: place.categoryLabel, image: place.image || '', sourceLabel }, sourceLabel, createdAt: Date.now() } })
    journeyOrchestrator.record('service_opened', { placeId: place.id, placeName: place.name, category: place.category, feature: 'places' })
    wx.navigateTo({ url: `/pages/route-detail/index?id=${routeId}&village=${villageId}` })
  },
  askXiaojing() {
    const place = this.data.place
    openAssistant({ prompt: `请结合我的行程分析${place.name}是否适合我，并说明怎么去。`, context: { placeId: place.id, entry: 'place-detail' } })
  },
  openSimilarPlaces() {
    const filter = this.data.place.category === 'hotel' ? '酒店' : this.data.place.category === 'food' ? '美食' : '景点'
    const state = store.getState()
    store.saveState({ ...state, discoverHandoff: { filter, createdAt: Date.now() } })
    wx.switchTab({ url: '/pages/memory/index' })
  }
})
