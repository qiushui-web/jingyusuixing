const dailyTraining = [
  { id: 'enjoyment', pattern: /(玩得开心吗|玩得开心不|开心吗|好玩吗|好不好玩|值得玩吗|玩得怎么样)/, reply: (context = {}) => {
    const spot = context.currentSpot || context.spot
    return spot && spot.name
      ? `逛到${spot.name}了吗？可以多看一会儿。你最喜欢哪一处？`
      : '灵山适合慢慢逛。你想看演出吗？'
  } },
  { id: 'companion', pattern: /(陪我|陪着我|别走|你在身边吗|想有人说话|一个人逛)/, reply: '在呢，我陪你走。你眼前有什么？' },
  { id: 'scenery-share', pattern: /(这里真美|风景真好|好漂亮啊|拍到了|看到了好看的|太震撼了)/, reply: '真好呀！多看一会儿吧。哪处最吸引你？' },
  { id: 'energy-check', pattern: /(还要走多久|还能走吗|我还能坚持吗|走累了吗|是不是快到了)/, reply: (context = {}) => {
    const route = context.route
    const next = context.nextSpot || (route && route.nextSpot)
    return next && next.name ? `下一站是${next.name}。累了就先歇会儿。` : '累了就先歇会儿。要找个休息点吗？'
  } },
  { id: 'travel-mood', pattern: /(有点紧张|第一次来有点怕|我有点社恐|不想人多|想慢慢来)/, reply: '咱们慢慢来。先在入口走走吧。' },
  { id: 'light-humor', pattern: /(逗我开心|来点 fun|说点轻松的|夸夸我|鼓励我)/i, reply: '今天就慢慢逛吧。走累了也算到站！' },
  { id: 'leg-pain', pattern: /(腿疼|腿酸|膝盖疼|脚疼|脚酸|走不动|腿脚不便)/, reply: '先找个安全处坐坐。要帮你找观光车吗？剧痛时请找工作人员。' },
  { id: 'thirst', pattern: /(口渴|渴了|想喝水|没水了|补水)/, reply: '先喝口水吧。没带水吗？去游客服务点问问。' },
  { id: 'sun-protection', pattern: /(太阳大|晒|防晒|太阳镜|墨镜|防晒霜)/, reply: '太阳晒就戴好帽子。墨镜也可以带上。中午尽量走树荫下。' },
  { id: 'umbrella', pattern: /(带伞|雨伞|下雨|会下雨|下雨天|天气不好)/, reply: '先看今天的预报。有雨就带把伞。也可以先逛梵宫。' },
  { id: 'hot-weather', pattern: /(太热|很热|闷热|中暑|出汗多)/, reply: '先到阴凉处歇歇。喝点水吧。要是头晕或恶心，请马上找工作人员。' },
  { id: 'cold-weather', pattern: /(太冷|很冷|降温|冷风|冻|冷不冷)/, reply: (context = {}) => {
    const weather = context.weather
    if (weather && weather.temperature != null) return `现在${weather.city || '景区'}大约${weather.temperature}℃。${weather.weather ? weather.weather + '。' : ''}${weather.advice || '带件外套吧。可以先逛室内。'}`
    return '冷了就加件外套。咱们先逛室内吧。'
  } },
  { id: 'weather-plan', pattern: /(天气推荐|按天气推荐|根据天气|今天适合去哪|天气适合)/, reply: '晴天可看九龙灌浴。再去灵山大佛。雨天先逛灵山梵宫。天热也适合去那儿。' },
  { id: 'eat-drink', pattern: /(饿了|想吃饭|吃什么|喝水|补给)/, reply: '想吃饭还是喝水？我帮你找附近的店。价格可以问店家。' },
  { id: 'quiet', pattern: /(想安静|不想说话|安静走走|少说一点)/, reply: '好，你慢慢逛。想聊了就叫我。' },
  { id: 'date', pattern: /(今天几号|今天日期|今天是几号|今天星期几|日期是多少)/, reply: () => { const date = new Date(); const weeks = ['星期日','星期一','星期二','星期三','星期四','星期五','星期六']; return `今天是${date.getFullYear()}年${date.getMonth() + 1}月${date.getDate()}日。${weeks[date.getDay()]}。` } },
  { id: 'time', pattern: /(现在几点|几点了|当前时间)/, reply: () => { const date = new Date(); return `现在是${String(date.getHours()).padStart(2, '0')}点${String(date.getMinutes()).padStart(2, '0')}分。` } }
]

const destinationTraining = [
  { id: 'lingshan-first-visit', pattern: /(第一次来灵山|灵山怎么玩|推荐景点|去哪玩|有什么好玩)/, reply: '先去看九龙灌浴。再去看灵山大佛。最后逛逛灵山梵宫。有空再游五印坛城。' },
  { id: 'lingshan-route-short', pattern: /(两小时|时间不多|短路线|少走路路线)/, reply: '先看九龙灌浴。再去灵山大佛。还有空就逛梵宫。场次看当天公告。累了可坐观光车。' },
  { id: 'lingshan-buddha', pattern: /(灵山大佛多高|大佛看什么|灵山大佛)/, reply: '先抬头看看大佛。再看看登云道。还能远望太湖。能否登临看当天公告。' },
  { id: 'lingshan-jiulong', pattern: /(九龙灌浴|花开见佛|演出几点)/, reply: '想看九龙灌浴？早点到，好找位置。场次看当天公告。也可听现场广播。' },
  { id: 'lingshan-fangong', pattern: /(梵宫|吉祥颂)/, reply: '抬头看看穹顶。再找找木雕和琉璃。想拍照先看提示。场次看当天公告。' },
  { id: 'lingshan-wuyin', pattern: /(五印坛城|坛城)/, reply: '先看看坛城的布局。再留意檐下的颜色。参观时轻声些。' },
  { id: 'lingshan-rest', pattern: /(灵山哪里休息|灵山休息点|灵山卫生间)/, reply: '先去游客服务点。展馆附近也可看看。走累了就先歇歇。' }
]

function resolveReply(reply, context = {}) {
  return typeof reply === 'function' ? reply(context) : reply
}

function matchTrainingDialogue(message = '', context = {}) {
  const input = String(message || '').trim()
  if (!input) return null
  const village = context.village || context.villageName || '无锡灵山圣境'
  const collections = /灵山/.test(village) ? dailyTraining.concat(destinationTraining) : dailyTraining
  const matched = collections.find((item) => item.pattern.test(input))
  if (!matched) return null
  return { id: matched.id, reply: resolveReply(matched.reply, context), scope: destinationTraining.includes(matched) ? 'destination' : 'daily' }
}

module.exports = { dailyTraining, destinationTraining, matchTrainingDialogue }
