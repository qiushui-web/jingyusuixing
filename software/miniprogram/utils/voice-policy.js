function resolveVoice(text = '', settings = {}, options = {}) {
  if (options.voice) return options.voice
  const fallbackVoice = settings.ttsVoice || 'standard-female'
  if (!settings.voiceAutoSwitch) return fallbackVoice

  const input = String(text || '')
  if (/长辈|休息|慢一点|老人|无障碍/.test(input)) return 'warm-guide'
  if (/路线|带路|下一站|怎么走|导航|到达/.test(input)) return 'steady-male'
  if (/故事|历史|来历|文化|梵宫|坛城/.test(input)) return 'story-male'
  if (/提醒|演出|时间|卫生间|停车|服务中心|注意/.test(input)) return 'clear-female'
  if (/陕西|陕北|秦腔|关中/.test(input)) return 'shaanxi-female'
  if (/东北|辽宁|大连|沈阳|哈尔滨/.test(input)) return 'northeast-female'
  if (/四川|川味|成都|重庆/.test(input)) return 'sichuan-style'
  return fallbackVoice
}

module.exports = { resolveVoice }
