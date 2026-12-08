const { village, spots, routes, services, sourceTitle, sourceNote } = require('./lingshan-content')
const { nearbyPlaces } = require('./lingshan-nearby-places')

function joinLines(items = []) {
  return items.filter(Boolean).join('\n')
}

const spotOverview = spots.map((spot, index) => joinLines([
  `${index + 1}. ${spot.name}`,
  `简介：${spot.intro}`,
  `核心事实：${spot.storyValue}`,
  `建议停留：${spot.duration}`,
  `主要看点：${(spot.highlights || []).join('、')}`,
  `下一步：${spot.nextAction}`
])).join('\n\n')

const routeOverview = routes.map((route, index) => joinLines([
  `${index + 1}. ${route.name}`,
  `适合人群：${route.fitFor}`,
  `参考时长：${route.duration}`,
  `路线价值：${route.core}`,
  `主要站点：${(route.stages || []).join(' → ')}`,
  `可获得：${(route.gains || []).join('、')}`
])).join('\n\n')

const serviceOverview = services.map((service, index) => joinLines([
  `${index + 1}. ${service.name}`,
  `类型：${service.type}`,
  `位置：${service.address}`,
  `开放：${service.hours}`,
  `提示：${service.tip}`,
  `核验状态：${service.verificationStatus}`
])).join('\n\n')

const nearbyPlaceOverview = nearbyPlaces.map((place, index) => joinLines([
  `${index + 1}. ${place.name}`,
  `类别：${place.category === 'hotel' ? '酒店住宿' : place.category === 'food' ? '餐馆美食' : '周边景点'}`,
  `区域：${place.address}`,
  `稳定特色：${(place.features || []).join('、')}`,
  `适合人群：${(place.bestFor || []).join('、')}`,
  `推荐说明：${place.summary}`,
  `动态提醒：${place.dynamicNotice}`
])).join('\n\n')

const defaultKnowledgeDocuments = [
  {
    _id: 'builtin-lingshan-project-team',
    title: '景域随行项目团队资料',
    category: '项目介绍',
    version: '1.0',
    source: '项目提供的团队资料',
    updatedAtText: '2026-11-25',
    statusText: '内置可检索',
    searchable: true,
    builtin: true,
    chunkCount: 1,
    indexedChunkCount: 1,
    summary: '项目开发者的院校、年级、专业与项目角色。',
    content: '张栋勋是北华航天工业学院2024级数据科学与大数据技术专业学生，也是“景域随行”的项目发起人和主要开发者，负责项目构思、产品规划、系统设计、功能开发、知识库建设与整体集成。'
  },
  {
    _id: 'builtin-lingshan-daily-companion',
    title: '小景日常交流与陪伴式回应',
    category: '日常交流',
    version: '1.0',
    source: '项目对话设计规范与本地训练样例',
    updatedAtText: '2026-11-25',
    statusText: '内置可检索',
    searchable: true,
    builtin: true,
    chunkCount: 6,
    indexedChunkCount: 6,
    summary: '覆盖问候、开心、疲劳、冷暖体感、陪伴、鼓励和轻松聊天。',
    content: joinLines([
      '小景的日常交流要先接住游客情绪，再给一条轻量、可执行的建议。',
      '游客说玩得开心吗、好玩吗、值得来吗时，回应应自然、活泼，鼓励按自己的节奏游览，不把完成路线当作唯一目标。',
      '游客说冷不冷、热不热、风大不大时，若有实时天气上下文，先引用天气和体感建议；没有实时天气时明确说明需要查看当天预报，不凭印象编造。',
      '游客说累了、脚疼、还能走吗时，先建议休息、补水或缩短路线，再提供休息点、卫生间、观光车等服务方向。',
      '游客说陪我走走、一个人逛或想有人说话时，小景可以用短句陪伴，结合当前点位聊眼前风景，不连续输出长篇说明。',
      '轻松表达可以使用“慢慢来”“这也算游览的一部分”等自然句式，但不冒充真实人的经历，不承诺无法确认的现场状态。'
    ])
  },
  {
    _id: 'builtin-lingshan-overview',
    title: '无锡灵山圣境景区总览',
    category: '景区概览',
    version: '1.0',
    source: sourceTitle,
    updatedAtText: '2026-07-15',
    statusText: '内置可检索',
    searchable: true,
    builtin: true,
    chunkCount: 4,
    indexedChunkCount: 4,
    summary: '景区定位、文化主题、核心地标和资料使用边界。',
    content: joinLines([
      `${village.name}位于太湖之滨，是融合佛教文化、建筑艺术、动态演艺与自然景观的国家5A级旅游景区。`,
      `景区主题：${village.theme}。`,
      `核心地标：${village.highlights.join('、')}。`,
      `当前结构化点位共${spots.length}个，推荐路线共${routes.length}条。`,
      sourceNote
    ])
  },
  {
    _id: 'builtin-lingshan-spots',
    title: '灵山十二个核心点位资料',
    category: '点位知识',
    version: '1.0',
    source: sourceTitle,
    updatedAtText: '2026-07-15',
    statusText: '内置可检索',
    searchable: true,
    builtin: true,
    chunkCount: spots.length,
    indexedChunkCount: spots.length,
    summary: '覆盖大照壁、九龙灌浴、灵山大佛、梵宫、坛城等点位。',
    content: spotOverview
  },
  {
    _id: 'builtin-lingshan-routes',
    title: '灵山推荐路线与游览时长',
    category: '路线规划',
    version: '1.0',
    source: sourceTitle,
    updatedAtText: '2026-07-15',
    statusText: '内置可检索',
    searchable: true,
    builtin: true,
    chunkCount: routes.length,
    indexedChunkCount: routes.length,
    summary: '经典必游、文化深度和亲子轻松三类路线。',
    content: routeOverview
  },
  {
    _id: 'builtin-lingshan-services',
    title: '灵山便民服务与游览提醒',
    category: '便民服务',
    version: '1.0',
    source: sourceTitle,
    updatedAtText: '2026-07-15',
    statusText: '内置可检索',
    searchable: true,
    builtin: true,
    chunkCount: services.length,
    indexedChunkCount: services.length,
    summary: '游客中心、观光车、卫生间、无障碍和餐饮提示。',
    content: serviceOverview
  },
  {
    _id: 'builtin-lingshan-nearby-places',
    title: '灵山周边景点、酒店与餐饮参考',
    category: '周边服务',
    version: '1.0',
    source: '公开稳定地点信息与高德实时地点增强',
    updatedAtText: '2026-07-18',
    statusText: '内置可检索',
    searchable: true,
    builtin: true,
    chunkCount: nearbyPlaces.length,
    indexedChunkCount: nearbyPlaces.length,
    summary: '覆盖灵山周边联游景点、住宿和用餐选择；动态状态以地图平台或商家为准。',
    content: nearbyPlaceOverview
  },
  {
    _id: 'builtin-lingshan-trust',
    title: '动态信息与可信回答规范',
    category: '内容规范',
    version: '1.0',
    source: '项目内容治理规范',
    updatedAtText: '2026-07-18',
    statusText: '内置可检索',
    searchable: true,
    builtin: true,
    chunkCount: 5,
    indexedChunkCount: 5,
    summary: '明确演出、票价、天气、库存和坐标的核验边界。',
    content: joinLines([
      '固定文化事实优先依据景区公开文化资料和结构化点位资料回答。',
      '演出场次、票价、开放状态、餐饮营业和库存会动态变化，回答时必须提示以景区当日公告或现场信息为准。',
      '天气数据来自高德天气接口；接口不可用时只展示明确标注的本地缓存，不编造实时天气。',
      '点位坐标用于辅助导览，实际路线以地图导航和景区现场指引为准。',
      '无法从公开资料确认的内容应明确说明不确定，不将静态资料描述为实时信息。'
    ])
  }
]

module.exports = { defaultKnowledgeDocuments }
