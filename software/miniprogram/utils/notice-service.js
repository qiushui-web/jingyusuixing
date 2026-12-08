const { cloud: weChatCloud } = require('./finclip-platform')
const store = require('./runtime-store')
const { getVillageSpots } = require('./village-registry')
const labels = { closed: '公告显示临时关闭', open: '公告显示开放', conflict: '公告存在冲突，请核实', unknown: '开放状态待核实' }
const scenicAreaId = 'wuxi-lingshan-scenic-area'
function enabled() { return store.getState().noticeResearchEnabled === true }
function callNotices(data) {
  if (!weChatCloud || typeof weChatCloud.callFunction !== 'function') return Promise.reject(new Error('CLOUD_UNAVAILABLE'))
  let timer
  const request = weChatCloud.callFunction({ name: 'notices', data: { ...data, scenicAreaId } }).then((response) => {
    const result = response && response.result
    if (!result || result.success !== true) throw new Error(result && result.error || 'NOTICE_SERVICE_UNAVAILABLE')
    return result
  })
  return Promise.race([request, new Promise((resolve, reject) => { timer = setTimeout(() => reject(new Error('NOTICE_TIMEOUT')), 6000) })])
    .finally(() => clearTimeout(timer))
}
function fresh(snapshot, now = Date.now()) {
  return Boolean(snapshot && snapshot.success === true && snapshot.views && Array.isArray(snapshot.views.discover)
    && ['discover', 'qa', 'route'].every(key => Array.isArray(snapshot.views[key]) && snapshot.views[key].every(row => row && typeof row.entityId === 'string'))
    && Array.isArray(snapshot.evidence) && typeof snapshot.views.knowledgeSnapshotId === 'string'
    && Number.isFinite(Date.parse(snapshot.asOf)) && Date.parse(snapshot.asOf) <= now + 10000
    && Date.parse(snapshot.validUntil) > now && Date.parse(snapshot.validUntil) <= Date.parse(snapshot.asOf) + 30000)
}
function decorateFeed(feed, snapshot, now = Date.now()) {
  const valid = fresh(snapshot, now)
  return feed.map((item) => {
    const { noticeState, noticeLabel, noticeSource, noticePublishedAt, noticeEvidence, knowledgeSnapshotId, ...base } = item
    if (!enabled() || !/^ls-0(0[1-9]|1[0-2])$/.test(item.id)) return base
    const row = valid && snapshot.views.discover.find((entry) => entry.entityId === item.id)
    const state = row && Object.prototype.hasOwnProperty.call(labels, row.state) ? row.state : 'unknown'
    const sources = valid ? snapshot.evidence.filter((entry) => entry.entityId === item.id) : []
    return { ...base, noticeState: state, noticeLabel: labels[state], noticeSource: sources.map((entry) => entry.sourceTitle).join('、'),
      noticePublishedAt: sources.map((entry) => entry.publishedAt || '发布时间未提供').join('、'),
      noticeEvidence: sources.flatMap((entry) => entry.evidenceRefs || []), knowledgeSnapshotId: valid ? snapshot.views.knowledgeSnapshotId : '' }
  })
}
async function publicSnapshot() {
  if (!enabled()) return null
  const result = await callNotices({ action: 'publicSnapshot' })
  if (!fresh(result)) throw new Error('STALE_NOTICE_SNAPSHOT')
  return result
}
function openingQuestion(message) {
  if (/轮椅|婴儿车|无障碍|坡道|明天|明日|后天|昨天|周末|下周/.test(message)) return []
  if (!enabled() || !/开放|关闭|开门|关门|能进|能去|营业/.test(message)) return []
  return getVillageSpots(scenicAreaId).filter(spot => String(message).includes(spot.name)
    || (spot.name === '灵山梵宫' && String(message).includes('梵宫')))
}
async function answerOpeningQuestion(message) {
  const spots = openingQuestion(message)
  if (!spots.length) return null
  let snapshot = null
  try { snapshot = await publicSnapshot() } catch (error) { /* Unknown state is the public fallback. */ }
  const rows = decorateFeed(spots, snapshot)
  const openingReply = {
    open: '目前显示开放，临时调整以现场为准。',
    closed: '目前临时关闭，建议先去其他景点。',
    conflict: '目前还不能确定是否开放，出发前可以问一下现场工作人员。',
    unknown: '我现在还不能确认是否开放，出发前可以问一下现场工作人员。'
  }
  return { reply: rows.map(row => `${row.name}这边，${openingReply[row.noticeState]}`).join('\n'),
    action: { type: 'none', label: '查看公告状态' }, scene: 'notice-status', autoRunAction: false,
    localFallback: !snapshot, knowledgeSnapshotId: snapshot ? snapshot.views.knowledgeSnapshotId : '',
    sources: snapshot ? snapshot.evidence.filter(entry => spots.some(spot => spot.id === entry.entityId)) : [] }
}
async function canGuide(entityId) {
  if (!enabled() || !/^ls-0(0[1-9]|1[0-2])$/.test(entityId)) return true
  let snapshot
  try { snapshot = await publicSnapshot() } catch (error) { snapshot = null }
  const row = fresh(snapshot) && snapshot.views.route.find(item => item.entityId === entityId)
  if (row && row.decision === 'allow') return true
  wx.showToast({ title: row && row.decision === 'exclude' ? '公告显示临时关闭，请选择其他地点' : '开放状态待核实，请向现场确认后再导览', icon: 'none' })
  return false
}
async function nextGuideStop(orderedStops) {
  if (!enabled()) return orderedStops[0] || null
  let snapshot
  try { snapshot = await publicSnapshot() } catch (error) { snapshot = null }
  const next = fresh(snapshot) && orderedStops.find(spot => snapshot.views.route.some(row => row.entityId === spot.id && row.decision === 'allow'))
  if (next) return next
  wx.showToast({ title: '暂无已核实开放的下一站，请向现场确认', icon: 'none' })
  return null
}
module.exports = { enabled, callNotices, fresh, decorateFeed, publicSnapshot, labels, openingQuestion, answerOpeningQuestion, canGuide, nextGuideStop }
