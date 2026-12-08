const { protect } = require('../../../utils/admin-access')
const noticeService = require('../../../utils/notice-service')
const store = require('../../../utils/runtime-store')
const { getVillageSpots } = require('../../../utils/village-registry')
const messages = { ADMIN_REQUIRED: '当前账号没有公告审核权限', FEATURE_DISABLED: '公告服务尚未启用',
  DATABASE_INIT_REQUIRED: '公告资料尚未准备完成，请联系管理员', REVISION_CONFLICT: '公告记录已更新，请刷新后重新操作',
  INVALID_EXTRACTION: '请补齐来源、地点、公告文字和有效时间', END_TIME_UNCONFIRMED: '结束时间未知时需明确确认',
  INVALID_TIME: '请输入带时区的完整时间', NOTICE_TIMEOUT: '请求超时，可重试同一操作',
  CLOUD_UNAVAILABLE: '公告服务暂时无法连接', NOTICE_SERVICE_UNAVAILABLE: '公告服务暂时不可用' }
function errorText(error) {
  const code = String(error && (error.code || error.error || error.message) || '').toUpperCase()
  if (messages[code]) return messages[code]
  if (code.startsWith('INVALID_TIME:')) return messages.INVALID_TIME
  if (/FEATURE_DISABLED|DISABLED/.test(code)) return messages.FEATURE_DISABLED
  if (/ADMIN_REQUIRED|FORBIDDEN|UNAUTHORIZED/.test(code)) return messages.ADMIN_REQUIRED
  if (/DATABASE_INIT_REQUIRED|DATABASE/.test(code)) return messages.DATABASE_INIT_REQUIRED
  if (/TIMEOUT/.test(code)) return messages.NOTICE_TIMEOUT
  if (/UNAVAILABLE|CLOUD_UNAVAILABLE/.test(code)) return messages.NOTICE_SERVICE_UNAVAILABLE
  return '公告服务暂不可用，请刷新后重试'
}
Page(protect({
  data: { items: [], revision: 0, busy: false, loading: false, error: '', loaded: false,
    enabled: false, pending: false, entities: [], entityIndex: 0,
    form: { sourceId: '', entityId: 'ls-001', value: 'closed', sourceTitle: '', sourceUrl: '', evidenceText: '',
      publishedAt: '', validFrom: '', validTo: '', openEndedConfirmed: false } },
  onLoad() {
    const entities = getVillageSpots('wuxi-lingshan-scenic-area').map((item) => ({ id: item.id, name: item.name }))
    this.setData({ entities, enabled: noticeService.enabled() })
    this.loadNotices()
  },
  async loadNotices() {
    this.setData({ loading: true, error: '' })
    try {
      const result = await noticeService.callNotices({ action: 'list' })
      const states = { pending: '待审核', approved: '已批准', rejected: '已驳回', revoked: '已撤销' }
      this.setData({ items: result.items.map(item => ({ ...item, stateLabel: states[item.reviewState] || '待核实' })), revision: result.revision, loaded: true })
    } catch (error) { this.setData({ error: errorText(error), loaded: false, items: [] }) }
    finally { this.setData({ loading: false }) }
  },
  onFormInput(event) {
    const key = event.currentTarget.dataset.field
    if (!Object.prototype.hasOwnProperty.call(this.data.form, key) || this.data.busy || this.pendingCommand) return
    this.setData({ [`form.${key}`]: event.detail.value })
  },
  selectEntity(event) {
    if (this.data.busy || this.pendingCommand) return
    const index = Number(event.detail.value)
    const entity = this.data.entities[index]
    if (entity) this.setData({ entityIndex: index, 'form.entityId': entity.id })
  },
  selectState(event) {
    if (!this.data.busy && !this.pendingCommand) this.setData({ 'form.value': event.detail.value })
  },
  confirmOpenEnd(event) {
    if (!this.data.busy && !this.pendingCommand) this.setData({ 'form.openEndedConfirmed': event.detail.value === true })
  },
  toggleExperiment(event) {
    const value = event.detail.value === true
    store.saveState({ ...store.getState(), noticeResearchEnabled: value })
    this.setData({ enabled: value })
  },
  async perform(command) {
    if (this.data.busy || !this.data.loaded) return
    if (this.pendingCommand && JSON.stringify(this.pendingCommand.payload) !== JSON.stringify(command)) {
      this.setData({ error: '上一操作尚未确认，请先重试或刷新核对记录' })
      return
    }
    if (!this.pendingCommand) {
      this.pendingCommand = { payload: command, request: { ...command, expectedRevision: this.data.revision,
        requestId: `notice-${Date.now()}-${Math.random().toString(36).slice(2, 10)}` } }
    }
    this.setData({ busy: true, pending: true, error: '' })
    try {
      await noticeService.callNotices(this.pendingCommand.request)
      this.pendingCommand = null
      await this.loadNotices()
      store.saveState({ ...store.getState(), discoverRefreshRequested: Date.now() })
    } catch (error) {
      if (error.message === 'REVISION_CONFLICT') { this.pendingCommand = null; await this.loadNotices() }
      // A transport failure retains the same request ID for safe retries.
      else if (/^[A-Z][A-Z0-9_:]+$/.test(error.message) && !['NOTICE_TIMEOUT', 'NOTICE_SERVICE_UNAVAILABLE'].includes(error.message)) this.pendingCommand = null
      this.setData({ error: errorText(error) })
    } finally { this.setData({ busy: false, pending: Boolean(this.pendingCommand) }) }
  },
  retryPending() {
    if (this.pendingCommand) return this.perform(this.pendingCommand.payload)
  },
  submitNotice() {
    const form = this.data.form
    const input = { ...form, predicate: 'availability', visibility: 'public', validTo: form.validTo.trim() || null,
      sourceUrl: form.sourceUrl.trim() || undefined,
      publishedAt: form.publishedAt.trim() || null, evidenceRefs: [`${form.sourceId}:text:0-${form.evidenceText.length}`] }
    return this.perform({ action: 'ingest', input })
  },
  reviewNotice(event) {
    return this.perform({ action: 'review', factId: event.currentTarget.dataset.id, decision: event.currentTarget.dataset.decision })
  },
  revokeNotice(event) { return this.perform({ action: 'revoke', factId: event.currentTarget.dataset.id }) }
}))
