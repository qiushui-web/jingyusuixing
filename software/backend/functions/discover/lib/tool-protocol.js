const PERMISSIONS = Object.freeze({ public: 0, user: 1, operator: 2, admin: 3 })

function validateSchema(value, schema = {}, path = 'arguments') {
  if (!schema || !schema.type) return null
  if (schema.type === 'object') {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return `${path} 必须是对象`
    const required = Array.isArray(schema.required) ? schema.required : []
    for (const key of required) if (value[key] === undefined || value[key] === null || value[key] === '') return `${path}.${key} 为必填项`
    for (const [key, childSchema] of Object.entries(schema.properties || {})) {
      if (value[key] === undefined) continue
      const error = validateSchema(value[key], childSchema, `${path}.${key}`)
      if (error) return error
    }
    return null
  }
  if (schema.type === 'array') {
    if (!Array.isArray(value)) return `${path} 必须是数组`
    if (schema.minItems != null && value.length < schema.minItems) return `${path} 数量不足`
    if (schema.maxItems != null && value.length > schema.maxItems) return `${path} 数量超限`
    if (schema.items) {
      for (let index = 0; index < value.length; index += 1) {
        const error = validateSchema(value[index], schema.items, `${path}[${index}]`)
        if (error) return error
      }
    }
    return null
  }
  if (schema.type === 'string') {
    if (typeof value !== 'string') return `${path} 必须是文本`
    if (schema.minLength != null && value.length < schema.minLength) return `${path} 长度不足`
    if (schema.maxLength != null && value.length > schema.maxLength) return `${path} 长度超限`
  }
  if (schema.type === 'number' || schema.type === 'integer') {
    if (!Number.isFinite(Number(value))) return `${path} 必须是数字`
    if (schema.minimum != null && Number(value) < schema.minimum) return `${path} 小于允许范围`
    if (schema.maximum != null && Number(value) > schema.maximum) return `${path} 超出允许范围`
  }
  if (schema.type === 'boolean' && typeof value !== 'boolean') return `${path} 必须是布尔值`
  if (schema.enum && !schema.enum.includes(value)) return `${path} 不是允许的选项`
  return null
}

function withTimeout(promise, timeoutMs) {
  const duration = Math.max(100, Math.min(30000, Number(timeoutMs) || 5000))
  return Promise.race([
    promise,
    new Promise((resolve, reject) => setTimeout(() => {
      const error = new Error('工具调用超时')
      error.code = 'TOOL_TIMEOUT'
      error.retryable = true
      reject(error)
    }, duration))
  ])
}

function permissionLevel(roles = []) {
  return (Array.isArray(roles) ? roles : []).reduce((max, role) => Math.max(max, PERMISSIONS[role] ?? 0), 0)
}

function createToolRegistry() {
  const tools = new Map()
  const resources = new Map()
  return {
    register(definition = {}) {
      if (!definition.name || typeof definition.handler !== 'function') throw new Error('invalid_tool_definition')
      tools.set(String(definition.name), { permission: 'public', version: '1.0.0', timeoutMs: 5000, idempotent: true, cacheTtlSeconds: 0, ...definition })
      return this
    },
    registerResource(definition = {}) {
      if (!definition.uri || typeof definition.reader !== 'function') throw new Error('invalid_resource_definition')
      resources.set(String(definition.uri), { permission: 'public', version: '1.0.0', timeoutMs: 5000, mimeType: 'application/json', ...definition })
      return this
    },
    describe() {
      return Array.from(tools.values()).map(({ handler, ...safe }) => safe)
    },
    async invoke(request = {}, context = {}) {
      const requestId = String(request.requestId || `request-${Date.now()}`)
      const tool = tools.get(String(request.tool || ''))
      if (!tool) return { ok: false, requestId, error: { code: 'TOOL_NOT_FOUND', message: '工具不存在' } }
      const required = PERMISSIONS[tool.permission] ?? PERMISSIONS.admin
      const actual = permissionLevel(context.roles)
      if (actual < required) return { ok: false, requestId, error: { code: 'PERMISSION_DENIED', message: '当前账号没有执行此操作的权限' } }
      try {
        const validationError = validateSchema(request.input || {}, tool.inputSchema)
        if (validationError) return { ok: false, requestId, error: { code: 'INVALID_ARGUMENTS', message: validationError, retryable: false } }
        const result = await withTimeout(Promise.resolve().then(() => tool.handler(request.input || {}, { ...context, requestId })), tool.timeoutMs)
        return { ok: true, requestId, result: result == null ? null : result }
      } catch (error) {
        return { ok: false, requestId, error: { code: error.code || 'TOOL_FAILED', message: error.message || String(error), retryable: error.retryable !== false } }
      }
    },
    async handle(request = {}, context = {}) {
      const startedAt = Date.now()
      const id = String(request.id || `request-${Date.now()}`)
      const traceId = String(context.traceId || request.context && request.context.traceId || `trace-${Date.now()}`)
      const meta = (extra = {}) => ({ traceId, durationMs: Date.now() - startedAt, ...extra })
      if (request.protocol !== 'jingyu-mcp/2.0') return { protocol: 'jingyu-mcp/2.0', id, ok: false, error: { code: 'PROTOCOL_UNSUPPORTED', message: '协议版本不受支持' }, meta: meta() }
      if (request.method === 'initialize') return { protocol: 'jingyu-mcp/2.0', id, ok: true, result: { protocolVersion: '2.0', capabilities: { tools: true, resources: true } }, meta: meta() }
      if (request.method === 'tools/list') return { protocol: 'jingyu-mcp/2.0', id, ok: true, result: { tools: this.describe() }, meta: meta() }
      if (request.method === 'resources/list') {
        const actual = permissionLevel(context.roles)
        const visible = Array.from(resources.values())
          .filter((resource) => actual >= (PERMISSIONS[resource.permission] ?? PERMISSIONS.admin))
          .map(({ reader, ...safe }) => safe)
        return { protocol: 'jingyu-mcp/2.0', id, ok: true, result: { resources: visible }, meta: meta() }
      }
      if (request.method === 'resources/read') {
        const uri = String(request.params && request.params.uri || '')
        const resource = resources.get(uri)
        if (!resource) return { protocol: 'jingyu-mcp/2.0', id, ok: false, error: { code: 'RESOURCE_NOT_FOUND', message: '资源不存在' }, meta: meta() }
        if (permissionLevel(context.roles) < (PERMISSIONS[resource.permission] ?? PERMISSIONS.admin)) return { protocol: 'jingyu-mcp/2.0', id, ok: false, error: { code: 'PERMISSION_DENIED', message: '当前账号没有读取此资源的权限' }, meta: meta({ resourceVersion: resource.version }) }
        try {
          const contents = await withTimeout(Promise.resolve().then(() => resource.reader({ ...context, uri })), resource.timeoutMs)
          return { protocol: 'jingyu-mcp/2.0', id, ok: true, result: { uri, mimeType: resource.mimeType, contents }, meta: meta({ resourceVersion: resource.version }) }
        } catch (error) {
          return { protocol: 'jingyu-mcp/2.0', id, ok: false, error: { code: error.code || 'RESOURCE_READ_FAILED', message: error.message || String(error), retryable: error.retryable !== false }, meta: meta({ resourceVersion: resource.version }) }
        }
      }
      if (request.method !== 'tools/call') return { protocol: 'jingyu-mcp/2.0', id, ok: false, error: { code: 'METHOD_NOT_FOUND', message: '方法不存在' }, meta: meta() }
      const name = String(request.params && request.params.name || '')
      const tool = tools.get(name)
      if (!tool) return { protocol: 'jingyu-mcp/2.0', id, ok: false, error: { code: 'TOOL_NOT_FOUND', message: '工具不存在' }, meta: meta() }
      const required = PERMISSIONS[tool.permission] ?? PERMISSIONS.admin
      const actual = permissionLevel(context.roles)
      if (actual < required) return { protocol: 'jingyu-mcp/2.0', id, ok: false, error: { code: 'PERMISSION_DENIED', message: '当前账号没有执行此操作的权限' }, meta: meta({ toolVersion: tool.version }) }
      const args = request.params && request.params.arguments || {}
      const validationError = validateSchema(args, tool.inputSchema)
      if (validationError) return { protocol: 'jingyu-mcp/2.0', id, ok: false, error: { code: 'INVALID_ARGUMENTS', message: validationError, retryable: false }, meta: meta({ toolVersion: tool.version }) }
      try {
        const result = await withTimeout(Promise.resolve().then(() => tool.handler(args, { ...context, requestId: id, traceId })), tool.timeoutMs)
        return { protocol: 'jingyu-mcp/2.0', id, ok: true, result: result == null ? null : result, meta: meta({ toolVersion: tool.version, cacheHit: false }) }
      } catch (error) {
        return { protocol: 'jingyu-mcp/2.0', id, ok: false, error: { code: error.code || 'TOOL_FAILED', message: error.message || String(error), retryable: error.retryable !== false }, meta: meta({ toolVersion: tool.version }) }
      }
    }
  }
}

module.exports = { PERMISSIONS, validateSchema, createToolRegistry }
