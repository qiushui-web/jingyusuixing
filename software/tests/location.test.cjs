const assert = require('node:assert/strict')
const { test } = require('node:test')
const LocationTrigger = require('../miniprogram/utils/location-trigger')

test('宿主缺少连续定位时定时取样，低精度样本与停止后的回调不能触发到点', ({ mock }) => {
  mock.timers.enable({ apis: ['setTimeout'] })
  const point = { latitude: 31.4147, longitude: 120.094, id: 'test-stop' }
  let requested
  const updates = []
  const arrivals = []
  global.wx = {
    getStorageSync: () => ({}),
    onLocationChange() {},
    startLocationUpdate: options => options.fail({ errMsg: 'startLocationUpdate:fail api not implemented' }),
    getLocation: options => { requested = options }
  }
  const trigger = new LocationTrigger()
  trigger.getCurrentRouteSpots = () => [point]
  trigger.saveSpotVisit = () => {}
  trigger.triggerSpotEnter = spot => arrivals.push(spot.id)
  try {
    trigger.start({ confirmMode: false, onLocationUpdate: location => updates.push(location) })
    assert.equal(trigger.watcher, 'polling')
    const first = requested
    first.success({ ...point, accuracy: 65 })
    assert.equal(updates.length, 1)
    assert.equal(updates[0].source, 'polling')
    assert.equal(arrivals.length, 0)
    mock.timers.tick(3000)
    assert.notEqual(requested, first)
    requested.success({ ...point, accuracy: 10 })
    assert.deepEqual(arrivals, [point.id])
    mock.timers.tick(3000)
    trigger.stop()
    requested.success({ ...point, accuracy: 10 })
    mock.timers.tick(20000)
    assert.equal(updates.length, 2)
    assert.deepEqual(arrivals, [point.id])
  } finally {
    trigger.stop()
    delete global.wx
  }
})

test('连续定位权限被拒时显示权限提示，不再请求单次定位', () => {
  let requests = 0
  let transition
  global.wx = {
    getStorageSync: () => ({}),
    onLocationChange() {},
    startLocationUpdate: options => options.fail({ errMsg: 'startLocationUpdate:fail permission denied' }),
    getLocation: () => { requests += 1 }
  }
  const trigger = new LocationTrigger()
  try {
    trigger.start({ onTransition: event => { transition = event } })
    assert.equal(trigger.isRunning, false)
    assert.equal(requests, 0)
    assert.equal(transition.type, 'error')
    assert.match(transition.message, /允许位置权限/)
  } finally {
    trigger.stop()
    delete global.wx
  }
})

test('六站和手机共用固定底图坐标，切换筛选和移出图幅不会挪动地标', () => {
  const registry = require('../miniprogram/utils/village-registry')
  const { bounds } = require('../miniprogram/data/lingshan-map')
  const spots = registry.getRouteSpots('ls-route-classic')
  let component
  global.Component = value => { component = value }
  try { require('../miniprogram/components/route-atlas/index') } finally { delete global.Component }
  const scene = {
    ...component.methods,
    data: { focus: '', markers: spots.map(spot => ({ ...spot, title: spot.name, poiId: spot.id })) },
    setData(values) { Object.assign(this.data, values) }
  }
  scene.draw()
  assert.equal(scene.data.pins.length, 6)
  for (const pin of scene.data.pins) {
    const spot = spots.find(item => item.id === pin.key)
    assert.ok(Math.abs(bounds.minLongitude + pin.x / 100 * (bounds.maxLongitude - bounds.minLongitude) - spot.longitude) < 1e-8)
    assert.ok(Math.abs(bounds.maxLatitude - pin.y / 100 * (bounds.maxLatitude - bounds.minLatitude) - spot.latitude) < 1e-8)
    scene.data.live = spot
    scene.draw()
    const live = scene.data.pins.find(item => item.id === 999)
    assert.deepEqual([live.x, live.y], [pin.x, pin.y])
  }
  const first = scene.data.pins[0]
  scene.data.markers = [scene.data.markers[0]]
  scene.data.live = { latitude: 32, longitude: 121 }
  scene.draw()
  assert.deepEqual(scene.data.pins, [first])
})
