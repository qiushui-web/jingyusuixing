const DAY_MS = 24 * 60 * 60 * 1000

const serviceCategories = ['路线规划', '景点讲解', '演出公告', '周边服务', '便民设施', '天气与穿着']
const serviceEntries = ['首页', '发现', '路线', '景点详情', '小景问答']
const sentiments = ['positive', 'neutral', 'neutral', 'positive', 'negative']
const feedbackTopics = ['路线体验', '讲解内容', '信息时效', '设施服务', '语音体验']
const collectionSources = ['景点资料', '景区公告', '周边餐饮', '周边住宿', '设施服务', '地图点位']

function countBy(items, key, labels) {
  const counts = new Map(labels.map(label => [label, 0]))
  items.forEach(item => counts.set(item[key], (counts.get(item[key]) || 0) + 1))
  return [...counts].map(([name, count]) => ({ name, count }))
}

function buildAdminDashboardDemoData(now = Date.now(), periodDays = 30) {
  const period = periodDays === 7 ? 7 : 30
  const users = Array.from({ length: 320 }, (_, index) => `demo-visitor-${String(index + 1).padStart(3, '0')}`)
  const interactions = Array.from({ length: 1280 }, (_, index) => {
    const visitorIndex = index % users.length
    const daysAgo = (index * 17) % 30
    const latencyMs = 720 + (index * 431) % 6500
    return {
      visitorId: users[visitorIndex],
      createdAt: now - daysAgo * DAY_MS - (index * 3791) % DAY_MS,
      category: serviceCategories[index % serviceCategories.length],
      entry: serviceEntries[index % serviceEntries.length],
      sentiment: sentiments[index % sentiments.length],
      latencyMs,
      responseStatus: latencyMs > 5000 ? 'slow' : 'success',
      hasKnowledgeSource: index % 5 !== 0
    }
  })
  const feedback = Array.from({ length: 120 }, (_, index) => ({
    createdAt: now - (index * 11) % 30 * DAY_MS - (index * 7919) % DAY_MS,
    rating: [5, 4, 5, 4, 3, 5, 4, 5, 2, 4][index % 10],
    topic: feedbackTopics[index % feedbackTopics.length],
    status: ['已分析', '已分析', '待复核', '处理中'][index % 4]
  }))
  const collectionTasks = Array.from({ length: 90 }, (_, index) => ({
    createdAt: now - (index * 7) % 30 * DAY_MS - (index * 1237) % DAY_MS,
    source: collectionSources[index % collectionSources.length],
    status: index % 13 === 0 ? 'failed' : index % 9 === 0 ? 'pending' : 'success',
    updated: 2 + index % 18
  }))
  const scopedInteractions = interactions.filter(item => item.createdAt >= now - period * DAY_MS)
  const scopedFeedback = feedback.filter(item => item.createdAt >= now - period * DAY_MS)
  const scopedTasks = collectionTasks.filter(item => item.createdAt >= now - period * DAY_MS)
  const dailyTrend = Array.from({ length: period }, (_, index) => {
    const daysAgo = period - index - 1
    const dayInteractions = scopedInteractions.filter(item => Math.floor((now - item.createdAt) / DAY_MS) === daysAgo)
    return {
      key: `day-${index}`,
      label: `${period - daysAgo}日`,
      count: dayInteractions.length,
      visitorCount: new Set(dayInteractions.map(item => item.visitorId)).size
    }
  })
  const collectionDailyTrend = Array.from({ length: period }, (_, index) => {
    const daysAgo = period - index - 1
    return {
      key: `job-${index}`,
      label: `${period - daysAgo}日`,
      count: scopedTasks.filter(item => Math.floor((now - item.createdAt) / DAY_MS) === daysAgo).length
    }
  })
  const ratingDistribution = [1, 2, 3, 4, 5].map(rating => ({ name: `${rating}分`, count: scopedFeedback.filter(item => item.rating === rating).length }))
  const ratingTotal = scopedFeedback.length
  const averageRating = ratingTotal
    ? Math.round(scopedFeedback.reduce((sum, item) => sum + item.rating, 0) / ratingTotal * 10) / 10
    : 0
  const validLatency = scopedInteractions.map(item => item.latencyMs).sort((a, b) => a - b)
  const avgLatencyMs = validLatency.length
    ? Math.round(validLatency.reduce((sum, value) => sum + value, 0) / validLatency.length)
    : 0
  const responseUnder5sRate = validLatency.length
    ? Math.round(validLatency.filter(value => value <= 5000).length / validLatency.length * 1000) / 10
    : 0
  const successCount = scopedTasks.filter(item => item.status === 'success').length
  const latencyBands = [
    { name: '1秒内', min: 0, max: 1000 }, { name: '1-3秒', min: 1000, max: 3000 },
    { name: '3-5秒', min: 3000, max: 5000 }, { name: '超过5秒', min: 5000, max: Infinity }
  ]

  return {
    dataMode: 'demo',
    generatedAt: now,
    periodDays: period,
    meta: {
      visitorCount: new Set(scopedInteractions.map(item => item.visitorId)).size,
      interactionCount: scopedInteractions.length,
      feedbackCount: ratingTotal,
      collectionTaskCount: scopedTasks.length
    },
    metrics: {
      serviceCount: scopedInteractions.length,
      activeUsers: new Set(scopedInteractions.map(item => item.visitorId)).size,
      avgLatencyMs,
      responseUnder5sRate,
      satisfaction: averageRating,
      reviewCount: ratingTotal,
      collectionSuccessRate: scopedTasks.length ? Math.round(successCount / scopedTasks.length * 1000) / 10 : 0,
      staleContentCount: 7
    },
    dailyTrend,
    latencyDistribution: latencyBands.map(band => ({ name: band.name, count: scopedInteractions.filter(item => item.latencyMs >= band.min && item.latencyMs < band.max).length })),
    knowledgeCoverageDistribution: countBy(scopedInteractions, 'hasKnowledgeSource', [true, false]).map(item => ({ name: item.name ? '有资料依据' : '待补充资料', count: item.count })),
    categoryDistribution: countBy(scopedInteractions, 'category', serviceCategories),
    entryDistribution: countBy(scopedInteractions, 'entry', serviceEntries),
    sentimentDistribution: countBy(scopedInteractions, 'sentiment', ['positive', 'neutral', 'negative']),
    ratingDistribution,
    ratingTrend: Array.from({ length: period }, (_, index) => {
      const daysAgo = period - index - 1
      const dayFeedback = scopedFeedback.filter(item => Math.floor((now - item.createdAt) / DAY_MS) === daysAgo)
      return {
        key: `rating-${index}`,
        label: `${period - daysAgo}日`,
        count: dayFeedback.length,
        average: dayFeedback.length ? Math.round(dayFeedback.reduce((sum, item) => sum + item.rating, 0) / dayFeedback.length * 10) / 10 : 0
      }
    }),
    feedbackTopicDistribution: countBy(scopedFeedback, 'topic', feedbackTopics),
    feedbackStatusDistribution: countBy(scopedFeedback, 'status', ['待复核', '处理中', '已分析']),
    collectionDailyTrend,
    collectionStatusDistribution: countBy(scopedTasks, 'status', ['success', 'failed', 'pending']),
    collectionSourceDistribution: countBy(scopedTasks, 'source', collectionSources),
    knowledgeStatusDistribution: [
      { name: '可检索', count: 38 }, { name: '待索引', count: 6 },
      { name: '待审核', count: 3 }, { name: '需更新', count: 7 }
    ],
    agentStageDistribution: [
      { name: '知识检索', count: scopedInteractions.length },
      { name: '行程规划', count: Math.round(scopedInteractions.length * 0.62) },
      { name: '周边服务', count: Math.round(scopedInteractions.length * 0.31) },
      { name: '答复生成', count: scopedInteractions.length }
    ]
  }
}

module.exports = { buildAdminDashboardDemoData }
