const { spots } = require('../../../../miniprogram/utils/lingshan-content')

function focusedAdvice(query, sources) {
  const senior = /老人|长辈|腿脚/.test(query)
  const family = /带娃|孩子|亲子|小朋友/.test(query)
  let topic
  if (/(走散|走失|找不到)/.test(query) && family) topic = '同行走散与儿童走失'
  else if (/怎么逛|怎么走|怎么玩|安排|路线|少走路/.test(query) && /两小时|两个小时|2\s*小时/.test(query) && senior !== family) topic = senior ? '带老人只剩两小时怎么走' : '带孩子短线怎么玩'
  else if (/错过|没赶上/.test(query) && /演出|九龙灌浴/.test(query)) topic = '错过九龙灌浴怎么办'
  else if (/下雨|雨天/.test(query) && /路线|调整|怎么逛/.test(query)) topic = '下雨怎么改路线'
  else if (/第一次|头一回/.test(query) && /先看|从哪|怎么逛/.test(query)) topic = '从哪开始看'
  else if (/百子戏弥勒/.test(query) && family && /看|玩/.test(query)) topic = '在百子戏弥勒找动作'
  return topic && sources.find(s => s.documentId?.startsWith('visitor-library:') && s.headingPath === topic)
}

function guideBoundary(query, context, sources) {
  const start = /(?:我在|我现在在|我们在|从).{1,20}(?:出发|去|到|怎么走|，|。)/.test(query)
    || context.location && Number.isFinite(context.location.latitude) && Number.isFinite(context.location.longitude)
    || context.currentSpotName
  if (/(怎么走|怎么过去|怎么去|怎么到|如何前往)/.test(query) && !/路线|安排|带老人|带娃/.test(query)) {
    if (!start) return '你现在靠近哪个景点或入口？告诉我眼前的地标，我好帮你找路。'
    if (!context.walkingRoute?.steps?.length) return '可以在导览地图选中目的地，查看从当前位置出发的步行路线；沿途留意现场路标。'
  }
  if (/(附近|最近|在哪|哪里|哪儿)/.test(query) && /厕所|母婴室|卫生间|洗手间/.test(query) && !start) {
    return '你眼前能看到哪个景点或路牌？也可以先看现场导览图上的设施标识。'
  }
  if (/轮椅|无障碍/.test(query) && /能|可以|通行|进入|进去/.test(query)) {
    return '先向游客中心或就近工作人员确认无障碍入口、坡道和通行条件，再决定怎么走。'
  }
  const ticket = /门票|票价|购票|优惠票/.test(query) && /多少|价格|优惠|几元|免费/.test(query)
  const show = /演出|九龙灌浴|吉祥颂/.test(query) && /几点|场次|什么时候开始|开演时间/.test(query)
  if (ticket || show) {
    const day = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' }).format(new Date(Date.now() + (/明天|明日/.test(query) ? 86400000 : 0)))
    const explicitDate = query.match(/\d{4}-\d{2}-\d{2}/)?.[0]
    const date = explicitDate || (/后天|昨天|周末|下周|星期|周[一二三四五六日天]|月.*[日号]/.test(query) ? null : day)
    const at = date && Date.parse(date + 'T12:00:00+08:00')
    const subject = /九龙灌浴|吉祥颂/.exec(query)?.[0]
    const claims = sources.filter(s => at && s.verificationStatus === 'approved' && s.sourceUrl &&
      s.validFrom <= at && s.validUntil > at).flatMap(s => s.content.split(/[。；\n]/))
      .filter(line => line.includes(date) && (ticket ? /门票|票价/.test(line) && /\d+\s*元/.test(line)
        : subject && line.includes(subject) && /\d{1,2}[:：点时]/.test(line)))
    const unique = [...new Set(claims)]
    if (unique.length === 1) return unique[0] + '。' + (ticket ? '购票时再核对票种和优惠资格。' : '')
    return ticket ? '这次入园的票价和优惠我还不能确认。打开景区官方购票页，选好游玩日期和票种，就能核对价格和所需证件。'
      : '这场演出的具体时间我还不能确认。你可以看入口电子屏上的当日场次，或者问问现场工作人员。'
  }
  if (/(?:现在|目前|今天|此刻|还|刚才).{0,12}(?:开放吗|开门吗|关闭了吗|闭馆了吗|开着吗|能进去吗|能进吗|有没有开放)/.test(query)) {
    return '我还不能确认现在是否开放。可以看景区当天公告或入口电子屏，也可以问现场工作人员。'
  }
  return ''
}

function groundedReply(query, sources) {
  const numbers = /多少|几米|多高|多长|多重|几级|哪年|什么时候/.test(query)
  const facts = sources.filter(s => s.topic === 'scenic' || s.documentId === 'lingshan-content-catalog')
  const unit = /铜|吨/.test(query) ? /\d+吨/ : /台阶/.test(query) ? /\d+级/ : /多高|多长|几米/.test(query) ? /\d+米/ : /\d+年/
  const subject = spots.find(spot => query.includes(spot.name) || (spot.name.startsWith('灵山') && query.includes(spot.name.slice(2))))
  const scoped = subject ? facts.filter(s => s.spotId === subject.id || s.content.includes(subject.name)) : []
  if (/(?:大佛|佛像)/.test(query) && /铜/.test(query)) {
    const copper = scoped.filter(s => /青铜/.test(s.content))
      .map(s => /总用铜量(?:为|约为)?\s*(\d+)\s*吨/.exec(s.content)).find(Boolean)
    if (copper) return '灵山大佛是青铜立像，总用铜量为' + copper[1] + '吨。'
  }
  const fact = numbers && scoped.flatMap(s => s.content.split(/[。\n]/)).find(s => unit.test(s))
  const advice = focusedAdvice(query, sources)
  if (advice) return advice.content
  return fact ? fact.replace(/^赛题(?:资料|景区资料)记载/, '') + '。' : '这个细节我还不能确认，你可以问问就近的工作人员。'
}

function hasUnsupportedQuotation(reply, sources) {
  const evidence = sources.map(item => item.content || '').join(' ')
  const normalize = text => text.replace(/[\s，。！？、；：,.!?;:]/g, '')
  const quotes = [...reply.matchAll(/[“「‘]([^”」’\n]{6,})[”」’]/g)]
  return quotes.some(([, quote]) => !normalize(evidence).includes(normalize(quote)))
}

function missesRouteEvidence(reply, advice) {
  if (advice?.topic !== 'route') return false
  const evidence = advice.content
  const required = [
    [/如厕/, /如厕|厕所|洗手间|卫生间/],
    [/休息/, /休息|歇/],
    [/返程/, /返程|折返|出口|回程|出园/],
    [/少走路/, /靠近|就近|当前位置|最近|附近/],
    [/当日开放|当天开放/, /开放|开门/],
    [/石阶湿滑/, /湿滑|滑|石阶/],
    [/还有没有场次/, /场次|下一场/]
  ]
  const namedShows = [...reply.matchAll(/《([^》]+)》/g)]
  const normalize = text => text.replace(/[\s·•・]/g, '')
  return required.some(([cue, expression]) => cue.test(evidence) && !expression.test(reply))
    || namedShows.some(([, title]) => !normalize(evidence).includes(normalize(title)))
    || /按摩浴池|佛顶宫/.test(reply) && !/按摩浴池|佛顶宫/.test(evidence)
}

function assumesUnknownOrigin(reply) {
  return /(?:你|您|我们|现在)(?:现在|应该|已经|目前|就|正|大概|可能){0,3}在.{0,12}(?:附近|前|入口|广场|梵宫|大佛)|离这里很近|在这里的.{0,10}前开始/.test(reply)
}

module.exports = { guideBoundary, groundedReply, focusedAdvice, missesRouteEvidence, hasUnsupportedQuotation, assumesUnknownOrigin }
