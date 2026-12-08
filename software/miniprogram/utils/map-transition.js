/**
 * map-transition.js — 地图过渡动效工具库
 *
 * 5 层过渡工作流：
 *   L1  Camera Arc        弧线镜头（缩放→平移→聚焦）
 *   L2  Marker Lifecycle  标记生命周期（淡入/淡出/状态切换）
 *   L3  Overlay Motion    覆盖层动画（卡片滑入/筛选淡变）
 *   L4  Route Morphing    路线渐变（折线/圆/多边形）
 *   L5  Scene Sequence    场景编排（多元素协调时序）
 *
 * 使用方式：
 *   const mapFx = require('../../utils/map-transition')
 *   mapFx.arcFocus(this, targetPoint, { fromScale: 15, toScale: 17 })
 */

const ARC_DURATION = 680          // 弧线镜头总时长 ms
const ARC_EASE_STEPS = 8          // 插值步数
const MARKER_FADE_MS = 220        // 标记淡入淡出 ms
const OVERLAY_SLIDE_MS = 280      // 覆盖层滑动 ms
const STAGGER_DELAY = 40          // 逐帧错开间隔 ms

/* ─────────────── L1 Camera Arc ─────────────── */

/**
 * 弧线镜头：先缩小视野 → 平移到目标 → 放大聚焦
 * 比直接 setData 跳转更有方向感和空间感
 *
 * @param {Object}  page        Page 实例 (this)
 * @param {Object}  target      { latitude, longitude }
 * @param {Object}  [opts]      { fromScale, toScale, midScale, duration, setDataKey }
 */
function arcFocus(page, target, opts = {}) {
  const {
    fromScale = page.data.mapScale || 15,
    toScale = 17,
    midScale = Math.max(13, Math.min(fromScale, toScale) - 1),
    duration = ARC_DURATION,
    setDataKey = ''
  } = opts

  const from = {
    latitude: page.data.mapLatitude,
    longitude: page.data.mapLongitude
  }

  const stepMs = Math.round(duration / ARC_EASE_STEPS)
  let step = 0

  // 三阶段弧线：zoom-out (0→30%) → pan (30→70%) → zoom-in (70→100%)
  const keyframes = []
  for (let i = 0; i <= ARC_EASE_STEPS; i++) {
    const progress = i / ARC_EASE_STEPS
    let scale, lat, lng

    if (progress <= 0.3) {
      // zoom-out phase
      const t = progress / 0.3
      const eased = easeOutQuad(t)
      scale = lerp(fromScale, midScale, eased)
      lat = from.latitude
      lng = from.longitude
    } else if (progress <= 0.7) {
      // pan phase
      const t = (progress - 0.3) / 0.4
      const eased = easeInOutCubic(t)
      scale = midScale
      lat = lerp(from.latitude, target.latitude, eased)
      lng = lerp(from.longitude, target.longitude, eased)
    } else {
      // zoom-in phase
      const t = (progress - 0.7) / 0.3
      const eased = easeOutBack(t)
      scale = lerp(midScale, toScale, eased)
      lat = target.latitude
      lng = target.longitude
    }

    keyframes.push({ mapLatitude: lat, mapLongitude: lng, mapScale: scale })
  }

  // 顺序执行关键帧
  function playFrame() {
    if (step >= keyframes.length) return
    const frame = keyframes[step]
    const update = setDataKey
      ? { [`${setDataKey}.mapLatitude`]: frame.mapLatitude, [`${setDataKey}.mapLongitude`]: frame.mapLongitude, [`${setDataKey}.mapScale`]: frame.mapScale }
      : frame
    page.setData(update)
    step++
    if (step < keyframes.length) {
      setTimeout(playFrame, stepMs)
    }
  }

  playFrame()
}

/**
 * 平滑复位：先缩小到全景 → 居中 → 恢复默认缩放
 */
function smoothReset(page, zone, opts = {}) {
  const { toScale = 15, duration = 520 } = opts
  const target = zone && zone.center
    ? { latitude: zone.center.latitude, longitude: zone.center.longitude }
    : { latitude: page.data.mapLatitude, longitude: page.data.mapLongitude }

  arcFocus(page, target, {
    fromScale: page.data.mapScale || 17,
    toScale,
    midScale: Math.max(12, (page.data.mapScale || 17) - 2),
    duration
  })

  // 延迟调用 includePoints 做最终适配
  setTimeout(() => {
    try {
      const mapCtx = wx.createMapContext('route-guide-map', page)
      const points = (page.data.routeIncludePoints && page.data.routeIncludePoints.length
        ? page.data.routeIncludePoints
        : (page.data.mapMarkers || []).map((m) => ({ latitude: m.latitude, longitude: m.longitude })))
      if (points.length > 1) {
        mapCtx.includePoints({ points, padding: [48, 32, 48, 32] })
      }
    } catch (e) { /* ignore */ }
  }, duration + 60)
}

/**
 * 轻柔跟随：用于位置更新时的平滑跟随，不走完整弧线
 */
function gentleFollow(page, target, opts = {}) {
  const { duration = 350, scaleDelta = 0 } = opts
  const from = { latitude: page.data.mapLatitude, longitude: page.data.mapLongitude }
  const toScale = (page.data.mapScale || 16) + scaleDelta
  const steps = 4
  const stepMs = Math.round(duration / steps)
  let step = 0

  function tick() {
    step++
    const t = easeOutQuad(step / steps)
    page.setData({
      mapLatitude: lerp(from.latitude, target.latitude, t),
      mapLongitude: lerp(from.longitude, target.longitude, t),
      ...(scaleDelta ? { mapScale: lerp(page.data.mapScale || 16, toScale, t) } : {})
    })
    if (step < steps) setTimeout(tick, stepMs)
  }
  tick()
}

/* ─────────────── L2 Marker Lifecycle ─────────────── */

/**
 * 分阶段标记更新：先淡出移除的 → 再淡入新增的
 * 避免标记瞬间消失/出现的生硬感
 *
 * @param {Object}   page          Page 实例
 * @param {Array}    nextMarkers   目标标记数组
 * @param {string}   markersKey    setData 中的键名，默认 'mapMarkers'
 */
function staggerMarkers(page, nextMarkers, markersKey = 'mapMarkers') {
  const current = page.data[markersKey] || []
  const currentIds = new Set(current.map((m) => m.id))
  const nextIds = new Set(nextMarkers.map((m) => m.id))

  const removing = current.filter((m) => !nextIds.has(m.id))
  const adding = nextMarkers.filter((m) => !currentIds.has(m.id))
  const keeping = nextMarkers.filter((m) => currentIds.has(m.id))

  // Phase 1: 淡出要移除的标记（alpha → 0）
  if (removing.length) {
    const faded = current.map((m) =>
      nextIds.has(m.id) ? m : { ...m, alpha: 0 }
    )
    page.setData({ [markersKey]: faded })
  }

  // Phase 2: 移除淡出后的标记 + 加入新标记（alpha=0）
  setTimeout(() => {
    const withNew = [...keeping, ...adding.map((m) => ({ ...m, alpha: 0 }))]
    page.setData({ [markersKey]: withNew })

    // Phase 3: 新标记淡入（alpha → 1），逐个错开
    adding.forEach((marker, i) => {
      setTimeout(() => {
        const idx = withNew.findIndex((m) => m.id === marker.id)
        if (idx < 0) return
        const key = `${markersKey}[${idx}].alpha`
        page.setData({ [key]: 1 })
      }, i * STAGGER_DELAY)
    })
  }, removing.length ? MARKER_FADE_MS : 0)
}

/**
 * 高亮单个标记：放大 + 切换 callout 为常显
 */
function highlightMarker(page, markerId, markersKey = 'mapMarkers') {
  const markers = page.data[markersKey] || []
  const updates = {}
  markers.forEach((m, i) => {
    const isTarget = m.id === markerId
    updates[`${markersKey}[${i}].width`] = isTarget ? 38 : 32
    updates[`${markersKey}[${i}].height`] = isTarget ? 45 : 38
    updates[`${markersKey}[${i}].callout.display`] = isTarget ? 'ALWAYS' : 'BYCLICK'
  })
  page.setData(updates)
}

/* ─────────────── L3 Overlay Motion ─────────────── */

/**
 * 为覆盖层添加过渡态，在 setData 前先标记 entering → 下一帧标记 entered
 * 配合 CSS transition 实现滑入/淡入效果
 *
 * @param {Object}  page      Page 实例
 * @param {string}  stateKey  控制显隐的 data 键（如 'showTargetCard'）
 * @param {Object}  payload   同时设置的其他 data（如 focusedMapPoint）
 */
function overlayEnter(page, stateKey, payload = {}) {
  page.setData({ [stateKey]: false, ...payload }, () => {
    // 下一帧触发进入动画（CSS transition 接管）
    setTimeout(() => {
      page.setData({ [stateKey]: true })
    }, 30)
  })
}

/**
 * 覆盖层退场动画，先标记 leaving → 动画结束后真正隐藏
 */
function overlayLeave(page, stateKey, onDone) {
  page.setData({ [`${stateKey}Leaving`]: true })
  setTimeout(() => {
    page.setData({ [stateKey]: false, [`${stateKey}Leaving`]: false })
    if (typeof onDone === 'function') onDone()
  }, OVERLAY_SLIDE_MS)
}

/* ─────────────── L4 Route Morphing ─────────────── */

/**
 * 路线渐变更新：先淡化旧线 → 更新数据 → 淡入新线
 * 适用于步行路线从直线升级为实际路径的场景
 */
function morphPolyline(page, newPolyline, key = 'mapPolylines', extraLines = []) {
  // 旧线变细变透明
  const oldLine = page.data[key]
  if (oldLine && oldLine.length) {
    page.setData({
      [`${key}[0].width`]: 2,
      [`${key}[0].color`]: '#1B78C833'
    })
  }

  // 延迟后切换为新线（足迹线等附加线一并带上）
  setTimeout(() => {
    // 新线从细开始
    const thinLine = newPolyline.map((seg) => ({ ...seg, width: 2, color: '#1B78C866' }))
    page.setData({ [key]: thinLine.concat(extraLines) })

    // 再渐粗到正常
    setTimeout(() => {
      page.setData({ [key]: newPolyline.concat(extraLines) })
    }, 180)
  }, 200)
}

/* ─────────────── L5 Scene Sequence ─────────────── */

/**
 * 场景编排：按时间轴顺序执行多个动效步骤
 *
 * 用法：
 *   mapFx.sequence(page, [
 *     { delay: 0,   run: (p) => overlayLeave(p, 'showTargetCard') },
 *     { delay: 300, run: (p) => arcFocus(p, target) },
 *     { delay: 700, run: (p) => overlayEnter(p, 'showTargetCard', { focusedMapPoint }) },
 *     { delay: 900, run: (p) => highlightMarker(p, markerId) }
 *   ])
 */
function sequence(page, steps) {
  steps.forEach(({ delay, run }) => {
    if (delay === 0) {
      run(page)
    } else {
      setTimeout(() => run(page), delay)
    }
  })
}

/**
 * 到达动画编排：地图聚焦 + 卡片滑入 + 标记高亮
 */
function arrivalSequence(page, point, markerId, opts = {}) {
  const { mapId = 'route-guide-map', markersKey = 'mapMarkers' } = opts

  sequence(page, [
    // T+0: 镜头弧线聚焦
    { delay: 0, run: (p) => arcFocus(p, { latitude: point.latitude, longitude: point.longitude }, { toScale: 16 }) },
    // T+200: 高亮标记
    { delay: 200, run: (p) => highlightMarker(p, markerId, markersKey) },
    // T+400: 目标卡片滑入
    { delay: 400, run: (p) => overlayEnter(p, 'showTargetCard', { focusedMapPoint: point }) },
  ])
}

/**
 * 筛选过渡编排：标记淡变 + 镜头调整
 */
function filterSequence(page, nextMarkers, nextPoints, filter) {
  sequence(page, [
    // T+0: 分阶段标记更新
    { delay: 0, run: (p) => staggerMarkers(p, nextMarkers) },
    // T+300: 更新筛选状态和显示点位
    { delay: 300, run: (p) => p.setData({
      activeMapFilter: filter,
      displayMapPoints: nextPoints,
      focusedMapPoint: nextPoints.includes(p.data.focusedMapPoint)
        ? p.data.focusedMapPoint
        : (nextPoints[0] || null)
    })}
  ])
}

/* ─────────────── Math helpers ─────────────── */

function lerp(a, b, t) {
  return a + (b - a) * t
}

function easeOutQuad(t) {
  return 1 - (1 - t) * (1 - t)
}

function easeInOutCubic(t) {
  return t < 0.5
    ? 4 * t * t * t
    : 1 - Math.pow(-2 * t + 2, 3) / 2
}

function easeOutBack(t) {
  const c1 = 1.70158
  const c3 = c1 + 1
  return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2)
}

module.exports = {
  // L1 Camera
  arcFocus,
  smoothReset,
  gentleFollow,
  // L2 Markers
  staggerMarkers,
  highlightMarker,
  // L3 Overlay
  overlayEnter,
  overlayLeave,
  // L4 Route
  morphPolyline,
  // L5 Sequence
  sequence,
  arrivalSequence,
  filterSequence,
  // Constants
  ARC_DURATION,
  MARKER_FADE_MS,
  OVERLAY_SLIDE_MS,
  STAGGER_DELAY
}
