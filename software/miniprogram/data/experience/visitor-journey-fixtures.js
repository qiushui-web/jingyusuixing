const DAY_MS = 24 * 60 * 60 * 1000

function at(now, daysAgo, hour, minute = 0) {
  return now - daysAgo * DAY_MS - hour * 60 * 60 * 1000 - minute * 60 * 1000
}

// 比赛演示用游客旅程数据；无真实云端记录时使用，不写入云数据库。
function buildVisitorJourneyFixtures(now = Date.now()) {
  const questionTemplates = [
    ['从景区入口到灵山大佛怎么走？', 'guide', 'neutral', 'home', 1180, 0, 'route_recommendation'],
    ['我带着老人，能不能推荐少走路的路线？', 'guide', 'positive', 'home', 1420, 0, 'route_recommendation'],
    ['九龙灌浴今天有几场，在哪里看？', 'service', 'neutral', 'discover', 980, 0, 'notice_lookup'],
    ['梵宫适合中午避雨吗？', 'guide', 'positive', 'discover', 1260, 0, 'weather_advice'],
    ['从大佛到五印坛城步行要多久？', 'guide', 'neutral', 'route', 1310, 1, 'route_navigation'],
    ['附近有没有清淡一点的素食？', 'service', 'positive', 'discover', 1490, 1, 'nearby_search'],
    ['景区里面哪里可以接热水？', 'service', 'neutral', 'assistant', 1100, 1, 'service_lookup'],
    ['今天下雨，还适合游览吗？', 'chat', 'neutral', 'assistant', 1680, 1, 'weather_advice'],
    ['小景，帮我安排一条三个小时的经典路线。', 'guide', 'positive', 'assistant', 1860, 1, 'route_recommendation'],
    ['灵山大佛的高度是多少？', 'study', 'positive', 'scenic_detail', 920, 1, 'knowledge_qa'],
    ['五印坛城里面主要看什么？', 'study', 'positive', 'discover', 1050, 2, 'knowledge_qa'],
    ['我腿有点疼，最近的休息点在哪里？', 'service', 'negative', 'assistant', 1560, 2, 'accessibility_help'],
    ['请提醒我下一场九龙灌浴的时间。', 'service', 'neutral', 'route', 1210, 2, 'notice_lookup'],
    ['景区东门附近有停车场吗？', 'service', 'neutral', 'home', 1030, 2, 'nearby_search'],
    ['想拍照，灵山大佛哪个角度比较好？', 'guide', 'positive', 'scenic_detail', 1290, 3, 'photo_spot'],
    ['老人和孩子一起，路线中间能安排卫生间吗？', 'guide', 'positive', 'assistant', 1750, 3, 'route_recommendation'],
    ['梵宫现在开放吗？', 'service', 'neutral', 'discover', 1010, 3, 'notice_lookup'],
    ['附近有没有价格适中的酒店？', 'service', 'positive', 'discover', 1540, 3, 'nearby_search'],
    ['从游客中心到九龙灌浴怎么走？', 'guide', 'neutral', 'route', 1160, 4, 'route_navigation'],
    ['可以用语音给我讲解吗？', 'chat', 'positive', 'assistant', 1370, 4, 'voice_guide'],
    ['我不想连续走太久，帮我调整下一站。', 'guide', 'negative', 'route', 1920, 4, 'route_recommendation'],
    ['景区有没有无障碍卫生间？', 'service', 'neutral', 'discover', 1240, 5, 'accessibility_help'],
    ['能不能介绍一下百子戏弥勒？', 'study', 'positive', 'scenic_detail', 980, 5, 'knowledge_qa'],
    ['今天适合穿什么鞋，需不需要带伞？', 'chat', 'neutral', 'home', 1440, 6, 'weather_advice']
  ]
  const roles = ['visitor', 'senior', 'family', 'student']
  const users = Array.from({ length: 76 }, (_, index) => ({
    anonymousUserId: `demo-visitor-${String(index + 1).padStart(3, '0')}`,
    userName: `模拟游客${String(index + 1).padStart(3, '0')}`,
    role: roles[index % roles.length],
    experienceData: true
  }))
  const logs = users.flatMap((user, userIndex) => Array.from({ length: 3 + userIndex % 4 }, (_, step) => {
    const item = questionTemplates[(userIndex * 5 + step * 7) % questionTemplates.length]
    const index = userIndex * 6 + step
    const latencyMs = 800 + (index * 137) % 3600 + (index % 19 === 0 ? 4200 : 0)
    return {
    _id: `experience-log-${String(index + 1).padStart(2, '0')}`,
    anonymousUserId: user.anonymousUserId, userName: user.userName, role: user.role,
    question: item[0], category: item[1], sentiment: item[2], entry: item[3], latencyMs,
    createdAt: at(now, userIndex % 7, 0, (userIndex * 13 + step * 3) % 60), flowStage: item[6],
    experienceData: true, isExperience: true,
    source: 'experience-fixture', hasKnowledgeSource: !['nearby_search', 'service_lookup'].includes(item[6]),
    sourceCount: ['nearby_search', 'service_lookup'].includes(item[6]) ? 0 : 3,
    responseStatus: latencyMs <= 5000 ? 'success' : 'slow'
    }
  }))
  const reviewTemplates = [
    ['灵山大佛', 5, '路线提示很清楚，到点以后小景会继续讲解。', 0],
    ['九龙灌浴', 4, '演出提醒很实用，希望当日场次可以继续及时同步。', 0],
    ['灵山梵宫', 5, '下雨时推荐室内点位，带老人游览轻松很多。', 1],
    ['五印坛城', 5, '讲解内容有层次，点位之间的路线也很自然。', 1],
    ['灵山蔬食馆', 4, '能同时看到距离、评分和推荐理由，找餐馆很方便。', 2],
    ['景区游客中心', 4, '服务点信息比较完整，希望继续补充无障碍设施。', 2],
    ['灵山大佛', 3, '路线能看懂，但带长辈爬台阶比较累，希望提前提示体力要求。', 2],
    ['九龙灌浴', 3, '找到了观赏位置，不过当天场次还需要问工作人员确认。', 3],
    ['灵山梵宫', 4, '语音讲解方便，希望能增加暂停后继续播放的提示。', 3],
    ['五印坛城', 2, '现场网络不好，讲解加载较慢，希望离线内容再丰富一些。', 4],
    ['景区游客中心', 4, '能快速找到服务信息，建议增加婴儿车相关说明。', 5],
    ['灵山大佛', 5, '亲子路线安排紧凑，中间也留出了休息时间。', 6]
  ]
  const reviews = Array.from({ length: 38 }, (_, index) => {
    const item = reviewTemplates[(index * 5) % reviewTemplates.length]
    const user = users[index * 2]
    return {
    _id: `experience-review-${String(index + 1).padStart(2, '0')}`, placeName: item[0], userName: user.userName,
    anonymousUserId: user.anonymousUserId, role: user.role, experienceData: true,
    rating: item[1], text: item[2], status: 'published', isExperience: true, source: 'experience-fixture',
    createdAt: at(now, (index * 2) % 7, 0, (index * 13) % 60)
    }
  }).sort((a, b) => b.createdAt - a.createdAt)
  return { dataMode: 'demo', dataModeLabel: '模拟演示数据', dataModeNote: '76 位模拟游客的咨询与评价，仅用于功能演示，不代表真实使用记录，不写入云数据库', users, logs, reviews, generatedAt: now }
}

module.exports = { buildVisitorJourneyFixtures }
