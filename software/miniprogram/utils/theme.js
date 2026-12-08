/**
 * 小景统一蓝色品牌系统。
 * 身份模式只改变内容与交互节奏，不改变品牌主色。
 */

const brandTheme = {
  name: '小景蓝', primary: '#1686d9', primaryLight: '#54b7f0', primaryDark: '#0d5f98',
  primaryMuted: '#dceffc', primaryBg: '#f3f9fd', secondary: '#39a8c8', secondaryLight: '#c8edf5',
  gradientHero: 'linear-gradient(145deg, #0b4d7c 0%, #1686d9 58%, #58bce9 100%)',
  gradientBtn: 'linear-gradient(135deg, #1686d9 0%, #42a9ea 100%)', tabActive: '#1267a5',
  sectionTitle: '#173f5d', heroBreath: 'profileBreath'
}

const themes = {
  visitor: { ...brandTheme, name: '游客导览' },
  student: { ...brandTheme, name: '研学导览' },
  party: { ...brandTheme, name: '团队教学' },
  team: { ...brandTheme, name: '实践调研' },
  senior: { ...brandTheme, name: '长辈友好' }
}

const defaultRole = 'visitor'

/**
 * 根据身份获取主题配置
 * @param {string} role - 身份标识: visitor|student|party|team|senior
 * @returns {object} 主题色值对象
 */
function getThemeForRole(role) {
  const roleTheme = themes[role] || themes[defaultRole]
  return { ...themes[defaultRole], ...roleTheme }
}

/**
 * 将主题转换为 WXSS 可用的 CSS 变量字符串
 * @param {string} role
 * @returns {string} 内联 style 属性值
 */
function themeToStyleString(role) {
  var t = getThemeForRole(role)
  return [
    '--theme-primary:' + t.primary,
    '--theme-primary-light:' + t.primaryLight,
    '--theme-primary-dark:' + t.primaryDark,
    '--theme-primary-muted:' + t.primaryMuted,
    '--theme-primary-bg:' + t.primaryBg,
    '--theme-secondary:' + t.secondary,
    '--theme-gradient-hero:' + t.gradientHero,
    '--theme-gradient-btn:' + t.gradientBtn,
    '--theme-tab-active:' + t.tabActive,
    '--theme-section-title:' + t.sectionTitle,
    '--theme-breath-name:' + t.heroBreath,
    '--theme-surface:' + t.primaryBg,
    '--theme-surface-strong:' + t.primaryMuted,
    '--theme-surface-text:' + t.primaryDark,
    '--theme-spotlight:' + t.secondary,
    '--theme-spotlight-soft:' + t.secondaryLight
  ].join(';')
}

/**
 * 获取身份对应的欢迎文案
 * @param {string} role
 * @param {string} villageName
 * @returns {{ greeting: string, subtitle: string, ttsText: string }}
 */
function getRoleGreeting(role, villageName) {
  var v = villageName || '无锡灵山圣境'
  var map = {
    visitor: {
      greeting: '来' + v + '，边走边听',
      subtitle: '我是小景，陪你看演艺、地标与文化艺术',
      ttsText: '我是智能导游助手小景。游览路线已经准备完成，将从' + v + '开始为你提供讲解与路线提示。'
    },
    student: {
      greeting: '走读' + v + '，边看边记',
      subtitle: '我是小景，研学路上每一处都值得细看',
      ttsText: '我是智能导游助手小景。研学路线已经准备完成，每个点位均可观察记录，现在从' + v + '开始。'
    },
    party: {
      greeting: '走进' + v + '，开展主题学习',
      subtitle: '我是小景，为团队提供结构化文化讲解',
      ttsText: '我是智能导游助手小景。团队主题路线已经准备完成，现在开始文化讲解。'
    },
    team: {
      greeting: '深入' + v + '，实践出真知',
      subtitle: '我是小景，边走边产出，把所见变成成果',
      ttsText: '我是智能导游助手小景。实践路线已经准备完成，将支持现场记录与成果整理。'
    },
    senior: {
      greeting: '慢游' + v + '，不赶路',
      subtitle: '我是小景，陪您慢慢逛，细细听',
      ttsText: '我是智能导游助手小景。舒适慢游路线已经准备完成，将以较慢语速提供清晰提示。'
    }
  }
  return map[role] || map.visitor
}

/**
 * 获取身份对应的快捷入口配置
 * @param {string} role
 * @returns {Array<{ label: string, icon: string, action: string }>}
 */
function getSmartChips(role) {
  var all = {
    visitor: [
      { label: '现场服务', icon: '📍', action: 'goServices' },
      { label: '问小景', icon: '💬', action: 'goAssistant' },
      { label: '推荐路线', icon: '🗺️', action: 'goRoutes' }
    ],
    student: [
      { label: '研学问答', icon: '📖', action: 'goAssistant' },
      { label: '查看点位', icon: '📍', action: 'goRoutes' },
      { label: '任务进度', icon: '✓', action: 'goRoutes' }
    ],
    party: [
      { label: '主题路线', icon: '旗', action: 'goRoutes' },
      { label: '党史故事', icon: '📖', action: 'goAssistant' },
      { label: '合影留念', icon: '📷', action: 'goServices' }
    ],
    team: [
      { label: '领取任务', icon: '📋', action: 'goRoutes' },
      { label: '团队协作', icon: '👥', action: 'goAssistant' },
      { label: '查看进度', icon: '✓', action: 'goRoutes' }
    ],
    senior: [
      { label: '语音导览', icon: '🎧', action: 'goAssistant' },
      { label: '附近服务', icon: '📍', action: 'goServices' },
      { label: '大字版', icon: '🔍', action: 'goSettings' }
    ]
  }
  return all[role] || all.visitor
}

/**
 * 获取首页亮点条数据（身份相关的能力展示）
 * @param {string} role
 * @returns {Array<{ label: string, desc: string }>}
 */
function getFeatureHighlights(role) {
  var all = {
    visitor: [
      { label: '随走随听', desc: '到点位自动播报' },
      { label: '小景导游', desc: '随时解答游览问题' },
      { label: '3 条路线', desc: '覆盖灵山核心看点' }
    ],
    student: [
      { label: '观察记录', desc: '每个点位可记录' },
      { label: '知识图谱', desc: '关联人文脉络' },
      { label: '进度查看', desc: '本机任务进度' }
    ],
    party: [
      { label: '红色点位', desc: '党史专题讲解' },
      { label: '历史原声', desc: '老照片老故事' },
      { label: '团队预约', desc: '定制学习路线' }
    ],
    team: [
      { label: '任务驱动', desc: '按包领取任务' },
      { label: '团队协作', desc: '分工完成打卡' },
      { label: '产出报告', desc: '自动汇总成果' }
    ],
    senior: [
      { label: '大字界面', desc: '字号加粗放大' },
      { label: '慢语速', desc: '0.7 倍速播报' },
      { label: '一键求助', desc: '随时联系服务' }
    ]
  }
  return all[role] || all.visitor
}

module.exports = {
  getThemeForRole,
  themeToStyleString,
  getRoleGreeting,
  getSmartChips,
  getFeatureHighlights
}
