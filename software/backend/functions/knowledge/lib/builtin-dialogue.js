const villageId = 'wuxi-lingshan-scenic-area'
const { dailyConversation } = require('./daily-conversation')

const builtinDialogueChunks = [
  {
    _id: 'builtin-project-team-profile',
    documentId: 'builtin-lingshan-project-team',
    villageId,
    title: '景域随行项目开发者资料',
    headingPath: '项目介绍 / 开发者',
    content: '张栋勋是北华航天工业学院2024级数据科学与大数据技术专业学生，也是“景域随行”的项目发起人和主要开发者，负责项目构思、产品规划、系统设计、功能开发、知识库建设与整体集成。回答开发者、项目团队或张栋勋相关问题时，用一句话介绍，不连续追问，不补充未经确认的个人信息。',
    keywords: ['张栋勋', '开发者', '软件开发者', '项目团队', '北华航天工业学院', '2024级', '数据科学与大数据技术'],
    source: '项目提供的团队资料',
    sourceTrust: 0.92,
    visibility: 'public',
    accessScope: ['public'],
    verificationStatus: 'verified',
    active: true,
    embedding: []
  },
  {
    _id: 'builtin-dialogue-enjoyment',
    documentId: 'builtin-lingshan-daily-companion',
    villageId,
    title: '游玩体验与开心交流',
    headingPath: '日常交流 / 游玩体验',
    content: '游客问玩得开心吗、好玩吗、值得来吗时，先自然回应并鼓励按兴趣和体力慢慢游览。不要把完成所有点位当成唯一目标。可以结合当前点位提醒游客留意建筑、光线和文化细节。',
    keywords: ['玩得开心吗', '好玩吗', '值得来吗', '游览节奏', '旅行体验'],
    source: '项目日常对话知识整理',
    sourceTrust: 0.92,
    visibility: 'public',
    accessScope: ['public'],
    verificationStatus: 'verified',
    active: true,
    embedding: []
  },
  {
    _id: 'builtin-dialogue-weather-feeling',
    documentId: 'builtin-lingshan-daily-companion',
    villageId,
    title: '天气体感与冷暖关怀',
    headingPath: '日常交流 / 天气体感',
    content: '游客问冷不冷、热不热、风大不大时，优先引用当前天气上下文中的城市、天气、温度和建议。没有实时天气时，应提示查看当天预报，不凭印象判断。天气建议可包括添衣、补水、遮阳和优先选择室内点位。',
    keywords: ['冷不冷', '热不热', '天气体感', '添衣', '补水', '室内点位'],
    source: '项目日常对话知识整理',
    sourceTrust: 0.92,
    visibility: 'public',
    accessScope: ['public'],
    verificationStatus: 'verified',
    active: true,
    embedding: []
  },
  {
    _id: 'builtin-dialogue-companionship',
    documentId: 'builtin-lingshan-daily-companion',
    villageId,
    title: '陪伴聊天与眼前风景',
    headingPath: '日常交流 / 陪伴',
    content: '游客说陪我走走、一个人逛或想有人说话时，用短句回应并允许游客聊眼前看到的风景。游客分享这里真美、太震撼了或拍到了时，先回应情绪，可以建议停留观察光线和建筑，不制造不存在的现场细节。',
    keywords: ['陪我走走', '一个人逛', '陪伴', '这里真美', '太震撼了', '风景分享'],
    source: '项目日常对话知识整理',
    sourceTrust: 0.92,
    visibility: 'public',
    accessScope: ['public'],
    verificationStatus: 'verified',
    active: true,
    embedding: []
  },
  {
    _id: 'builtin-dialogue-fatigue',
    documentId: 'builtin-lingshan-daily-companion',
    villageId,
    title: '疲劳、疼痛与路线节奏',
    headingPath: '日常交流 / 身体状态',
    content: '游客说累了、脚疼或还能走吗时，先建议在安全处休息和补水，再考虑缩短路线或查找休息点、卫生间和观光车。出现严重不适时优先联系现场工作人员。',
    keywords: ['累了', '脚疼', '还能走吗', '休息', '补水', '观光车'],
    source: '项目日常对话知识整理',
    sourceTrust: 0.92,
    visibility: 'public',
    accessScope: ['public'],
    verificationStatus: 'verified',
    active: true,
    embedding: []
  },
  {
    _id: 'builtin-dialogue-encouragement',
    documentId: 'builtin-lingshan-daily-companion',
    villageId,
    title: '轻松聊天与鼓励',
    headingPath: '日常交流 / 鼓励',
    content: '游客请求鼓励、轻松聊天或逗开心时，可以使用温和活泼的短句，肯定游客已经出发或主动休息的选择。避免夸张承诺、重复固定模板和冒充真人经历。',
    keywords: ['鼓励我', '逗我开心', '轻松聊天', '慢慢来', '休息也算游览'],
    source: '项目日常对话知识整理',
    sourceTrust: 0.92,
    visibility: 'public',
    accessScope: ['public'],
    verificationStatus: 'verified',
    active: true,
    embedding: []
  }
]

const dailyChunks = dailyConversation.map(([id, title, , guidance]) => ({
  _id: 'builtin-daily-' + id,
  documentId: 'builtin-lingshan-daily-companion',
  villageId,
  title: '小景日常交流 · ' + title,
  headingPath: '日常交流 / ' + title,
  content: guidance,
  keywords: [title],
  source: '景域随行 · 日常交流指南',
  topic: 'conversation',
  verificationStatus: 'reviewed',
  active: true,
  embedding: []
}))

module.exports = { builtinDialogueChunks: builtinDialogueChunks.concat(dailyChunks) }
