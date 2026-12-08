const { cloud: weChatCloud } = require('./finclip-platform')
function invokeTool(tool, input = {}, options = {}) {
  return new Promise((resolve, reject) => {
    if (!weChatCloud || typeof weChatCloud.callFunction !== 'function') {
      reject({ code: 'CLOUD_UNAVAILABLE', message: '当前网络不可用', retryable: true })
      return
    }
    const requestId = options.requestId || `tool-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
    const request = { protocol: 'jingyu-mcp/2.0', id: requestId, method: 'tools/call', params: { name: tool, arguments: input }, context: { traceId: options.traceId || requestId } }
    weChatCloud.callFunction({
      name: 'discover',
      data: { action: 'mcp', request },
      success(response) {
        const result = (response && response.result) || {}
        if (result.ok === false) {
          reject({ ...(result.error || {}), requestId: result.id || requestId, traceId: result.meta && result.meta.traceId })
          return
        }
        resolve(result.result == null ? result : result.result)
      },
      fail(error) {
        reject({ code: 'TOOL_NETWORK_FAILED', message: error.errMsg || String(error), retryable: true })
      }
    })
  })
}

function listMyBookings() {
  return invokeTool('booking.list', { limit: 50 })
}

function createBookingDraft(input) {
  return invokeTool('booking.create', input)
}

function removeMyBooking(bookingId) {
  return invokeTool('booking.remove', { bookingId })
}

module.exports = { invokeTool, createBookingDraft, listMyBookings, removeMyBooking }
