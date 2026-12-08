const DAY_MS = 24 * 60 * 60 * 1000
const questionKeywords = [
  '灵山大佛', '九龙灌浴', '灵山梵宫', '五印坛城', '祥符禅寺', '曼飞龙塔',
  '演出', '路线', '卫生间', '停车', '餐饮', '酒店', '观光车', '门票',
  '开放时间', '休息', '拍照', '无障碍', '讲解', '定位'
]

function countBy(items, valueOf, labels) {
  const counts = new Map(labels.map((label) => [label, 0]))
  items.forEach((item) => {
    const label = valueOf(item)
    counts.set(label, (counts.get(label) || 0) + 1)
  })
  return [...counts].map(([name, count]) => ({ name, count }))
}

function classifyReviewTopic(review) {
  const content = String(review && (review.content || review.text) || '')
  const topics = [
    ['路线体验', /路线|步行|导航|路程/], ['讲解内容', /讲解|介绍|文化|语音/],
    ['信息时效', /开放|场次|及时|更新|时间/], ['设施服务', /设施|卫生间|休息|无障碍|游客中心/],
    ['服务体验', /方便|清楚|体验|服务|建议/]
  ]
  return (topics.find(([, pattern]) => pattern.test(content)) || ['其他反馈'])[0]
}

function buildHotDemandDistribution(logs = []) {
  const counts = new Map()
  logs.forEach((log) => {
    const question = String(log && log.question || '').trim()
    if (!question) return
    const matched = questionKeywords.filter((keyword) => question.includes(keyword))
    const labels = matched.length ? matched : ['其他需求']
    labels.forEach((label) => counts.set(label, (counts.get(label) || 0) + 1))
  })
  return [...counts].sort((left, right) => right[1] - left[1]).slice(0, 10).map(([name, count]) => ({ name, count }))
}

function buildAdminDashboardAnalytics({ logs = [], feedback = [], reviews = [], now = Date.now(), periodDays = 7 }) {
  const period = Number(periodDays) === 30 ? 30 : 7
  const since = now - period * DAY_MS
  const scopedLogs = logs.filter((item) => Number(item.createdAt || 0) >= since)
  const scopedFeedback = feedback.filter((item) => Number(item.createdAt || 0) >= since)
  const scopedReviews = reviews.filter((item) => Number(item.createdAt || 0) >= since && item.status !== 'hidden')
  const validLatency = scopedLogs.filter((item) => Number(item.latencyMs || 0) > 0)
  const dailyTrend = Array.from({ length: period }, (_, index) => {
    const start = now - (period - index) * DAY_MS
    const end = now - (period - index - 1) * DAY_MS
    const dayLogs = scopedLogs.filter((item) => Number(item.createdAt || 0) >= start && Number(item.createdAt || 0) < end)
    const dayReviews = scopedReviews.filter((item) => Number(item.createdAt || 0) >= start && Number(item.createdAt || 0) < end)
    return { name: `${index + 1}日`, count: dayLogs.length, visitorCount: new Set(dayLogs.map((item) => item.anonymousUserId).filter(Boolean)).size, average: dayReviews.length ? Math.round(dayReviews.reduce((sum, item) => sum + Number(item.rating || 0), 0) / dayReviews.length * 10) / 10 : 0 }
  })
  const ratings = scopedReviews.map((item) => Number(item.rating || 0)).filter((rating) => rating >= 1 && rating <= 5)
  const reviewAnalytics = {
    sampleSize: scopedReviews.length,
    averageRating: ratings.length ? Math.round(ratings.reduce((sum, value) => sum + value, 0) / ratings.length * 10) / 10 : 0,
    ratingDistribution: [1, 2, 3, 4, 5].map((rating) => ({ name: `${rating}分`, count: ratings.filter((value) => value === rating).length })),
    dailyTrend,
    topicSampleSize: scopedReviews.length,
    topicDistribution: countBy(scopedReviews, classifyReviewTopic, ['路线体验', '讲解内容', '信息时效', '设施服务', '服务体验', '其他反馈']),
    statusDistribution: countBy(scopedReviews, (item) => item.status === 'published' ? '已发布' : (item.status || '待处理'), ['已发布', '待审核', '待处理'])
  }
  const entryNames = { home: '首页', discover: '发现', route: '路线', assistant: '小景问答', scenic_detail: '景点详情', service_hub: '便民服务', bookings: '预订意向', other: '其他入口' }
  return {
    entryDistribution: countBy(scopedLogs, (item) => item.entry && entryNames[item.entry] ? item.entry : 'other', Object.keys(entryNames)).map(({ name, count }) => ({ name: entryNames[name], count })),
    latencyDistribution: [['1秒内', (value) => value <= 1000], ['1-3秒', (value) => value > 1000 && value <= 3000], ['3-5秒', (value) => value > 3000 && value <= 5000], ['超过5秒', (value) => value > 5000]].map(([name, match]) => ({ name, count: validLatency.filter((item) => match(Number(item.latencyMs))).length })),
    knowledgeCoverageDistribution: countBy(scopedLogs, (item) => item.hasKnowledgeSource ? '有资料依据' : '待补充资料', ['有资料依据', '待补充资料']),
    dailyTrend,
    reviewAnalytics,
    feedbackCount: scopedFeedback.length,
    feedbackStatusDistribution: scopedFeedback.length
      ? countBy(scopedFeedback, (item) => item.status || '待处理', ['待处理', '处理中', '已完成'])
      : countBy(scopedReviews, (item) => item.status === 'published' ? '已完成' : '待处理', ['待处理', '处理中', '已完成'])
  }
}

module.exports = { buildAdminDashboardAnalytics, buildHotDemandDistribution }
