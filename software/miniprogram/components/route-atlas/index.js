const mapData = require('../../data/lingshan-map')
const landmarks = {
  '灵山大佛': 'buddha',
  '灵山梵宫': 'palace',
  '九龙灌浴': 'fountain',
  '祥符禅寺': 'temple',
  '五印坛城': 'mandala',
  '曼飞龙塔': 'pagoda'
}

function located(point) {
  return Number.isFinite(point.latitude) && Number.isFinite(point.longitude)
}

function clamp(value, min, max) { return Math.max(min, Math.min(max, value)) }

Component({
  properties: {
    markers: { type: Array, value: [] },
    stops: { type: Array, value: [] },
    route: { type: Array, value: [] },
    focus: { type: String, value: '' },
    home: { type: Boolean, value: false },
    live: { type: Object, value: null },
    compact: { type: Boolean, value: false }
  },
  data: { pins: [], camera: '', dragging: false },
  observers: {
    'markers, stops, route, focus, live': function () { this.draw() }
  },
  lifetimes: { ready() { this.fitMap() } },
  pageLifetimes: { resize() { this.fitMap() } },
  methods: {
    fitMap() {
      this.createSelectorQuery().select('.atlas-frame').boundingClientRect(rect => {
        if (!rect || !rect.height || !rect.width) return
        // Fit the six landmark anchors into the available area, keeping the raster's aspect ratio.
        const width = Math.min(rect.width * 1.14, rect.height * 1.55 * mapData.width / mapData.height)
        const height = width * mapData.height / mapData.width
        this.setData({ plane: 'width:' + width + 'px;height:' + height + 'px;left:' +
          (rect.width / 2 - width * .48) + 'px;top:' + (rect.height / 2 - height * .32) + 'px' })
      }).exec()
    },
    draw() {
      const { markers, focus, route } = this.data
      const points = markers.filter(p => located(p) && p.id !== 999)
      if (this.data.live && located(this.data.live)) points.push({ ...this.data.live, id: 999, title: '我的位置' })
      const { minLatitude, maxLatitude, minLongitude, maxLongitude } = mapData.bounds
      const x = lng => 100 * (lng - minLongitude) / (maxLongitude - minLongitude)
      const y = lat => 100 * (maxLatitude - lat) / (maxLatitude - minLatitude)
      const pins = points.filter(p => p.longitude >= minLongitude && p.longitude <= maxLongitude &&
        p.latitude >= minLatitude && p.latitude <= maxLatitude).map(p => {
        const title = p.title || (p.callout && p.callout.content || '').split('\n')[0]
        return { id: p.id, key: p.poiId || String(p.id), title, order: p.routeIndex,
          art: landmarks[title] || '', icon: p.iconPath, x: x(p.longitude), y: y(p.latitude) }
      })
      const chosen = pins.find(p => p.key === focus)
      const live = pins.find(p => p.id === 999)
      const target = chosen || (!this.browsing && live)
      const ratio = mapData.height / mapData.width
      const routePoints = (route || []).filter(located).filter(point =>
        point.longitude >= minLongitude && point.longitude <= maxLongitude &&
        point.latitude >= minLatitude && point.latitude <= maxLatitude)
      const routeSegments = routePoints.slice(1).map((point, index) => {
        const previous = routePoints[index]
        const x1 = x(previous.longitude)
        const y1 = y(previous.latitude)
        const x2 = x(point.longitude)
        const y2 = y(point.latitude)
        const dx = x2 - x1
        const dy = y2 - y1
        const length = Math.sqrt(dx * dx + dy * dy * ratio * ratio)
        return {
          left: (x1 + x2) / 2,
          top: (y1 + y2) / 2,
          width: length,
          angle: Math.atan2(dy * ratio, dx) * 180 / Math.PI
        }
      })
      const update = { pins, routeSegments }
      if (focus !== this.lastFocus || (!target && this.focusX != null) || target && (target.x !== this.focusX || target.y !== this.focusY)) {
        this.lastFocus = focus
        this.focusX = target && target.x
        this.focusY = target && target.y
        this.zoom = target ? 1.16 : 1
        this.panX = target ? (.48 * 100 - target.x) * this.zoom : 0
        this.panY = target ? (32 - target.y) * this.zoom : 0
        update.camera = this.cameraStyle()
      }
      this.setData(update)
    },
    cameraStyle() {
      return 'translate(' + (this.panX || 0) + '%,' + (this.panY || 0) + '%) scale(' + (this.zoom || 1) + ')'
    },
    touchStart(event) {
      const t = event.touches[0]
      this.gesture = { x: t.clientX, y: t.clientY, startX: this.panX || 0, startY: this.panY || 0 }
      this.createSelectorQuery().select('.atlas-world').boundingClientRect(rect => {
        if (rect) this.worldSize = { w: rect.width / (this.zoom || 1), h: rect.height / (this.zoom || 1) }
      }).exec()
    },
    touchMove(event) {
      const g = this.gesture
      if (!g || !this.worldSize) return
      const dx = event.touches[0].clientX - g.x
      const dy = event.touches[0].clientY - g.y
      if (!g.moved && Math.abs(dx) + Math.abs(dy) < 5) return
      if (!g.moved) { this.browsing = true; this.triggerEvent('pan') }
      g.moved = true
      this.panX = clamp(g.startX + dx * 100 / this.worldSize.w, -43, 43)
      this.panY = clamp(g.startY + dy * 100 / this.worldSize.h, -43, 43)
      this.setData({ dragging: true, camera: this.cameraStyle() })
    },
    touchEnd() {
      this.ignoreTapUntil = this.gesture && this.gesture.moved ? Date.now() + 180 : 0
      this.gesture = null
      if (this.data.dragging) this.setData({ dragging: false })
    },
    follow() { this.browsing = false; this.lastFocus = undefined; this.draw() },
    reset() {
      this.browsing = true
      this.lastFocus = undefined
      this.panX = this.panY = 0
      this.zoom = 1
      this.setData({ camera: this.cameraStyle() })
    },
    tap(event) {
      if (Date.now() < this.ignoreTapUntil) return
      this.lastFocus = undefined
      this.triggerEvent('markertap', { markerId: Number(event.currentTarget.dataset.id) })
    }
  }
})
