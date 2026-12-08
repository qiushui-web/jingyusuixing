const MESSAGES = {
  CLOUD_UNAVAILABLE: '网络暂时不可用，已保留本地内容。',
  TOOL_NETWORK_FAILED: '服务暂时没有响应，请稍后重试。',
  PERMISSION_DENIED: '当前账号没有执行此操作的权限。',
  BOOKING_NOT_FOUND: '这条服务意向已经不存在。',
  KNOWLEDGE_TIMEOUT: '知识资料暂时没有响应，先为你提供景区基础信息。'
}

function userErrorMessage(error, fallback = '服务暂时不可用，请稍后重试。') {
  const value = error || {}
  const raw = String(typeof value === 'string' ? value : value.userMessage || value.message || value.errMsg || value.code || value.error || '')
  if (/admin_required|ADMIN_REQUIRED|permission|forbidden|unauthorized/i.test(raw)) return '当前账号没有执行此操作的权限。'
  if (/timeout|timed out|ETIMEDOUT|超时/i.test(raw)) return '服务响应超时，请稍后重试。'
  if (/network|request:fail|网络/i.test(raw)) return '网络连接不稳定，请检查网络后重试。'
  if (/[\u4e00-\u9fff]/.test(raw) && !/cloud\.|errCode|errMsg|stack|\/var\/|node_modules|https?:\/\/|[A-Za-z]:[\\/]|[A-Z][A-Z_]{3,}/.test(raw)) return raw.slice(0, 180)
  return fallback
}

function normalizeError(error, fallbackCode = 'UNKNOWN_ERROR') {
  const value = error || {}
  const code = String(value.code || value.error || fallbackCode)
  return {
    code,
    message: String(value.message || MESSAGES[code] || '服务暂时不可用，请稍后重试。'),
    userMessage: MESSAGES[code] || userErrorMessage(value),
    retryable: value.retryable !== false,
    traceId: String(value.traceId || '')
  }
}

module.exports = { MESSAGES, normalizeError, userErrorMessage }
