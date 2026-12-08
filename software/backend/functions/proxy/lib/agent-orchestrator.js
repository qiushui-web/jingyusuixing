const AGENT_VERSIONS = Object.freeze({
  knowledge: 'knowledge-v2',
  journey: 'journey-v1',
  service: 'service-v1',
  answer: 'answer-v1',
  verifier: 'verifier-v1'
})

function planAgentTasks({ intent = '', message = '' } = {}) {
  const normalizedIntent = String(intent || '').toLowerCase()
  const text = String(message || '')
  if (normalizedIntent === 'smalltalk' || /^(你好|您好|谢谢|再见|早上好|晚上好)[！!。.]?$/.test(text.trim())) return []
  if (normalizedIntent === 'route_weather' || /(路线|怎么走|下一站).*(天气|下雨|高温|冷)|(?:天气|下雨|高温|冷).*(路线|怎么走|下一站)/.test(text)) return ['knowledge', 'journey', 'service']
  if (normalizedIntent === 'route') return ['knowledge', 'journey']
  if (normalizedIntent === 'service' || /(天气|酒店|餐馆|卫生间|停车|观光车|服务)/.test(text)) return ['knowledge', 'service']
  return ['knowledge']
}

function buildAgentGraph(names = [], options = {}) {
  const selected = new Set(names)
  const nodes = names.map((name) => ({ name, version: AGENT_VERSIONS[name] || 'agent-v1', dependsOn: Array.isArray(options.dependencies && options.dependencies[name]) ? options.dependencies[name].filter((dependency) => selected.has(dependency)) : [] }))
  if (options.includeAnswer !== false) nodes.push({ name: 'answer', version: AGENT_VERSIONS.answer, dependsOn: names.slice() })
  return nodes
}

function createSharedState({ message = '', context = {}, intent = '', traceId = '' } = {}) {
  return { version: 'shared-state-v1', traceId: String(traceId || `trace-${Date.now()}`), request: { message: String(message || '').slice(0, 2000), intent: String(intent || '') }, context: { ...context }, agents: {}, failures: [], meta: { createdAt: Date.now() } }
}

function summarize(value, limit = 1200) {
  if (value == null) return ''
  let text
  try { text = typeof value === 'string' ? value : JSON.stringify(value) } catch (error) { text = String(value) }
  return String(text).slice(0, limit)
}

async function runAgentGraph(nodes = [], handlers = {}, state, options = {}) {
  const concurrency = Math.max(1, Math.min(3, Number(options.concurrency) || 3))
  const timeoutMs = Math.max(50, Number(options.timeoutMs) || 1500)
  const startedAt = Date.now()
  const pending = nodes.filter((node) => typeof handlers[node.name] === 'function')
  const completed = []
  const failed = []
  const finished = new Set()
  const failedNames = new Set()
  while (pending.length) {
    const blocked = pending.filter((node) => node.dependsOn.some((dependency) => failedNames.has(dependency)))
    blocked.forEach((node) => {
      pending.splice(pending.indexOf(node), 1)
      const failure = { name: node.name, version: node.version, dependsOn: node.dependsOn, code: 'AGENT_DEPENDENCY_FAILED', durationMs: 0 }
      failed.push(failure); state.failures.push(failure); failedNames.add(node.name); finished.add(node.name)
    })
    const ready = pending.filter((node) => node.dependsOn.every((dependency) => finished.has(dependency)))
    if (!ready.length) {
      pending.splice(0).forEach((node) => failed.push({ name: node.name, version: node.version, code: 'AGENT_DEPENDENCY_DEADLOCK', dependsOn: node.dependsOn }))
      break
    }
    const batch = ready.slice(0, concurrency)
    batch.forEach((node) => pending.splice(pending.indexOf(node), 1))
    await Promise.all(batch.map(async (node) => {
      const agentStartedAt = Date.now()
      const remaining = timeoutMs - (Date.now() - startedAt)
      if (remaining <= 0) {
        const failure = { name: node.name, version: node.version, code: 'AGENT_DEADLINE_EXCEEDED', durationMs: 0 }
        failed.push(failure); state.failures.push(failure); failedNames.add(node.name); finished.add(node.name); return
      }
      try {
        const result = await Promise.race([
          Promise.resolve().then(() => handlers[node.name](state, { node, traceId: state.traceId })),
          new Promise((resolve, reject) => setTimeout(() => { const error = new Error('agent_timeout'); error.code = 'AGENT_TIMEOUT'; reject(error) }, remaining))
        ])
        const record = { name: node.name, version: node.version, dependsOn: node.dependsOn, durationMs: Date.now() - agentStartedAt, inputSummary: summarize({ request: state.request, dependencies: node.dependsOn.map((name) => state.agents[name] || null) }, 900), outputSummary: summarize(result, 1400), result }
        state.agents[node.name] = result || {}
        completed.push(record); finished.add(node.name)
      } catch (error) {
        const failure = { name: node.name, version: node.version, dependsOn: node.dependsOn, code: error.code || 'AGENT_FAILED', message: error.message || String(error), durationMs: Date.now() - agentStartedAt }
        failed.push(failure); state.failures.push(failure); failedNames.add(node.name); finished.add(node.name)
      }
    }))
  }
  return { nodes, completed, failed, durationMs: Date.now() - startedAt, state }
}

async function runAgents(names = [], handlers = {}, options = {}) {
  const state = options.state || createSharedState({ message: options.message, context: options.context, intent: options.intent, traceId: options.traceId })
  const nodes = buildAgentGraph(names, { includeAnswer: false, dependencies: options.dependencies })
  return runAgentGraph(nodes, handlers, state, options)
}

module.exports = { AGENT_VERSIONS, planAgentTasks, buildAgentGraph, createSharedState, summarize, runAgentGraph, runAgents }
