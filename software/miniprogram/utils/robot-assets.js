const ROBOT_IMAGE_BASE = '/assets/images/robot/digital-human-v2'
// 默认静态/基础 APNG 姿态
const builtinRobotPoses = {
  welcome: '/assets/images/robot/digital-human-v2/release-png/robot-welcome.png',
  wave: '/assets/images/robot/digital-human-v2/release-png/robot-wave.png',
  talk: '/assets/images/robot/digital-human-v2/release-png/robot-talk.png',
  guide: '/assets/images/robot/digital-human-v2/release-png/robot-guide.png',
  sideTalk: '/assets/images/robot/digital-human-v2/release-png/robot-side-talk.png',
  walk: '/assets/images/robot/digital-human-v2/release-png/robot-walk.png',
  think: '/assets/images/robot/digital-human-v2/release-png/robot-think.png',
  salute: '/assets/images/robot/digital-human-v2/release-png/robot-salute.png',
  heart: '/assets/images/robot/digital-human-v2/release-png/robot-heart.png',
  listen: '/assets/images/robot/digital-human-v2/release-png/robot-listen.png',
  bow: '/assets/images/robot/digital-human-v2/release-png/robot-bow.png'
}

const profiles = require('./avatar-profile')
const robotPoses = {}
Object.keys(builtinRobotPoses).forEach(key => {
  Object.defineProperty(robotPoses, key, { enumerable: true, get() {
    return profiles.display().imagePath || builtinRobotPoses[key]
  } })
})

// 使用透明基础姿态，并通过页面动画呈现自然动作。
const ANIMATION_STYLES = []

function buildPoseVariants() {
  const variants = {}
  Object.keys(robotPoses).forEach((poseKey) => {
    variants[poseKey] = {}
    ANIMATION_STYLES.forEach((style) => {
      variants[poseKey][style] = `${ROBOT_IMAGE_BASE}/robot-${poseKey}-${style}.webp`
    })
  })
  return variants
}

const robotPoseVariants = buildPoseVariants()

// 场景 -> 推荐动画风格映射
const sceneStyleMap = {
  home: { pose: 'welcome', style: 'breathe', fallback: 'welcome' },
  guide: { pose: 'guide', style: 'sway', fallback: 'guide' },
  chat: { pose: 'talk', style: 'nod', fallback: 'talk' },
  listen: { pose: 'listen', style: 'idle', fallback: 'listen' },
  think: { pose: 'think', style: 'idle', fallback: 'think' },
  photo: { pose: 'wave', style: 'active', fallback: 'wave' },
  farewell: { pose: 'bow', style: 'nod', fallback: 'bow' },
  success: { pose: 'heart', style: 'active', fallback: 'heart' },
  alert: { pose: 'talk', style: 'shake', fallback: 'talk' },
  default: { pose: 'wave', style: 'breathe', fallback: 'wave' }
}

// 仅轮播不同姿态，避免重复动作影响观感。
const scenePosePlaylist = {
  home: [
    { pose: 'welcome', style: 'breathe' },
    { pose: 'heart', style: 'active' }
  ],
  guide: [
    { pose: 'guide', style: 'sway' },
    { pose: 'salute', style: 'active' }
  ],
  chat: [
    { pose: 'talk', style: 'nod' },
    { pose: 'heart', style: 'breathe' }
  ],
  listen: [
    { pose: 'listen', style: 'idle' }
  ],
  think: [
    { pose: 'think', style: 'idle' }
  ],
  photo: [
    { pose: 'wave', style: 'active' },
    { pose: 'wave', style: 'sway' },
    { pose: 'heart', style: 'active' }
  ],
  farewell: [
    { pose: 'bow', style: 'nod' },
    { pose: 'salute', style: 'breathe' }
  ],
  success: [
    { pose: 'heart', style: 'active' },
    { pose: 'heart', style: 'sway' },
    { pose: 'heart', style: 'jump' }
  ],
  alert: [
    { pose: 'talk', style: 'shake' },
    { pose: 'talk', style: 'pulse' },
    { pose: 'wave', style: 'shake' }
  ],
  default: [
    { pose: 'welcome', style: 'breathe' },
    { pose: 'heart', style: 'active' }
  ]
}

const robotModes = [
  {
    id: 'guide',
    name: '路线带路',
    desc: '带你看当前路线下一站和重点点位',
    pose: 'guide',
    prompt: '请按当前路线继续带我走，告诉我下一站先看什么。'
  },
  {
    id: 'food',
    name: '美食推荐',
    desc: '按距离、评分、预算和同行人推荐真实地点',
    pose: 'heart',
    prompt: '请根据当前景区和真实地点数据推荐附近餐饮，说明距离、评分、来源和推荐理由。'
  },
  {
    id: 'hotel',
    name: '住宿建议',
    desc: '结合行程、停车和预算筛选住宿',
    pose: 'sideTalk',
    prompt: '请根据当前景区和真实地点数据推荐住宿，不编造库存、价格和营业状态。'
  },
  {
    id: 'photo',
    name: '拍照引导',
    desc: '提示机位、光线和文化看点',
    pose: 'wave',
    prompt: '请结合当前点位给出简短、尊重现场秩序的拍照建议。'
  },
  {
    id: 'senior',
    name: '长辈陪伴',
    desc: '慢语速、少操作、优先休息和无障碍信息',
    pose: 'bow',
    prompt: '请用短句和慢节奏提供长辈友好的路线与服务建议。'
  },
  {
    id: 'chat',
    name: '现场问答',
    desc: '像现场导游一样回答景点和服务问题',
    pose: 'talk',
    prompt: '现在你是当前景区的智能导游助手小景，请提供准确、自然的现场导览回答。'
  },
  {
    id: 'service',
    name: '便民指引',
    desc: '停车、卫生间、集合点和休息点',
    pose: 'salute',
    prompt: '请告诉我附近停车、卫生间、游客服务中心和休息点怎么找。'
  },
  {
    id: 'study',
    name: '研学任务',
    desc: '边走边做观察、记录和成果输出',
    pose: 'think',
    prompt: '请结合当前景区安排一条研学观察任务。'
  }
]

function getRobotMode(modeId) {
  return robotModes.find((item) => item.id === modeId) || robotModes[0]
}

// 获取指定姿态+风格的图片路径，若变体不存在则回退到基础姿态
function getPoseVariant(poseKey, style = 'breathe') {
  return robotPoses[poseKey] || robotPoses.welcome
}

// 根据场景获取推荐的姿态 key（旧接口兼容）
function getPoseForScene(scene = 'idle', context = {}) {
  if (scene === 'listening') return 'listen'
  if (scene === 'thinking') return 'think'
  if (scene === 'speaking') return context.isGuide ? 'guide' : 'talk'
  if (scene === 'walking') return 'walk'
  if (scene === 'arrived') return 'salute'
  if (scene === 'success') return 'heart'
  if (scene === 'farewell') return 'bow'
  if (context.modeId) return getRobotMode(context.modeId).pose
  return 'welcome'
}

// 根据场景直接获取带风格的 APNG 路径
function getScenePose(scene = 'default') {
  const cfg = sceneStyleMap[scene] || sceneStyleMap.default
  return getPoseVariant(cfg.pose, cfg.style)
}

// 获取场景轮播列表（每个元素为 APNG 图片路径）
function getScenePlaylist(scene = 'default') {
  const playlist = scenePosePlaylist[scene] || scenePosePlaylist.default
  return playlist.map((item) => getPoseVariant(item.pose, item.style))
}

module.exports = {
  builtinRobotPoses,
  robotPoses,
  robotPoseVariants,
  ANIMATION_STYLES,
  robotModes,
  sceneStyleMap,
  scenePosePlaylist,
  getRobotMode,
  getPoseForScene,
  getPoseVariant,
  getScenePose,
  getScenePlaylist
}
