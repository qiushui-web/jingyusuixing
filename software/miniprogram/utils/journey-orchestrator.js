const { cloud: weChatCloud } = require('./finclip-platform')
const store = require('./runtime-store')
const { getFeatureAction } = require('./feature-registry')
const { buildServiceContext } = require('./service-context')
const {
  getDefaultVillage,
  getStoryLineById,
  getTaskPackageById,
  getRouteSpots,
  getSpotById
} = require('./village-registry')

const EVENT_LIMIT = 30
const SAME_EVENT_COOLDOWN_MS = 1500

class JourneyOrchestrator {
  getContext(state = store.getState()) {
    const fallbackVillage = getDefaultVillage()
    const villageId = state.selectedVillageId || (fallbackVillage && fallbackVillage.id) || ''
    const route = state.activeRouteId ? getStoryLineById(state.activeRouteId, villageId) : null
    const taskPackage = state.activePackageId ? getTaskPackageById(state.activePackageId, villageId) : null
    const flow = state.journeyFlow || {}
    const routeSpots = route ? getRouteSpots(route.id) : []
    const currentSpot = getSpotById(flow.currentSpotId) || null
    const currentIndex = currentSpot ? routeSpots.findIndex((spot) => spot.id === currentSpot.id) : -1
    const nextSpot = routeSpots[currentIndex + 1] || (currentIndex < 0 ? routeSpots[0] : null)
    return {
      ...buildServiceContext(state, {
        currentSpotId: currentSpot ? currentSpot.id : '',
        spotId: currentSpot ? currentSpot.id : '',
        nextSpotId: nextSpot ? nextSpot.id : '',
        stage: flow.stage || (route ? 'ready' : 'planning'),
        entry: flow.lastFeature || 'journey'
      }),
      stage: flow.stage || (route ? 'ready' : 'planning'),
      villageId,
      villageName: state.selectedVillageName || (fallbackVillage && fallbackVillage.name) || '当前景区',
      role: state.selectedRole || 'visitor',
      routeId: route ? route.id : '',
      routeName: route ? route.name : '尚未选择路线',
      taskPackageId: taskPackage ? taskPackage.id : '',
      taskPackageName: taskPackage ? taskPackage.name : '',
      currentSpotId: currentSpot ? currentSpot.id : '',
      currentSpotName: currentSpot ? currentSpot.name : '',
      nextSpotId: nextSpot ? nextSpot.id : '',
      nextSpotName: nextSpot ? nextSpot.name : '',
      completedSpotIds: Array.isArray(flow.completedSpotIds) ? flow.completedSpotIds : [],
      lastFeature: flow.lastFeature || 'home',
      lastEventAt: Number(flow.lastEventAt || 0)
    }
  }

  record(type, payload = {}, options = {}) {
    const state = store.getState()
    const flow = state.journeyFlow || {}
    const now = Date.now()
    const entityId = String(payload.spotId || payload.routeId || payload.placeId || '')
    const previous = (flow.events || [])[0]
    if (previous && previous.type === type && previous.entityId === entityId && now - previous.createdAt < SAME_EVENT_COOLDOWN_MS) {
      return this.getContext(state)
    }

    const completedSpotIds = new Set(Array.isArray(flow.completedSpotIds) ? flow.completedSpotIds : [])
    if (type === 'spot_completed' && payload.spotId) completedSpotIds.add(payload.spotId)
    const nextFlow = {
      ...flow,
      stage: this.resolveStage(type, flow.stage),
      currentSpotId: payload.spotId || flow.currentSpotId || '',
      lastFeature: payload.feature || this.resolveFeature(type),
      lastEventAt: now,
      completedSpotIds: Array.from(completedSpotIds),
      events: [{ type, entityId, payload: this.compactPayload(payload), createdAt: now }]
        .concat(Array.isArray(flow.events) ? flow.events : [])
        .slice(0, EVENT_LIMIT)
    }
    store.saveState({ ...state, journeyFlow: nextFlow })
    if (options.sync !== false) this.syncWithBackend(type, payload, nextFlow)
    return this.getContext({ ...state, journeyFlow: nextFlow })
  }

  resolveStage(type, currentStage = 'planning') {
    if (type === 'route_selected' || type === 'route_opened') return 'ready'
    if (type === 'spot_viewed' || type === 'guide_started') return 'visiting'
    if (type === 'spot_completed') return 'continuing'
    if (type === 'service_opened' || type === 'place_viewed') return currentStage === 'planning' ? 'exploring' : currentStage
    if (type === 'journey_finished') return 'completed'
    return currentStage || 'planning'
  }

  resolveFeature(type) {
    if (/route|spot|guide|task/.test(type)) return 'guide'
    if (/service|place|discover|booking/.test(type)) return 'places'
    if (/assistant|question/.test(type)) return 'assistant'
    return 'journey'
  }

  compactPayload(payload = {}) {
    return Object.keys(payload).slice(0, 12).reduce((result, key) => {
      const value = payload[key]
      if (['string', 'number', 'boolean'].includes(typeof value)) result[key] = typeof value === 'string' ? value.slice(0, 200) : value
      return result
    }, {})
  }

  getNextActions(state = store.getState()) {
    const context = this.getContext(state)
    const actions = []
    if (!context.routeId) {
      actions.push({ id: 'route-list', title: '先选择一条路线', desc: '根据时间和游览方式安排顺序', icon: '路' })
    } else if (context.nextSpotId) {
      actions.push({ id: 'next-spot', title: `下一站：${context.nextSpotName}`, desc: `沿“${context.routeName}”继续游览`, icon: '下', spotId: context.nextSpotId })
    } else {
      actions.push({ id: 'continue-route', title: '查看当前路线', desc: context.routeName, icon: '线' })
    }
    actions.push({ id: 'ask-next', title: '让小景综合推荐', desc: '结合当前位置、路线和游览偏好', icon: '问' })
    actions.push({ id: 'service-hub', title: '补充现场服务', desc: '查找卫生间、休息、餐饮与观光车', icon: '服' })
    return actions.slice(0, 3)
  }

  getHomeModel() {
    const context = this.getContext()
    const stageLabels = {
      planning: '正在规划行程', ready: '路线已经准备好', visiting: '正在景点游览',
      continuing: '可以继续下一站', exploring: '正在查看周边', completed: '本次行程已完成'
    }
    return {
      context,
      title: stageLabels[context.stage] || '继续当前行程',
      summary: context.currentSpotName
        ? `${context.currentSpotName} · ${context.routeName}`
        : `${context.routeName} · ${context.villageName}`,
      actions: this.getNextActions()
    }
  }

  openAction(actionOrId, extra = {}) {
    const action = typeof actionOrId === 'string' ? (getFeatureAction(actionOrId) || { id: actionOrId }) : (actionOrId || {})
    const id = action.id
    const context = this.getContext()
    this.record('feature_opened', { feature: action.sectionId || id, actionId: id }, { sync: false })

    if (id === 'next-spot' && (action.spotId || extra.spotId)) return wx.navigateTo({ url: `/pages/scenic-detail/index?id=${action.spotId || extra.spotId}` })
    if (id === 'continue-route') return context.routeId
      ? wx.navigateTo({ url: `/pages/route-detail/index?id=${context.routeId}&village=${context.villageId}` })
      : wx.navigateTo({ url: '/pages/route-list/index' })
    if (id === 'route-list') return wx.navigateTo({ url: '/pages/route-list/index' })
    if (id === 'current-task') return context.taskPackageId
      ? wx.navigateTo({ url: `/pages/task-detail/index?id=${context.taskPackageId}` })
      : wx.navigateTo({ url: '/pages/task-engine/index' })
    if (id === 'discover') return wx.switchTab({ url: '/pages/memory/index' })
    if (id === 'service-hub') return wx.navigateTo({ url: '/pages/service-hub/index' })
    if (id === 'bookings') return wx.navigateTo({ url: '/pages/bookings/index' })
    if (id === 'profile' || id === 'journey-report') return wx.switchTab({ url: '/pages/profile/index' })
    if (id === 'role-select') return wx.navigateTo({ url: `/pages/role-select/index?village=${context.villageId}` })
    if (id === 'voice-settings') return wx.navigateTo({ url: '/packages/admin/settings/index' })
    if (id === 'ask-next' || id === 'ask-service') {
      const prompt = id === 'ask-service'
        ? '请结合我的当前位置和当前路线，推荐最近的卫生间、休息点、餐饮和游客服务。'
        : `我正在${context.villageName}，当前路线是${context.routeName}${context.currentSpotName ? `，刚游览到${context.currentSpotName}` : ''}。请综合判断下一步最适合去哪里。`
      return require('./navigation').openAssistant({ prompt, context: { ...context, entry: 'journey-orchestrator' } })
    }
    return false
  }

  syncWithBackend(type, payload, flow) {
    if (!weChatCloud || typeof weChatCloud.callFunction !== 'function') return
    const context = this.getContext({ ...store.getState(), journeyFlow: flow })
    weChatCloud.callFunction({
      name: 'discover',
      data: { action: 'orchestrateJourney', eventType: type, payload: this.compactPayload(payload), context }
    }).then((response) => {
      const result = response && response.result
      if (!result || !result.success) return
      const latestState = store.getState()
      const latestFlow = latestState.journeyFlow || {}
      if (Number(latestFlow.lastEventAt || 0) !== Number(flow.lastEventAt || 0)) return
      store.saveState({
        ...latestState,
        journeyFlow: {
          ...latestFlow,
          backendStage: result.stage || '',
          backendResolvedAt: Number(result.resolvedAt || Date.now()),
          backendNextActions: Array.isArray(result.nextActions) ? result.nextActions.slice(0, 3) : []
        }
      })
    }).catch((error) => {
      console.warn('行程云端同步暂时不可用，本地行程不受影响：', error)
    })
  }
}

module.exports = new JourneyOrchestrator()
module.exports.JourneyOrchestrator = JourneyOrchestrator
