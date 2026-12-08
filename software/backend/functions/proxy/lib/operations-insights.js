const ALLOWED_LABELS = new Set([
  '路线规划', '景点讲解', '演出公告', '周边服务', '便民设施', '天气与穿着',
  '首页', '发现', '路线', '景点详情', '小景问答',
  '路线体验', '讲解内容', '信息时效', '设施服务', '语音体验',
  '待复核', '处理中', '已分析', 'success', 'failed', 'pending',
  '景点资料', '景区公告', '周边餐饮', '周边住宿', '地图点位',
  '可检索', '待索引', '待审核', '需更新', '1秒内', '1-3秒', '3-5秒', '超过5秒',
  '有资料依据', '待补充资料', '正面', '中性', '负面', '1分', '2分', '3分', '4分', '5分'
  , '导览', '便民服务', '研学', '问答', '综合', '其他入口',
  '路线体验', '服务体验', '其他反馈', '已发布', '待处理', '其他需求', '索引待确认'
])

const METRIC_KEYS = [
  'serviceCount', 'activeUsers', 'avgLatencyMs', 'responseUnder5sRate',
  'ratingAverage', 'ratingSampleCount', 'reviewSampleCount',
  'collectionTaskCount', 'collectionSuccessRate', 'staleContentCount'
]

const DISTRIBUTION_KEYS = [
  'dailyTrend', 'visitorTrend', 'serviceCategories', 'serviceEntries', 'hotQuestions',
  'ratingDistribution', 'ratingTrend', 'feedbackTopics', 'feedbackStatus',
  'responseLatency', 'knowledgeCoverage', 'collectionTrend', 'collectionSources', 'knowledgeStatus'
]

const SYSTEM_PROMPT = [
  '你是景区运营分析助手。你只能依据输入的匿名汇总指标进行判断，不得把模拟演示数据描述成真实运营数据。',
  '不得推断输入未提供的原因、游客身份、收入、转化率或经营结果。样本量不足时明确说明局限，不给出确定性结论。',
  '建议必须对应输入中的具体指标或分布。区分观察事实与建议，不重复堆砌数字。',
  '只返回JSON对象，格式为{"summary":"...","observations":[{"title":"...","evidence":"..."}],"actions":[{"priority":"高|中|低","action":"...","basis":"..."}],"limitations":"..."}。最多3条观察和3条建议，不要Markdown代码围栏。'
].join('')

function numericValue(value) {
  const number = Number(value)
  return Number.isFinite(number) ? Math.max(0, Math.min(1000000000, number)) : 0
}

function normalizeOperationsMetrics(input = {}) {
  const metrics = {}
  METRIC_KEYS.forEach((key) => {
    if (input.metrics && Object.prototype.hasOwnProperty.call(input.metrics, key)) metrics[key] = numericValue(input.metrics[key])
  })
  const distributions = {}
  DISTRIBUTION_KEYS.forEach((key) => {
    const items = input.distributions && input.distributions[key]
    if (!Array.isArray(items)) return
    distributions[key] = items.slice(0, 30).flatMap((item) => {
      const name = String(item && item.name || '').slice(0, 40)
      if (!ALLOWED_LABELS.has(name) && !/^\d{1,2}日$/.test(name)) return []
      return [{ name, count: numericValue(item.count), ...(item.average === undefined ? {} : { average: numericValue(item.average) }) }]
    })
  })
  const periodDays = Number(input.periodDays) === 7 ? 7 : 30
  const section = ['service', 'collection', 'quality', 'feedback'].includes(input.section) ? input.section : 'service'
  const dataMode = input.dataMode === 'demo' ? 'demo' : 'live'
  return { section, dataMode, periodDays, metrics, distributions }
}

function buildOperationsAnalysisMessages(input) {
  const normalized = normalizeOperationsMetrics(input)
  return [
    { role: 'system', content: SYSTEM_PROMPT },
    { role: 'user', content: JSON.stringify(normalized) }
  ]
}

function parseOperationsAnalysis(content) {
  const text = String(content || '').trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '')
  const value = JSON.parse(text)
  if (!value || typeof value !== 'object' || typeof value.summary !== 'string' || !Array.isArray(value.observations) || !Array.isArray(value.actions)) {
    throw new Error('operations_analysis_invalid_response')
  }
  return {
    summary: value.summary.slice(0, 500),
    observations: value.observations.slice(0, 3).map((item) => ({ title: String(item.title || '').slice(0, 80), evidence: String(item.evidence || '').slice(0, 240) })),
    actions: value.actions.slice(0, 3).map((item) => ({
      priority: ['高', '中', '低'].includes(item.priority) ? item.priority : '中',
      action: String(item.action || '').slice(0, 180),
      basis: String(item.basis || '').slice(0, 240)
    })),
    limitations: String(value.limitations || '').slice(0, 300)
  }
}

module.exports = { normalizeOperationsMetrics, buildOperationsAnalysisMessages, parseOperationsAnalysis }
