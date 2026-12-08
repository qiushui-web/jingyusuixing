const FEATURE_SECTIONS = [
  {
    id: 'guide',
    title: '导览行程',
    desc: '选路线、看地图、到点讲解',
    tone: 'blue',
    actions: [
      { id: 'continue-route', label: '继续当前路线', icon: '线' },
      { id: 'route-list', label: '更换推荐路线', icon: '路' },
      { id: 'current-task', label: '查看随行任务', icon: '任' }
    ]
  },
  {
    id: 'places',
    title: '景点与周边',
    desc: '景点、美食、住宿和便民信息',
    tone: 'green',
    actions: [
      { id: 'discover', label: '发现附近地点', icon: '近' },
      { id: 'service-hub', label: '景区便民服务', icon: '服' },
      { id: 'bookings', label: '查看服务记录', icon: '订' }
    ]
  },
  {
    id: 'assistant',
    title: '小景陪伴',
    desc: '结合路线、位置和偏好继续回答',
    tone: 'gold',
    actions: [
      { id: 'ask-next', label: '问下一步去哪', icon: '问' },
      { id: 'ask-service', label: '问附近服务', icon: '答' },
      { id: 'voice-settings', label: '语音与形象设置', icon: '声' }
    ]
  },
  {
    id: 'journey',
    title: '我的行程',
    desc: '足迹、偏好和行程接续',
    tone: 'purple',
    actions: [
      { id: 'profile', label: '查看我的行程', icon: '我' },
      { id: 'role-select', label: '调整游览方式', icon: '人' },
      { id: 'journey-report', label: '查看导览足迹', icon: '迹' }
    ]
  }
]

const ACTIONS = FEATURE_SECTIONS.reduce((map, section) => {
  section.actions.forEach((action) => { map[action.id] = { ...action, sectionId: section.id } })
  return map
}, {})

function getFeatureSections() {
  return FEATURE_SECTIONS.map((section) => ({
    ...section,
    actions: section.actions.map((action) => ({ ...action }))
  }))
}

function getFeatureAction(actionId) {
  return ACTIONS[String(actionId || '')] || null
}

module.exports = { getFeatureSections, getFeatureAction }
