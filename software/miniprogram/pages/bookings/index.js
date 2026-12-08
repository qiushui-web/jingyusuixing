const { cloud: weChatCloud } = require('../../utils/finclip-platform')
const { openAssistant } = require('../../utils/navigation')
const { createBookingDraft, listMyBookings, removeMyBooking } = require('../../utils/tool-client')
const { normalizeError } = require('../../utils/error-policy')
const store = require('../../utils/runtime-store')
const journeyOrchestrator = require('../../utils/journey-orchestrator')

Page({
  data: { items: [], localItems: [], loading: true, loadError: false, cloudUnavailable: false, cloudAvailable: false, syncing: false },
  onShow() { journeyOrchestrator.record('bookings_opened', { feature: 'places' }); this.loadBookings() },
  async loadBookings() {
    this.setData({ loading: true, loadError: false, cloudUnavailable: false, cloudAvailable: Boolean(weChatCloud) })
    const localItems = store.getLocalBookings().map((item) => ({
      ...item,
      localOnly: true,
      dateText: new Date(item.updatedAt || item.createdAt).toLocaleDateString(),
      statusText: '本机待同步'
    }))
    if (!weChatCloud) {
      this.setData({ items: localItems, localItems, loading: false, loadError: !localItems.length, cloudUnavailable: true })
      return
    }
    try {
      const result = await listMyBookings()
      const cloudItems = (result.items || []).map((item) => ({
        ...item,
        dateText: item.updatedAt ? new Date(item.updatedAt).toLocaleDateString() : '',
        statusText: item.status === 'draft' ? '待确认' : item.status === 'confirmed' ? '已确认' : '已完成'
      }))
      const cloudItemIds = new Set(cloudItems.map((item) => item.itemId))
      localItems.forEach((item) => {
        if (cloudItemIds.has(item.itemId)) store.removeLocalBooking(item._id)
      })
      const remainingLocal = localItems.filter((item) => !cloudItemIds.has(item.itemId))
      this.setData({
        items: cloudItems.concat(remainingLocal),
        localItems: remainingLocal,
        loading: false,
        loadError: false
      })
    } catch (error) {
      this.setData({
        items: localItems,
        localItems,
        loading: false,
        loadError: !localItems.length,
        cloudUnavailable: true
      })
    }
  },
  removeBooking(event) {
    const bookingId = String(event.currentTarget.dataset.id || '')
    if (!bookingId) return
    wx.showModal({ title: '移除服务意向', content: '移除后可重新从地点详情保存，是否继续？', confirmText: '移除', success: async (modal) => {
      if (!modal.confirm) return
      try {
        if (event.currentTarget.dataset.local === 'true' || event.currentTarget.dataset.local === true) store.removeLocalBooking(bookingId)
        else await removeMyBooking(bookingId)
        wx.showToast({ title: '已移除', icon: 'success' })
        this.loadBookings()
      } catch (error) {
        wx.showToast({ title: normalizeError(error).userMessage, icon: 'none' })
      }
    } })
  },
  async syncPendingBookings() {
    if (this.data.syncing || !this.data.localItems.length || !weChatCloud) return
    this.setData({ syncing: true })
    let failed = false
    for (const item of this.data.localItems) {
      try {
        const result = await createBookingDraft({
          itemId: item.itemId,
          itemType: item.itemType,
          itemName: item.itemName,
          note: item.note || '待向商家确认'
        })
        if (!result || result.success !== true) throw new Error('booking_sync_failed')
        store.removeLocalBooking(item._id)
      } catch (error) {
        failed = true
      }
    }
    this.setData({ syncing: false })
    await this.loadBookings()
    wx.showToast({ title: failed ? '部分意向仍未同步，请稍后重试' : '本机意向已同步', icon: 'none' })
  },
  askXiaojing() { openAssistant({ prompt: '请结合我的当前路线和服务记录，帮我检查接下来需要安排的住宿、餐饮或休息服务。', context: { entry: 'bookings' } }) },
  goDiscover() { wx.switchTab({ url: '/pages/memory/index' }) }
})
