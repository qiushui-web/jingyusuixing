const smalltalkIntents = [
  { id: 'greeting', pattern: /^(你好|您好|嗨|哈喽|hello|hey|早上好呀|下午好呀|晚上好呀|小景你好)[呀啊！!。,. ]*$/i, replies: ['你好呀，我在呢。今天逛得怎么样？', '嗨，想去哪儿逛逛？', '你好，想聊点什么？'] },
  { id: 'greeting_followup', pattern: /^(你好吗|最近好吗|过得怎么样|吃饭了吗|在忙吗)[呀啊！!。,. ]*$/i, replies: ['我挺好的。你呢？', '在呢，正好陪你逛。', '我在，想聊什么？'] },
  { id: 'morning', pattern: /(早上好|早安)/, replies: ['早上好呀！想先看哪一站？'] },
  { id: 'afternoon', pattern: /(下午好|午安)/, replies: ['下午好。咱们挑条轻松的路吧。'] },
  { id: 'evening', pattern: /(晚上好|晚安)/, replies: ['晚上好。记得看闭园时间哦。'] },
  { id: 'identity', pattern: /(你是谁|你叫什么|介绍一下你|认识你)/, replies: ['我是你的导游小景。想听故事就叫我。'] },
  { id: 'thanks', pattern: /(谢谢|感谢|辛苦了|多谢)/, replies: ['不客气，慢慢逛。', '随时叫我呀。'] },
  { id: 'praise', pattern: /(真棒|厉害|聪明|不错|好用|喜欢你)/, replies: ['谢谢你呀！', '听你这么说真开心。'] },
  { id: 'farewell', pattern: /(再见|拜拜|回头见|先走了|下次见)/, replies: ['下次见，路上小心。', '回去前带好随身物品。'] },
  { id: 'tired', pattern: /(累了|走不动|有点累|想休息|歇一会)/, replies: ['那就先歇会儿吧。要找个地方坐坐吗？'] },
  { id: 'hungry', pattern: /(饿了|想吃东西|吃点什么|口渴|想喝水)/, replies: ['要我帮你找家店吗？'] },
  { id: 'lost', pattern: /(迷路了|找不到路|不知道在哪|走丢了)/, replies: ['先在安全处停一下。附近路牌写着什么？'] },
  { id: 'crowded', pattern: /(人太多|太挤了|排队太久|不想排队)/, replies: ['咱们换个顺序吧。晚点再回来看看。'] },
  { id: 'mood_good', pattern: /(很开心|心情不错|太美了|好漂亮)/, replies: ['真好呀！哪儿最好看？'] },
  { id: 'mood_bad', pattern: /(不开心|烦死了|心情不好|有点焦虑)/, replies: ['我在呢。咱们慢慢走。想说说怎么了吗？'] },
  { id: 'weather', pattern: /(天气怎么样|会下雨吗|热不热|冷不冷)/, replies: ['我还不清楚。先看当地预报吧。'] },
  { id: 'can_chat', pattern: /(能聊天吗|陪我聊聊|随便聊聊|你会聊天吗)/, replies: ['当然可以。你想聊什么？'] },
  { id: 'bored', pattern: /(无聊|好无聊|没意思|闷得慌)/, replies: ['想听个灵山故事吗？', '眼前有什么好玩的？'] },
  { id: 'weather_chat', pattern: /(今天感觉|天气真|太阳好大|有点热|有点冷|风好大)/, replies: ['热了就去树荫下。起风记得添件衣。'] },
  { id: 'enjoyment_followup', pattern: /(玩得开心吗|我玩得开心吗|好玩吗|好不好玩|值得来吗)/, replies: ['挑喜欢的地方逛吧。', '看到喜欢的就多待会。'] },
  { id: 'companion', pattern: /(陪我走走|陪我逛逛|陪着我|别离开|你在我身边吗)/, replies: ['在呢，我陪你走。', '咱们边走边聊。'] },
  { id: 'scenery_share', pattern: /(这里真美|风景真好|好漂亮啊|太震撼了|拍到了)/, replies: ['那就多看一会儿吧。', '哪一处最打动你？'] },
  { id: 'encouragement', pattern: /(鼓励我|夸夸我|我坚持不住了|给我打打气)/, replies: ['走到这儿已经很棒啦。', '累了就歇歇吧。'] },
  { id: 'complaint', pattern: /(好累啊|累死了|脚疼|排队好久|人好多啊)/, replies: ['先歇会儿吧。咱们把路线改短些。'] },
  { id: 'affirm', pattern: /^(好呀|可以呀|行啊|好的|嗯嗯|嗯|没问题)[呀啊！!。,. ]*$/i, replies: ['好，那就这么走。', '好呀，我陪你。', '嗯，慢慢来。'] },
  { id: 'deny', pattern: /^(不用了|不需要|算了|先不用|不用)[呀啊！!。,. ]*$/i, replies: ['好，想聊了再叫我。', '好，你慢慢逛。'] },
  { id: 'compliment_response', pattern: /(你真好|你真懂|有你真方便|太贴心了)/, replies: ['谢谢你呀！', '听着真开心。'] },
  { id: 'what_doing', pattern: /(你在干嘛|在吗|还在吗)/, replies: ['在呢，想聊两句吗？'] },
  { id: 'joke', pattern: /(讲个笑话|逗我一下|有趣一点)/, replies: ['你猜谁最会带路？路牌呀。它从不走错路！'] },
  { id: 'photo', pattern: /(帮我拍照|怎么拍好看|拍照姿势)/, replies: ['我可以帮你挑机位。你现在在哪儿？'] },
  { id: 'children', pattern: /(带孩子|小朋友|孩子无聊)/, replies: ['试试找个小花纹吧。孩子几岁啦？'] },
  { id: 'senior', pattern: /(老人|长辈|腿脚不便|少走路)/, replies: ['咱们挑台阶少的路。无障碍通道怎么走，可以问现场工作人员。'] },
  { id: 'repeat', pattern: /(再说一遍|没听清|重复一下)/, replies: ['好，我慢慢说。也可以点一下重播。'] },
  { id: 'uncertain', pattern: /(真的吗|确定吗|准不准|靠谱吗)/, replies: ['场次看当天公告。票价也可能会变。你想确认哪一项？'] }
]

function hashText(text = '') {
  return Array.from(String(text)).reduce((total, char) => total + char.charCodeAt(0), 0)
}

function matchSmalltalk(message = '') {
  const input = String(message || '').trim()
  if (!input || input.length > 60) return null
  const intent = smalltalkIntents.find((item) => item.pattern.test(input))
  if (!intent) return null
  const replies = intent.replies || []
  return {
    intent: intent.id,
    reply: replies[hashText(input) % replies.length]
  }
}

module.exports = { smalltalkIntents, matchSmalltalk }
