const { cloud: weChatCloud, isOperator } = require('./finclip-platform')
const authorized = new WeakSet()
const generations = new WeakMap()
const EXPERIENCE_MODE = true
const EXPERIENCE_SCOPE = 'experience-preview'
let managerScope = EXPERIENCE_MODE ? EXPERIENCE_SCOPE : ''
function probe() {
  return new Promise((resolve, reject) => {
    if (!weChatCloud || typeof weChatCloud.callFunction !== 'function') { managerScope = ''; reject(new Error('ADMIN_UNAVAILABLE')); return }
    let settled = false
    const timer = setTimeout(() => { if (!settled) { settled = true; managerScope = ''; reject(new Error('ADMIN_UNAVAILABLE')) } }, 8000)
    const finish = (error, result) => {
      if (settled) return
      settled = true; clearTimeout(timer)
      managerScope = !error && result.isAdmin === true ? String(result.userScopeId || '') : ''
      if (error) reject(new Error('ADMIN_UNAVAILABLE'))
      else if (result.isAdmin !== true || !managerScope) reject(new Error('ADMIN_REQUIRED'))
      else resolve({ scope: managerScope })
    }
    try {
      weChatCloud.callFunction({ name: 'discover', data: { action: 'adminProbe' },
        success: response => finish(null, response && response.result || {}), fail: error => finish(error) })
    } catch (error) { finish(error) }
  })
}
async function verify(page) {
  const generation = generations.get(page) || 0
  authorized.delete(page)
  try {
    const result = await probe()
    if (page.alive === false || (generations.get(page) || 0) !== generation) throw new Error('PAGE_CLOSED')
    authorized.add(page)
    return result
  } catch (error) { authorized.delete(page); throw error }
}
function allowed(page) { return authorized.has(page) }
function revoke(page) { authorized.delete(page); generations.set(page, (generations.get(page) || 0) + 1) }
function scope() { return managerScope }
async function navigate(url) {
  if (EXPERIENCE_MODE) {
    wx.navigateTo({ url })
    return true
  }
  try { await probe(); wx.navigateTo({ url }); return true }
  catch (error) { wx.showToast({ title: error.message === 'ADMIN_REQUIRED' ? '仅景区管理员可进入' : '暂时无法验证管理权限', icon: 'none' }); return false }
}
function protect(definition) {
  const result = { ...definition }, cleaning = new WeakSet(), initialShows = new WeakSet()
  const lifecycles = ['onLoad', 'onShow', 'onHide', 'onUnload']
  for (const [name, method] of Object.entries(definition)) {
    if (typeof method === 'function' && !lifecycles.includes(name)) result[name] = function (...args) {
      if (allowed(this) || cleaning.has(this)) return method.apply(this, args)
    }
  }
  const denied = (page, error) => {
    revoke(page)
    if (!page.alive || error.message === 'PAGE_CLOSED') return
    page.setData({ isAdmin: false, loading: false, error: error.message === 'ADMIN_REQUIRED' ? '仅景区管理员可进入' : '暂时无法验证管理权限' })
    wx.showToast({ title: page.data.error, icon: 'none' })
    if (typeof wx.switchTab === 'function') wx.switchTab({ url: '/pages/profile/index' })
  }
  result.onLoad = function (...args) {
    this.alive = true
    if (EXPERIENCE_MODE) {
      authorized.add(this)
      this.adminInitialization = definition.onLoad ? Promise.resolve(definition.onLoad.apply(this, args)) : Promise.resolve(true)
      return this.adminInitialization
    }
    initialShows.add(this)
    this.adminInitialization = verify(this).then(async () => {
      if (definition.onLoad) await definition.onLoad.apply(this, args)
      return true
    }).catch(error => { denied(this, error); return false })
    return this.adminInitialization
  }
  result.onShow = async function (...args) {
    if (EXPERIENCE_MODE) {
      if (this.alive && definition.onShow) return definition.onShow.apply(this, args)
      return
    }
    if (!(await this.adminInitialization) || !this.alive) return
    try {
      if (initialShows.has(this) && allowed(this)) initialShows.delete(this)
      else await verify(this)
      if (definition.onShow) return definition.onShow.apply(this, args)
    }
    catch (error) { denied(this, error) }
  }
  for (const name of ['onHide', 'onUnload']) result[name] = function (...args) {
    cleaning.add(this)
    try { if (definition[name]) return definition[name].apply(this, args) }
    finally {
      cleaning.delete(this)
      initialShows.delete(this)
      if (!EXPERIENCE_MODE || name === 'onUnload') revoke(this)
      if (name === 'onUnload') this.alive = false
    }
  }
  return result
}
module.exports = { EXPERIENCE_MODE, probe, verify, allowed, revoke, scope, navigate, protect }
