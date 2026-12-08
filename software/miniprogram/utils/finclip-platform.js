const { localServiceOrigin, nativeMap: configuredNativeMap } = require('./finclip-config')
const sessionKey = 'jingyu-finclip-local-session'
let pendingSession
let adminToken = ''

function request(path, data, headers = {}, timeout = 18000) {
  return new Promise((resolve, reject) => {
    if (typeof wx.request !== 'function') return reject({ errMsg: 'LOCAL_SERVICE_UNAVAILABLE' })
    wx.request({
      url: localServiceOrigin + path,
      method: 'POST',
      data,
      timeout,
      header: { 'content-type': 'application/json', ...headers },
      success(response) {
        if (response.statusCode !== 200) {
          reject({ statusCode: response.statusCode, errMsg: response.data?.error || 'LOCAL_SERVICE_UNAVAILABLE' })
          return
        }
        resolve(response.data)
      },
      fail: reject
    })
  })
}

function session() {
  const previous = wx.getStorageSync(sessionKey)
  if (previous) return Promise.resolve(previous)
  if (!pendingSession) {
    pendingSession = request('/session', {}, {}, 2500).then(({ session: created }) => {
      if (!created) throw new Error('SESSION_UNAVAILABLE')
      wx.setStorageSync(sessionKey, created)
      return created
    }).finally(() => { pendingSession = null })
  }
  return pendingSession
}

async function authenticated(path, data, token = adminToken, retry = true, timeout) {
  const visitorSession = await session()
  const headers = { 'x-jingyu-session': visitorSession }
  if (token) headers['x-jingyu-admin'] = token
  try {
    return await request(path, data, headers, timeout)
  } catch (error) {
    if (error.statusCode !== 401 || !retry) throw error
    if (wx.getStorageSync(sessionKey) === visitorSession) wx.removeStorageSync(sessionKey)
    return authenticated(path, data, token, false, timeout)
  }
}

function complete(operation, options) {
  const { success, fail, complete: done } = options
  if (!success && !fail && !done) return operation
  operation.then((result) => {
    if (success) success(result)
    if (done) done(result)
  }, (error) => {
    if (fail) fail(error)
    if (done) done(error)
  })
}

const cloud = localServiceOrigin ? {
  callFunction(options) {
    const timeout = options.name === 'proxy' && options.data?.action === 'asr' ? 32000 : undefined
    const result = authenticated('/functions/' + options.name, options.data || {}, adminToken, true, timeout).then(data => ({ result: data }))
    return complete(result, options)
  },
  uploadFile(options) {
    const result = new Promise((resolve, reject) => wx.getFileSystemManager().readFile({
      filePath: options.filePath, encoding: 'base64', success: resolve, fail: reject
    })).then(({ data }) => authenticated('/files/upload', { base64: data }))
    return complete(result, options)
  },
  downloadFile(options) {
    const result = authenticated('/files/download', { fileID: options.fileID }).then(({ base64 }) => {
      const tempFilePath = wx.env.USER_DATA_PATH + '/jingyu-' + Date.now() + '-' + Math.random().toString(36).slice(2)
      return new Promise((resolve, reject) => wx.getFileSystemManager().writeFile({
        filePath: tempFilePath, data: base64, encoding: 'base64', success: () => resolve({ tempFilePath }), fail: reject
      }))
    })
    return complete(result, options)
  }
} : null

async function authenticateOperator(token) {
  const value = String(token || '').trim()
  if (!cloud || !value) throw new Error('ADMIN_REQUIRED')
  await authenticated('/admin/session', {}, value)
  adminToken = value
}

function leaveOperator() { adminToken = '' }
function isOperator() { return Boolean(adminToken) }

function createAudioContext() {
  if (typeof wx.createInnerAudioContext !== 'function') return null
  try {
    const audio = wx.createInnerAudioContext()
    const coreMethods = ['play', 'stop', 'destroy']
    if (!audio || !coreMethods.every((method) => typeof audio[method] === 'function')) return null
    const optionalEvents = ['onPlay', 'onEnded', 'onStop', 'onError', 'onCanplay', 'offCanplay']
    optionalEvents.forEach((method) => {
      if (typeof audio[method] !== 'function') audio[method] = () => {}
    })
    return audio
  } catch (_) {
    return null
  }
}

function isStudioPreview() {
  try {
    const info = typeof wx.getSystemInfoSync === 'function' ? wx.getSystemInfoSync() : {}
    return String(info.platform || '').toLowerCase() === 'devtools'
  } catch (_) {
    return false
  }
}

function supportsNativeMap() {
  return configuredNativeMap && !isStudioPreview()
}

module.exports = { cloud, createAudioContext, authenticateOperator, leaveOperator, isOperator, isStudioPreview, supportsNativeMap }
