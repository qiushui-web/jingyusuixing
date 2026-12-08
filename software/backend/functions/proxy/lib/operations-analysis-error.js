function classifyOperationsAnalysisError(error) {
  const code = String(error && error.code || '').toUpperCase()
  const statusCode = Number(error && error.statusCode) || 0
  const message = String(error && error.message || '').toLowerCase()

  if (code === 'MODEL_RATE_LIMITED' || statusCode === 402 || /quota|insufficient.*(balance|credit)|(balance|credit).*insufficient|余额|额度|billing/.test(message)) {
    return { error: 'model_rate_limited', message: '分析服务当前繁忙或可用额度不足，请稍后重试。' }
  }
  if (code === 'MODEL_TIMEOUT' || /timeout|timed out/.test(message)) {
    return { error: 'model_timeout', message: '分析服务响应超时，请稍后重新生成。' }
  }
  if (code === 'MODEL_NOT_CONFIGURED') {
    return { error: 'model_not_configured', message: '分析服务暂未完成配置，请联系管理员。' }
  }
  if (statusCode === 401 || statusCode === 403 || /401|403|invalid.*(key|token)|unauthorized|forbidden/.test(`${code} ${message}`)) {
    return { error: 'model_auth_failed', message: '分析服务配置异常，请联系管理员检查服务配置。' }
  }
  if (code === 'MODEL_REQUEST_REJECTED') {
    return { error: 'model_request_rejected', message: '分析服务暂时无法处理这次请求，请稍后重试。' }
  }
  if (code === 'MODEL_UPSTREAM_FAILED' || error && error.retryable) {
    return { error: 'model_unavailable', message: '分析服务暂时不可用，请稍后重试。' }
  }
  if (error && error.message === 'operations_analysis_invalid_response') {
    return { error: 'analysis_invalid_response', message: '分析结果格式异常，请重新生成。' }
  }
  return { error: 'analysis_failed', message: '暂时无法生成分析，请稍后重试。' }
}

module.exports = { classifyOperationsAnalysisError }
