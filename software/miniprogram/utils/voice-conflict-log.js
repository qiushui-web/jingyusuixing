const globalVoice = require('./global-voice')

const OWNER_LABELS = {
  'scene-voice': '场景语音',
  'service-check-voice': '服务检测',
  'home-welcome': '欢迎语',
  'page-hint': '页面提示',
  'scenic-explain': '景点讲解',
  'guide-arrival': '到点播报',
  'chat-reply': '智能问答',
  'user-action': '用户操作',
  'voice-preview': '语音试听',
  'weather-alert': '天气提醒',
  'assistant-voice': '小景问答',
  'scenic-detail-voice': '景点讲解',
  'route-guide': '路线讲解',
  'avatar-workbench': '形象试听'
}

const EVENT_LABELS = {
  'claim': '开始播放',
  'release': '结束播放',
  'preempted': '切换讲解',
  'rejected': '暂缓播放',
  'cooldown-hit': '避免重复播放',
  'muted': '已静音'
}

const EVENT_COLORS = {
  'claim': '#2f6b2f',
  'release': '#6c5a4f',
  'preempted': '#b83424',
  'rejected': '#9a5a17',
  'cooldown-hit': '#1267a5',
  'muted': '#7a6658'
}

function getOwnerLabel(name) {
  return OWNER_LABELS[name] || '语音讲解'
}

function getEventLabel(event) {
  return EVENT_LABELS[event] || '播放状态更新'
}

function formatTime(timestamp) {
  const date = new Date(timestamp)
  const hours = String(date.getHours()).padStart(2, '0')
  const minutes = String(date.getMinutes()).padStart(2, '0')
  const seconds = String(date.getSeconds()).padStart(2, '0')
  return `${hours}:${minutes}:${seconds}`
}

function formatConflictEntry(entry) {
  if (!entry) return ''
  const ownerLabel = getOwnerLabel(entry.owner)
  const prevLabel = getOwnerLabel(entry.previousOwner)
  const eventLabel = getEventLabel(entry.event)
  const timeStr = formatTime(entry.time)

  switch (entry.event) {
    case 'preempted':
      return `${timeStr} 已暂停${prevLabel}，切换至${ownerLabel}`
    case 'rejected':
      return `${timeStr} ${prevLabel}正在播放，${ownerLabel}暂缓播放`
    case 'cooldown-hit':
      return `${timeStr} ${ownerLabel}刚刚播报过，暂不重复播放`
    case 'muted':
      return `${timeStr} 语音已关闭，${ownerLabel}未播放`
    case 'release':
      return `${timeStr} ${ownerLabel}已结束`
    case 'claim':
      return `${timeStr} ${ownerLabel}开始播放`
    default:
      return `${timeStr} ${eventLabel}：${ownerLabel}`
  }
}

function getRecentConflicts(limit) {
  const log = globalVoice.getConflictLog()
  const count = Math.min(Number(limit) || 20, log.length)
  const recent = log.slice(log.length - count)
  // Return newest first for display
  return recent.reverse().map(function (entry) {
    return {
      time: entry.time,
      timeStr: formatTime(entry.time),
      event: entry.event,
      eventLabel: getEventLabel(entry.event),
      eventColor: EVENT_COLORS[entry.event] || '#6c5a4f',
      owner: entry.owner,
      ownerLabel: getOwnerLabel(entry.owner),
      priority: entry.priority,
      previousOwner: entry.previousOwner,
      previousOwnerLabel: getOwnerLabel(entry.previousOwner),
      previousPriority: entry.previousPriority,
      reason: entry.reason,
      description: formatConflictEntry(entry)
    }
  })
}

function getStats() {
  const log = globalVoice.getConflictLog()
  const total = log.length

  if (total === 0) {
    return {
      total: 0,
      mostCommonType: '',
      mostCommonTypeLabel: '暂无数据',
      mostPreemptedOwner: '',
      mostPreemptedOwnerLabel: '暂无数据',
      mostPreemptedCount: 0,
      conflictEvents: 0
    }
  }

  // Count by event type
  const typeCounts = {}
  // Count preempted targets (previousOwner in preempted events)
  const preemptedCounts = {}

  for (let i = 0; i < log.length; i++) {
    const entry = log[i]
    typeCounts[entry.event] = (typeCounts[entry.event] || 0) + 1
    if (entry.event === 'preempted' && entry.previousOwner) {
      preemptedCounts[entry.previousOwner] = (preemptedCounts[entry.previousOwner] || 0) + 1
    }
  }

  // Find most common type
  let mostCommonType = ''
  let mostCommonCount = 0
  for (const type in typeCounts) {
    if (typeCounts[type] > mostCommonCount) {
      mostCommonCount = typeCounts[type]
      mostCommonType = type
    }
  }

  // Find most preempted owner
  let mostPreemptedOwner = ''
  let mostPreemptedCount = 0
  for (const owner in preemptedCounts) {
    if (preemptedCounts[owner] > mostPreemptedCount) {
      mostPreemptedCount = preemptedCounts[owner]
      mostPreemptedOwner = owner
    }
  }

  // Count actual conflicts (preempted + rejected + cooldown-hit + muted)
  const conflictEvents = (typeCounts['preempted'] || 0)
    + (typeCounts['rejected'] || 0)
    + (typeCounts['cooldown-hit'] || 0)
    + (typeCounts['muted'] || 0)

  return {
    total,
    conflictEvents,
    mostCommonType,
    mostCommonTypeLabel: getEventLabel(mostCommonType) + '（' + mostCommonCount + ' 次）',
    mostPreemptedOwner,
    mostPreemptedOwnerLabel: mostPreemptedOwner ? getOwnerLabel(mostPreemptedOwner) + '（' + mostPreemptedCount + ' 次）' : '暂无',
    mostPreemptedCount,
    typeCounts
  }
}

module.exports = {
  getRecentConflicts,
  formatConflictEntry,
  getStats,
  getOwnerLabel,
  getEventLabel,
  formatTime
}
