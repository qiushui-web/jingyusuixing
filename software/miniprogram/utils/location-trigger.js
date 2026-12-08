const store = require('./runtime-store')
const { getDistanceMeters } = require('./geo')
const { getRecommendedLocation } = require('./location-service')
const POLL_INTERVAL_MS = 3000
const POLL_TIMEOUT_MS = 8000

class LocationTrigger {
  constructor() {
    this.watcher = null
    this.locationChangeHandler = null
    this.currentSpot = null
    this.lastTriggeredSpot = null
    this.distanceThreshold = 30
    this.isRunning = false
    this.onSpotEnter = null
    this.onSpotLeave = null
    this.onTransition = null
    this.lastLocation = null
    this.dwellTimer = null
    this.pendingSpot = null
    this.dwellTime = 5000
    this.confirmMode = true
    this.runToken = 0
    this.recommendedTimer = null
    this.pollTimer = null
    this.lastWalkingSpot = null
    this.lastWalkingAt = 0
  }

  start(options = {}) {
    this.deviceOnly = Boolean(options.deviceOnly)
    this.positionOnly = Boolean(options.positionOnly)
    if (this.isRunning) {
      // 已在运行：仅刷新回调与参数并重置触发状态（路线可能已切换），不重复拉起定位
      this.distanceThreshold = options.distanceThreshold || this.distanceThreshold
      this.onSpotEnter = options.onSpotEnter
      this.onSpotLeave = options.onSpotLeave
      this.onTransition = options.onTransition || null
      this.onLocationUpdate = options.onLocationUpdate || null
      this.dwellTime = options.dwellTime || this.dwellTime
      this.confirmMode = options.confirmMode !== false
      this.lastTriggeredSpot = null
      this.pendingSpot = null
      this.clearDwellTimer()
      return
    }
    
    this.distanceThreshold = options.distanceThreshold || 30
    this.onSpotEnter = options.onSpotEnter
    this.onSpotLeave = options.onSpotLeave
    this.onTransition = options.onTransition || null
    this.onLocationUpdate = options.onLocationUpdate || null
    this.dwellTime = options.dwellTime || 5000
    this.confirmMode = options.confirmMode !== false
    this.isRunning = true
    this.runToken += 1
    
    this.startLocationWatcher()
  }

  stop() {
    this.isRunning = false
    this.runToken += 1
    this.clearDwellTimer()
    this.pendingSpot = null
    this.currentSpot = null
    this.lastTriggeredSpot = null
    this.lastWalkingSpot = null
    this.lastWalkingAt = 0
    if (this.locationChangeHandler && typeof wx.offLocationChange === 'function') {
      wx.offLocationChange(this.locationChangeHandler)
    }
    if (this.watcher === true && typeof wx.stopLocationUpdate === 'function') {
      wx.stopLocationUpdate({ fail: () => {} })
    }
    this.watcher = null
    this.locationChangeHandler = null
    if (this.recommendedTimer) clearInterval(this.recommendedTimer)
    this.recommendedTimer = null
    clearTimeout(this.pollTimer)
    this.pollTimer = null
  }

  startLocationWatcher() {
    const that = this
    const token = this.runToken

    const recommendedLocation = !this.deviceOnly && getRecommendedLocation()
    if (recommendedLocation) {
      this.watcher = 'recommended'
      this.lastLocation = recommendedLocation
      this.handleLocationChange(recommendedLocation)
      this.recommendedTimer = setInterval(() => {
        const current = getRecommendedLocation()
        if (!that.isRunning || token !== that.runToken || !current) return
        that.lastLocation = current
        that.handleLocationChange(current)
      }, 1200)
      return
    }

    if (typeof wx.startLocationUpdate !== 'function' || typeof wx.onLocationChange !== 'function') {
      this.startPolling(token)
      return
    }
    
    wx.startLocationUpdate({
      type: 'gcj02',
      success: () => {
        if (!that.isRunning || token !== that.runToken) {
          if (typeof wx.stopLocationUpdate === 'function') wx.stopLocationUpdate({ fail: () => {} })
          return
        }
        that.locationChangeHandler = (res) => {
          that.handleLocationChange(res)
        }
        wx.onLocationChange(that.locationChangeHandler)
        that.watcher = true
      },
      fail: (err) => {
        if (!that.isRunning || token !== that.runToken) return
        if (/not implemented|not supported|未实现|不支持/i.test(err && err.errMsg || '')) that.startPolling(token)
        else that.failLocation(err)
      }
    })
  }

  startPolling(token) {
    if (typeof wx.getLocation !== 'function') {
      this.failLocation()
      return
    }
    this.watcher = 'polling'
    const poll = () => {
      if (!this.isRunning || token !== this.runToken) return
      let settled = false
      const finish = (error, location) => {
        if (settled || !this.isRunning || token !== this.runToken) return
        settled = true
        clearTimeout(this.pollTimer)
        if (error || !Number.isFinite(location?.latitude) || !Number.isFinite(location?.longitude)) {
          this.failLocation(error)
          return
        }
        const accuracy = Number(location.accuracy)
        const precise = accuracy > 0 && accuracy <= this.distanceThreshold
        if (this.onTransition) {
          this.onTransition({ type: 'polling', message: precise
            ? '正在定时刷新位置'
            : '定位精度不足，距离仅供参考' })
        }
        this.handleLocationChange({ ...location, source: 'polling', updatedAt: Date.now() }, precise)
        if (this.isRunning && token === this.runToken) this.pollTimer = setTimeout(poll, POLL_INTERVAL_MS)
      }
      this.pollTimer = setTimeout(() => finish({ errMsg: 'timeout' }), POLL_TIMEOUT_MS)
      try {
        wx.getLocation({ type: 'gcj02', success: location => finish(null, location), fail: error => finish(error) })
      } catch (error) {
        finish(error)
      }
    }
    poll()
  }

  failLocation(error) {
    const denied = /denied|permission|authorize|权限/i.test(error && (error.errMsg || error.message) || '')
    this.stop()
    if (this.onTransition) {
      this.onTransition({
        type: 'error',
        message: denied ? '请在小程序设置中允许位置权限。' : '暂时无法获取位置，仍可查看路线。'
      })
    }
  }

  handleLocationChange(location, allowArrival = true) {
    if (!this.isRunning) return
    
    const { latitude, longitude } = location
    this.lastLocation = location
    if (this.onLocationUpdate) this.onLocationUpdate(location)
    if (this.positionOnly) return
    if (!allowArrival || (!location.isRecommended && location.accuracy > this.distanceThreshold)) {
      this.clearDwellTimer()
      this.pendingSpot = null
      return
    }
    const routeSpots = this.getCurrentRouteSpots()
    
    if (!routeSpots || routeSpots.length === 0) return
    
    const nearestSpot = this.findNearestSpot(latitude, longitude, routeSpots)
    const nearestDistance = nearestSpot
      ? getDistanceMeters({ latitude, longitude }, nearestSpot)
      : Infinity
    
    if (nearestSpot && nearestDistance <= this.distanceThreshold) {
      if (this.lastTriggeredSpot !== nearestSpot.id) {
        if (this.confirmMode && this.pendingSpot !== nearestSpot.id) {
          this.pendingSpot = nearestSpot.id
          this.clearDwellTimer()
          this.dwellTimer = setTimeout(() => {
            this.dwellTimer = null
            // 驻留复核：等待期间走远或状态已变，就不再触发讲解
            if (!this.isRunning || this.pendingSpot !== nearestSpot.id || !this.lastLocation) {
              this.pendingSpot = null
              return
            }
            const stillNear = getDistanceMeters(this.lastLocation, nearestSpot) <= this.distanceThreshold
            const fresh = this.lastLocation.source !== 'polling' ||
              Date.now() - this.lastLocation.updatedAt <= POLL_INTERVAL_MS + 1000
            this.pendingSpot = null
            if (stillNear && fresh) this.triggerSpotEnter(nearestSpot)
          }, this.dwellTime)
          if (this.onTransition) {
            this.onTransition({
              type: 'approaching',
              spot: nearestSpot,
              distance: Math.round(nearestDistance),
              message: this.buildApproachMessage(nearestSpot, nearestDistance)
            })
          }
        } else if (!this.confirmMode) {
          this.triggerSpotEnter(nearestSpot)
        }
      }
    } else {
      if (this.currentSpot && this.onSpotLeave) {
        this.onSpotLeave(this.currentSpot)
      }
      if (this.pendingSpot) {
        this.clearDwellTimer()
        this.pendingSpot = null
      }
      this.currentSpot = null

      // 走远后解除“已讲解”标记，再次走近同一点位可以重新触发
      if (nearestSpot && nearestDistance > this.distanceThreshold * 2 && this.lastTriggeredSpot === nearestSpot.id) {
        this.lastTriggeredSpot = null
      }

      if (nearestSpot && nearestDistance <= this.distanceThreshold * 3) {
        // 节流：同一点位的途中提示 15 秒内只发一次，避免定位刷新刷屏
        const now = Date.now()
        if (this.lastWalkingSpot !== nearestSpot.id || now - this.lastWalkingAt > 15000) {
          this.lastWalkingSpot = nearestSpot.id
          this.lastWalkingAt = now
          if (this.onTransition) {
            this.onTransition({
              type: 'walking',
              spot: nearestSpot,
              distance: Math.round(nearestDistance),
              message: this.buildTransitionMessage(nearestSpot, nearestDistance)
            })
          }
        }
      }
    }
  }

  triggerSpotEnter(spot) {
    this.currentSpot = spot
    this.lastTriggeredSpot = spot.id
    this.pendingSpot = null

    if (this.onSpotEnter) {
      this.onSpotEnter(spot)
    }
    
    this.saveSpotVisit(spot)
    store.addExplorerExp(10)
  }

  confirmArrival(spot) {
    if (!spot) return
    this.triggerSpotEnter(spot)
  }

  selectSpotManually(spotId) {
    const routeSpots = this.getCurrentRouteSpots()
    const spot = routeSpots.find(s => s.id === spotId)
    if (!spot) return
    
    if (this.currentSpot && this.onSpotLeave) {
      this.onSpotLeave(this.currentSpot)
    }
    
    this.triggerSpotEnter(spot)
  }

  getNearbySpots() {
    if (!this.lastLocation) return []
    
    const { latitude, longitude } = this.lastLocation
    const routeSpots = this.getCurrentRouteSpots()
    
    return routeSpots
      .map(spot => {
        if (!spot.latitude || !spot.longitude) return null
        const distance = getDistanceMeters({ latitude, longitude }, spot)
        return { ...spot, distance: Math.round(distance) }
      })
      .filter(Boolean)
      .sort((a, b) => a.distance - b.distance)
  }

  getNextSpot() {
    const routeSpots = this.getCurrentRouteSpots()
    if (!this.currentSpot || routeSpots.length === 0) return null
    
    const currentIndex = routeSpots.findIndex(s => s.id === this.currentSpot.id)
    if (currentIndex < 0 || currentIndex >= routeSpots.length - 1) return null
    
    const nextSpot = routeSpots[currentIndex + 1]
    const distance = this.lastLocation
      ? Math.round(getDistanceMeters(
          { latitude: this.lastLocation.latitude, longitude: this.lastLocation.longitude },
          nextSpot
        ))
      : null
    
    return { ...nextSpot, distance }
  }

  buildApproachMessage(spot, distance) {
    if (distance <= this.distanceThreshold) {
      return `快到${spot.name}了，稍等一下我就帮你开始讲解。`
    }
    return `前方${Math.round(distance)}米就是${spot.name}，继续往前走。`
  }

  buildTransitionMessage(spot, distance) {
    const messages = [
      `离${spot.name}还有${Math.round(distance)}米，边走边看周围的建筑。`,
      `接下来去${spot.name}，路上可以留意一下两边的老房子。`,
      `往前走${Math.round(distance)}米到${spot.name}，路上不着急，慢慢走。`
    ]
    return messages[Math.floor(Math.random() * messages.length)]
  }

  buildTransitionGuide(fromSpot, toSpot) {
    if (!fromSpot || !toSpot) return ''
    const distance = (fromSpot.latitude && toSpot.latitude)
      ? Math.round(getDistanceMeters(fromSpot, toSpot))
      : null
    const distText = distance ? `大概走${distance}米` : '沿路往前走'
    
    const transitions = [
      `从${fromSpot.name}出来，${distText}就到${toSpot.name}。路上可以看看两边的老建筑，都是有些年头的。`,
      `下一站是${toSpot.name}，${distText}。走的时候注意脚下的石板路，都是老物件。`,
      `离开${fromSpot.name}，${distText}去${toSpot.name}。路上别光顾着低头走，抬头看看屋檐和门楣。`
    ]
    return transitions[Math.floor(Math.random() * transitions.length)]
  }

  clearDwellTimer() {
    if (this.dwellTimer) {
      clearTimeout(this.dwellTimer)
      this.dwellTimer = null
    }
  }

  getCurrentRouteSpots() {
    const state = store.getState()
    const routeId = state.activeRouteId
    
    if (!routeId) return []
    
    const { getRouteSpots } = require('./village-registry')
    return (getRouteSpots(routeId) || []).filter(spot => !this.deviceOnly || spot.reference)
  }

  findNearestSpot(lat, lng, spots) {
    let nearest = null
    let minDistance = Infinity
    
    for (const spot of spots) {
      if (!spot.latitude || !spot.longitude) continue
      
      const distance = getDistanceMeters({ latitude: lat, longitude: lng }, spot)
      
      if (distance < minDistance) {
        minDistance = distance
        nearest = spot
      }
    }
    
    return nearest
  }

  isWithinThreshold(lat, lng, spot) {
    const distance = getDistanceMeters({ latitude: lat, longitude: lng }, spot)
    return distance <= this.distanceThreshold
  }

  saveSpotVisit(spot) {
    const state = store.getState()
    const visitedSpots = state.visitedSpots || []
    
    if (!visitedSpots.includes(spot.id)) {
      visitedSpots.push(spot.id)
      store.saveState({
        ...state,
        visitedSpots,
        currentSpotId: spot.id,
        currentSpotName: spot.name
      })
    }
  }

  getCurrentSpot() {
    return this.currentSpot
  }

  setDistanceThreshold(threshold) {
    this.distanceThreshold = threshold
  }

  getLastLocation() {
    return this.lastLocation
  }
}

module.exports = LocationTrigger
