const { cloud: weChatCloud } = require('./finclip-platform')
function dashboardError(error, stage) {
  const detail = [error && error.errMsg, error && error.message].join(' ')
  const code = String(error && (error.errCode || error.code || error.error) || (detail.match(/-\d{6}\b/) || [])[0] || '')
  const diagnostic = `${code} ${detail}`
  let reason = stage === 'result' ? 'query_failed' : 'call_failed'
  let message = stage === 'result'
    ? '云函数已响应，但运营统计查询失败，请稍后重试。'
    : '运营服务暂时无法连接，请稍后重试。'

  if (/Cannot find module|FUNCTION_EXECUTION_ERROR|-504002/i.test(diagnostic)) {
    reason = 'function_execution_failed'
  } else if (/FUNCTION_NOT_FOUND|function[^\n]*not (found|exist)/i.test(diagnostic)) {
    reason = 'function_missing'
    message = '当前云环境找不到运营云函数，请联系管理员。'
  } else if (/permission|forbidden|unauthorized|admin_required/i.test(diagnostic)) {
    reason = 'permission_denied'
    message = '当前无法读取运营统计，请联系管理员检查访问权限。'
  } else if (/timeout|timed out|超时/i.test(diagnostic)) {
    reason = 'timeout'
    message = '运营统计响应超时，请稍后重试。'
  } else if (/env[^\n]*(not found|invalid|not exist)|INVALID_ENV/i.test(diagnostic)) {
    reason = 'environment_unavailable'
    message = '当前云环境不可用，请联系管理员检查环境配置。'
  }

  console.warn('[运营统计] discover.adminDashboard', {
    stage,
    reason,
    code: /^-?\d{1,10}$|^[a-z_]{1,60}$/i.test(code) ? code : '',
    detail: diagnostic.replace(/(?:[A-Z]:\\|\/var\/)[^\s]*/g, '[path]').slice(0, 180)
  })
  return new Error(message)
}

async function loadOperationsDashboard(periodDays) {
  let response
  try {
    response = await new Promise((resolve, reject) => weChatCloud.callFunction({
      name: 'discover',
      data: { action: 'adminDashboard', periodDays },
      config: { timeout: 20000 },
      success: resolve,
      fail: reject
    }))
  } catch (error) {
    throw dashboardError(error, 'call')
  }
  const result = response && response.result
  if (!result || typeof result !== 'object' || Array.isArray(result) || result.error || result.success === false) {
    throw dashboardError(result, 'result')
  }
  return result
}

module.exports = { loadOperationsDashboard }
