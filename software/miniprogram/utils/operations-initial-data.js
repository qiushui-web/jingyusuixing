const DAY_MS = 24 * 60 * 60 * 1000
const { buildVisitorJourneyFixtures } = require('../data/experience/visitor-journey-fixtures')

function buildInitialOperationsData(now = Date.now()) {
  const fixtures = buildVisitorJourneyFixtures(now)
  const logs = fixtures.logs
  const reviews = fixtures.reviews
  const sentiment = logs.reduce((result, item) => {
    result[item.sentiment] = (result[item.sentiment] || 0) + 1
    return result
  }, { positive: 0, neutral: 0, negative: 0 })
  const categories = logs.reduce((result, item) => {
    result[item.category] = (result[item.category] || 0) + 1
    return result
  }, {})
  const dailyTrend = Array.from({ length: 7 }, (_, index) => {
    const dayIndex = 6 - index
    const dayLogs = logs.filter((item) => Math.floor((now - item.createdAt) / DAY_MS) === dayIndex)
    return { key: `d${index + 1}`, label: index === 6 ? '今天' : `${dayIndex}日前`, count: dayLogs.length }
  })
  const hotQuestions = [
    ['路线推荐', logs.filter((item) => item.flowStage === 'route_recommendation').length],
    ['演出场次', logs.filter((item) => item.flowStage === 'notice_lookup').length],
    ['周边餐饮住宿', logs.filter((item) => item.flowStage === 'nearby_search').length],
    ['天气与穿着', logs.filter((item) => item.flowStage === 'weather_advice').length],
    ['无障碍与休息', logs.filter((item) => item.flowStage === 'accessibility_help').length],
    ['点位文化讲解', logs.filter((item) => item.flowStage === 'knowledge_qa').length]
  ].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count)
  const avgLatencyMs = Math.round(logs.reduce((sum, item) => sum + item.latencyMs, 0) / Math.max(1, logs.length))
  const responseUnder5sRate = Math.round(logs.filter((item) => item.latencyMs <= 5000).length / Math.max(1, logs.length) * 1000) / 10
  return {
    generatedAt: now,
    dataMode: fixtures.dataMode,
    dataModeLabel: fixtures.dataModeLabel,
    dataModeNote: fixtures.dataModeNote,
    analyticsSampleSize: logs.length,
    serviceCount: logs.length,
    serviceChangeRate: 0,
    satisfaction: Math.round(reviews.reduce((sum, item) => sum + item.rating, 0) / Math.max(1, reviews.length) * 10) / 10,
    avgLatencyMs,
    responseUnder5sRate,
    activeUsers: new Set(logs.map((item) => item.anonymousUserId)).size,
    placeCount: 42,
    reviewCount: reviews.length,
    bookingCount: 9,
    builtinKnowledgeCount: 6,
    cloudDocumentCount: 0,
    sentiment,
    dailyTrend,
    hotQuestions,
    categoryDistribution: Object.entries(categories).map(([name, count]) => ({ name, count })),
    recentLogs: logs.slice().sort((a, b) => b.createdAt - a.createdAt).slice(0, 50),
    recentReviews: reviews,
    documents: [],
    indexedKnowledgeCount: 6,
    pendingKnowledgeCount: 0,
    pendingTasks: [
      { id: 'knowledge-refresh', tone: 'info', title: '复核演出场次资料', detail: '九龙灌浴相关咨询较多，建议每日开放前检查公告。', action: 'knowledge' },
      { id: 'route-accessibility', tone: 'warn', title: '补充少走路路线说明', detail: '长辈与腿疼游客咨询占比上升。', action: 'route' },
      { id: 'source-refresh', tone: 'normal', title: '刷新周边地点数据', detail: '高德地点采集建议保持 12 小时更新周期。', action: 'poi' }
    ],
    alertItems: [
      { id: 'demo-mode', tone: 'info', title: '当前为比赛演示数据', detail: '真实咨询产生后将自动切换为云端实时数据。' },
      { id: 'tts-check', tone: 'normal', title: '建议演示前检查语音链路', detail: '确认 Edge TTS、音频下载和首帧播放均正常。' }
    ],
    suggestions: [
      '路线推荐、演出场次和天气建议是当前最常见的三类咨询。',
      '知识检索类问题均返回来源，周边地点类问题优先显示数据更新时间。',
      '建议继续补充无障碍设施、休息点与雨天路线的结构化资料。'
    ],
    qualityEvidence: {
      responseTargetMs: 5000,
      responseUnder5sRate,
      accuracyTarget: 90,
      migrationDestinations: 1,
      privacyMode: '匿名统计',
      evidenceNote: '模拟首页、发现、路线、点位详情与聊天入口的使用场景；响应耗时及评分均为合成样本，不代表实测效果',
      metricNotes: {
        latency: '端到端问答耗时，不含管理员页面加载',
        accuracy: '目标值，需以离线评测集和线上反馈共同验证',
        sample: `当前演示样本 ${logs.length} 条`
      }
    }
  }
}

function buildInitialCollectorData(now = Date.now()) {
  const sources = [
    { _id: 'experience-source-1', sourceKey: 'lingshan-hotel', name: '灵山周边住宿', refreshHours: 12, lastStatus: 'completed' },
    { _id: 'experience-source-2', sourceKey: 'lingshan-food', name: '灵山周边餐饮', refreshHours: 12, lastStatus: 'completed' },
    { _id: 'experience-source-3', sourceKey: 'lingshan-service', name: '灵山便民服务', refreshHours: 24, lastStatus: 'completed' },
    { _id: 'experience-source-4', sourceKey: 'lingshan-scenic', name: '灵山文化景点', refreshHours: 24, lastStatus: 'completed' }
  ]
  const items = [
    { externalId: 'experience-poi-1', category: 'scenic', name: '灵山梵宫', distance: '约 620 米', address: '灵山胜境景区内', rating: 4.8, latitude: 31.41765, longitude: 120.09172 },
    { externalId: 'experience-poi-2', category: 'food', name: '灵山蔬食馆', distance: '约 780 米', address: '灵山胜境景区附近', rating: 4.6, cost: 68, latitude: 31.41486, longitude: 120.09512 },
    { externalId: 'experience-poi-3', category: 'hotel', name: '无锡灵山精舍', distance: '约 1.4 公里', address: '马山灵山路', rating: 4.7, latitude: 31.40983, longitude: 120.09104 },
    { externalId: 'experience-poi-4', category: 'service', name: '灵山游客中心', distance: '约 320 米', address: '景区入口区域', rating: 4.5, latitude: 31.41274, longitude: 120.09418 },
    { externalId: 'experience-poi-5', category: 'service', name: '景区东侧停车场', distance: '约 560 米', address: '灵山路东侧', rating: 4.4, latitude: 31.41196, longitude: 120.09708 }
  ]
  return {
    sources,
    jobs: [{ _id: 'experience-job-1', status: 'completed', fetched: 42, created: 8, updated: 12, unchanged: 20, skipped: 2, finishedAt: now - 45 * 60 * 1000 }],
    errors: [],
    stats: { activeCount: 42, staleCount: 2 },
    items
  }
}

module.exports = { buildInitialOperationsData, buildInitialCollectorData }
