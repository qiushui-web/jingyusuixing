class JourneyFlowService {
  normalizeContext(context = {}) {
    return {
      stage: String(context.stage || 'planning').slice(0, 30),
      villageId: String(context.villageId || '').slice(0, 100),
      villageName: String(context.villageName || '').slice(0, 100),
      role: String(context.role || 'visitor').slice(0, 30),
      routeId: String(context.routeId || '').slice(0, 100),
      routeName: String(context.routeName || '').slice(0, 100),
      currentSpotId: String(context.currentSpotId || '').slice(0, 100),
      currentSpotName: String(context.currentSpotName || '').slice(0, 100),
      nextSpotId: String(context.nextSpotId || '').slice(0, 100),
      nextSpotName: String(context.nextSpotName || '').slice(0, 100),
      taskPackageId: String(context.taskPackageId || '').slice(0, 100)
    }
  }

  resolveStage(eventType, context) {
    if (/route_selected|route_opened/.test(eventType)) return 'ready'
    if (/spot_viewed|guide_started/.test(eventType)) return 'visiting'
    if (eventType === 'spot_completed') return context.nextSpotId ? 'continuing' : 'completed'
    if (/service_opened|discover_opened|place_viewed/.test(eventType)) return context.routeId ? context.stage : 'exploring'
    return context.stage || 'planning'
  }

  buildNextActions(context, stage) {
    const actions = []
    if (!context.routeId) actions.push({ id: 'route-list', reason: '尚未选择路线' })
    else if (context.nextSpotId) actions.push({ id: 'next-spot', spotId: context.nextSpotId, reason: `继续前往${context.nextSpotName}` })
    else actions.push({ id: 'continue-route', reason: '返回当前路线' })
    actions.push({ id: 'ask-next', reason: '结合行程上下文获得综合建议' })
    actions.push({ id: 'service-hub', reason: '补充现场便民服务' })
    if (stage === 'completed') actions.unshift({ id: 'journey-report', reason: '查看本次导览足迹' })
    return actions.slice(0, 3)
  }

  orchestrate(event = {}) {
    const context = this.normalizeContext(event.context)
    const eventType = String(event.eventType || 'context_refresh').slice(0, 50)
    const stage = this.resolveStage(eventType, context)
    return {
      success: true,
      stage,
      context: { ...context, stage },
      nextActions: this.buildNextActions(context, stage),
      resolvedAt: Date.now()
    }
  }
}

module.exports = JourneyFlowService
