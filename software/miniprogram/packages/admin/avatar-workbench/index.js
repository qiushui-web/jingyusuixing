const profiles = require('../../../utils/avatar-profile')
const images = require('../../../utils/avatar-image')
const { builtinRobotPoses } = require('../../../utils/robot-assets')
const { createPlayer } = require('../../../utils/avatar-player')
const { synthesizeSpeech, config } = require('../../../utils/assistant-client')
const store = require('../../../utils/runtime-store')
const { writeAudioFile, removeAudioFile, downloadAudioSource } = require('../../../utils/audio')
const digitalHuman = require('../../../utils/digital-human-runtime')
const globalVoice = require('../../../utils/global-voice')
const adminAccess = require('../../../utils/admin-access')

const labels = { idle: '等待播放', preparing: '准备本段语音', playing: '正在播放', paused: '已暂停', interrupted: '已打断，可从本段继续', completed: '讲解结束', error: '语音暂不可用，文字仍可阅读' }
function bounded(task, message) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(message)), 10000)
    Promise.resolve().then(task).then(value => { clearTimeout(timer); resolve(value) }, error => { clearTimeout(timer); reject(error) })
  })
}
function canvasImage(canvas, source) {
  return bounded(() => new Promise((resolve, reject) => {
    const image = canvas.createImage()
    image.onload = () => resolve(image)
    image.onerror = () => reject(new Error('图片解码失败，请重新选择图片'))
    image.src = /^(?:[a-z]+:|\/)/i.test(source) ? source : '/' + source
  }), '图片解码超时，请重试')
}
function voiceFailureMessage(error) {
  const value = String(error || '')
  if (/AggregateError|ECONN|ENET|EHOST|EAI_|network|connection|403|tts_all_providers_failed/i.test(value)) return '免费语音连接失败，请重试；若持续失败，可稍后再试，讲稿仍会保留。'
  if (/TIMEOUT|timed out/i.test(value)) return '语音生成或播放超时，请重试。'
  if (/AUDIO_UNAVAILABLE/i.test(value)) return '音频未能播放，请检查手机媒体音量和蓝牙输出，再重试。'
  return '本次语音未能完成，请重试；文字和已保存配置仍会保留。'
}
const call = (method, options = {}, page) => new Promise((resolve, reject) => wx[method]({ ...options, success: resolve, fail: reject }, page))
function saveFile(tempFilePath) {
  return new Promise((resolve, reject) => wx.getFileSystemManager().saveFile({ tempFilePath, success: result => resolve(result.savedFilePath), fail: reject }))
}
function readable(path) { return call('getImageInfo', { src: path }).then(info => { if (!info.width || !info.height) throw new Error('MISSING_IMAGE') }) }

Page({
  data: { accessState: 'checking', isAdmin: false, accessText: '正在验证管理员身份…', tab: 'appearance', busy: false, error: '', dirty: false, revision: 0, activeName: '小景·灵山', showAdvanced: false, showVoiceDetails: false,
    tabs: [{ id: 'appearance', name: '形象' }, { id: 'voice', name: '声音' }, { id: 'preview', name: '效果预览' }, { id: 'versions', name: '历史配置' }],
    draft: {}, history: [], voiceLabels: ['自然女声', '轻柔女声', '沉稳男声', '叙事男声', '清亮女声', '陕西口音', '东北口音', '四川风格'], voiceIndex: 0,
    backgroundOptions: [{ id: 'brand', name: '景区蓝' }, { id: 'light', name: '浅色' }, { id: 'dark', name: '深色' }],
    removeBackground: false, tolerance: 24, prepared: false, previewImage: '', previewStyle: '', backgroundColor: '#e8f4fc',
    playback: { status: 'idle', index: 0, total: 0, text: '' }, playbackLabel: labels.idle, voiceError: '', globallyMuted: false, capability: '内置姿态', imageInfo: '',
    designDescription: '正面或轻微侧面，温和自然的景区导游，闭口微笑，双手自然，保留完整头顶与双手，清晰轮廓，纯色背景，不绘制文字。' },
  onLoad() {
    this.alive = true
    this.unregisterVoice = globalVoice.registerController('avatar-workbench', () => this.stopPreview())
    this.unregisterStopper = globalVoice.registerStopper(() => this.stopPreview())
    this.unsubscribeGlobalVoice = globalVoice.subscribe(muted => { if (this.alive) this.setData({ globallyMuted: muted }) })
    return this.checkAccess()
  },
  onShow() { if (!this.accessCheck) return this.checkAccess() },
  onHide() { this.stopPreview(); adminAccess.revoke(this) },
  onUnload() {
    this.alive = false
    adminAccess.revoke(this)
    if (this.player) this.player.destroy()
    if (this.unregisterVoice) this.unregisterVoice()
    if (this.unregisterStopper) this.unregisterStopper()
    if (this.unsubscribeGlobalVoice) this.unsubscribeGlobalVoice()
    globalVoice.release('avatar-workbench')
  },
  checkAccess() {
    if (this.accessCheck) return this.accessCheck
    this.setData({ isAdmin: false, accessState: 'checking', accessText: adminAccess.EXPERIENCE_MODE ? '正在打开体验版工作台…' : '正在验证景区管理权限…' })
    this.accessCheck = adminAccess.verify(this).then(() => {
      this.setData({ isAdmin: true, accessState: 'allowed', accessText: adminAccess.EXPERIENCE_MODE ? '体验版本机预览' : '' })
      this.loadWorkspace()
      return true
    }).catch(error => { this.denyAccess(error); return false }).finally(() => { this.accessCheck = null })
    return this.accessCheck
  },
  denyAccess(error) {
    if (!this.alive) return
    adminAccess.revoke(this); this.stopPreview()
    this.setData({ isAdmin: false, accessState: error.message === 'ADMIN_REQUIRED' ? 'denied' : 'unavailable',
      accessText: error.message === 'ADMIN_REQUIRED' ? '仅景区管理员可配置数字人形象，游客无法进入。' : '暂时无法验证管理权限，请检查网络后重试。',
      draft: {}, history: [], previewImage: '' })
  },
  retryAccess() { return this.checkAccess() },
  goProfile() { wx.switchTab({ url: '/pages/profile/index' }) },
  loadWorkspace() {
    if (!adminAccess.allowed(this)) return
    const current = profiles.read()
    const draft = current.draft || profiles.getActive()
    this.setData({ revision: current.revision, activeName: profiles.getActive().name, draft,
      history: current.history.map(item => ({ ...item, dateLabel: new Date(item.savedAt).toLocaleString() })),
      voiceIndex: Math.max(0, profiles.VOICES.indexOf(draft.voice)), dirty: false,
      prepared: draft.kind === 'image' && draft.imagePath !== draft.originalPath, error: '' })
    this.updatePreview()
  },
  async runTask(action) {
    if (this.data.busy || !adminAccess.allowed(this)) return
    this.setData({ busy: true, error: '' })
    try { await adminAccess.verify(this); await action() } catch (error) {
      if (!this.alive) return
      if (/ADMIN_/.test(error.message || '')) { this.denyAccess(error); return }
      const message = String(error.errMsg || error.message || error)
      const messages = { VERSION_CONFLICT: '配置已在其他页面更新，请先重新加载再核对。',
        UNSUPPORTED_IMAGE: '请选择 PNG 或 JPEG 图片。', IMAGE_TOO_LARGE: '图片过大，请选择 10MB 以内、边长不超过 4096 的图片。',
        EMPTY_SUBJECT: '没有识别到人物主体，请更换图片或关闭背景去除。', INVALID_SCRIPT_LENGTH: '请填写 1 至 5000 字的讲解内容。',
        SCRIPT_TOO_LONG: '讲解内容过长，请缩短到 5000 字以内。', NO_AUDIO: '暂未获取到可播放音频，请稍后重试。',
        VERSION_NOT_FOUND: '该历史版本已不存在，请重新加载。' }
      if (!/cancel/i.test(message)) this.setData({ error: messages[message] || require('../../../utils/error-policy').userErrorMessage(error, '操作未完成，请检查图片、存储空间或网络后重试。当前应用版本未被替换。') })
    } finally { if (this.alive) this.setData({ busy: false }) }
  },
  switchTab(event) { this.setData({ tab: event.currentTarget.dataset.tab }) },
  toggleAdvanced() { this.setData({ showAdvanced: !this.data.showAdvanced }) },
  toggleVoiceDetails() { this.setData({ showVoiceDetails: !this.data.showVoiceDetails }) },
  updatePreview() {
    const draft = this.data.draft
    const custom = draft.kind === 'image'
    this.setData({ previewImage: custom ? (this.data.prepared ? draft.imagePath : draft.originalPath || draft.imagePath) : builtinRobotPoses.welcome,
      previewStyle: custom && !this.data.prepared ? `transform:translate(${draft.offsetX * 100}%,${draft.offsetY * 100}%) rotate(${draft.rotation}deg) scale(${draft.mirror ? -draft.scale : draft.scale},${draft.scale});` : '',
      backgroundColor: profiles.BACKGROUNDS[draft.background], capability: custom ? '自定义图片' : '内置小景' })
    this.syncUnloadGuard()
  },
  syncUnloadGuard() {
    if (this.data.dirty && wx.enableAlertBeforeUnload) wx.enableAlertBeforeUnload({ message: '形象修改尚未保存，请先保存草稿或应用。' })
    else if (wx.disableAlertBeforeUnload) wx.disableAlertBeforeUnload()
  },
  edit(patch, imageChanged = false) {
    if (this.data.busy || !adminAccess.allowed(this)) return
    this.stopPreview()
    this.setData({ draft: { ...this.data.draft, ...patch }, dirty: true, ...(imageChanged ? { prepared: false } : {}) })
    this.updatePreview()
  },
  changeName(event) { this.edit({ name: event.detail.value }) },
  changeScript(event) { this.edit({ script: event.detail.value }) },
  changeDesign(event) { if (adminAccess.allowed(this)) this.setData({ designDescription: event.detail.value }) },
  chooseTemplate() { this.edit({ kind: 'builtin', imagePath: '', originalPath: '', scale: 1, offsetX: 0, offsetY: 0, rotation: 0, mirror: false }) },
  chooseBackground(event) { this.edit({ background: event.currentTarget.dataset.id }) },
  changeTransform(event) {
    const key = event.currentTarget.dataset.key
    if (!['scale', 'offsetX', 'offsetY', 'rotation'].includes(key)) return
    this.edit({ [key]: Number(event.detail.value) / (key === 'rotation' ? 1 : 100) }, true)
  },
  toggleMirror(event) { this.edit({ mirror: !!event.detail.value }, true) },
  toggleMotion(event) { this.edit({ motionEnabled: !!event.detail.value }) },
  toggleInterrupt(event) { this.edit({ allowInterrupt: !!event.detail.value }) },
  changeVoice(event) { const index = Number(event.detail.value); this.edit({ voice: profiles.VOICES[index] }); this.setData({ voiceIndex: index }) },
  changeSpeed(event) { this.edit({ speed: Number(event.detail.value) / 10 }) },
  selectMode(event) { this.edit({ mode: event.currentTarget.dataset.mode }) },
  toggleCutout(event) { if (this.data.busy || !adminAccess.allowed(this)) return; this.setData({ removeBackground: !!event.detail.value, prepared: false, dirty: true }); this.updatePreview() },
  changeTolerance(event) { if (this.data.busy || !adminAccess.allowed(this)) return; this.setData({ tolerance: Number(event.detail.value), prepared: false, dirty: true }); this.updatePreview() },
  resetFraming() { this.edit({ scale: 1, offsetX: 0, offsetY: 0, rotation: 0, mirror: false }, true) },
  importImage() {
    return this.runTask(async () => {
      const chosen = await call('chooseMedia', { count: 1, mediaType: ['image'], sourceType: ['album'] })
      const file = chosen.tempFiles[0]
      const info = await call('getImageInfo', { src: file.tempFilePath })
      images.validateImage(info, file.size)
      const saved = await saveFile(info.path || file.tempFilePath)
      if (!this.alive) return
      this.stopPreview()
      this.setData({ draft: { ...this.data.draft, kind: 'image', originalPath: saved, imagePath: saved, scale: 1, offsetX: 0, offsetY: 0, rotation: 0, mirror: false },
        prepared: false, dirty: true, removeBackground: false, imageInfo: `${info.width} × ${info.height} · 原图已保留` })
      this.updatePreview()
    })
  },
  async renderImage() {
    if (!adminAccess.allowed(this)) throw new Error('ADMIN_REQUIRED')
    if (this.data.draft.kind !== 'image' || this.data.prepared) return
    const draft = this.data.draft
    const info = await call('getImageInfo', { src: draft.originalPath || draft.imagePath })
    const size = 768, ratio = Math.min(size / info.width, size / info.height)
    const width = info.width * ratio, height = info.height * ratio, x = (size - width) / 2, y = (size - height) / 2
    const canvas = await bounded(() => new Promise((resolve, reject) => {
      wx.createSelectorQuery().in(this).select('#avatarCanvas').fields({ node: true, size: true }).exec(result => {
        if (!result[0] || !result[0].node) { reject(new Error('画布尚未就绪，请重试')); return }
        resolve(result[0].node)
      })
    }), '画布初始化超时，请重试')
    canvas.width = size; canvas.height = size
    const context = canvas.getContext('2d')
    const originalImage = await canvasImage(canvas, info.path)
    context.clearRect(0, 0, size, size)
    context.drawImage(originalImage, x, y, width, height)
    const pixel = context.getImageData(0, 0, size, size)
    if (this.data.removeBackground) {
      const at = (Math.min(767, Math.ceil(y) + 1) * size + Math.min(767, Math.ceil(x) + 1)) * 4
      pixel.data.set(images.removeEdgeBackground(pixel.data, size, size, this.data.tolerance, Array.from(pixel.data.slice(at, at + 3))))
      context.putImageData(pixel, 0, 0)
    }
    const bounds = images.subjectBounds(pixel.data, size, size)
    const exportImage = () => bounded(() => call('canvasToTempFilePath', { canvas, width: size, height: size, destWidth: size, destHeight: size, fileType: 'png' }, this), '图片导出超时，请重试')
    const base = await exportImage()
    const baseImage = await canvasImage(canvas, base.tempFilePath)
    const scale = Math.min(size * 0.9 / bounds.width, size * 0.9 / bounds.height) * draft.scale
    const cropWidth = bounds.width * scale, cropHeight = bounds.height * scale
    context.clearRect(0, 0, size, size)
    context.save(); context.translate(size / 2 + draft.offsetX * size, size / 2 + draft.offsetY * size)
    context.rotate(draft.rotation * Math.PI / 180); context.scale(draft.mirror ? -1 : 1, 1)
    context.drawImage(baseImage, bounds.x, bounds.y, bounds.width, bounds.height, -cropWidth / 2, -cropHeight / 2, cropWidth, cropHeight)
    context.restore()
    const output = await exportImage()
    const path = await saveFile(output.tempFilePath)
    if (!this.alive) throw new Error('PAGE_CLOSED')
    this.setData({ draft: { ...draft, imagePath: path }, prepared: true, dirty: true, imageInfo: '768 × 768 PNG · 派生图已保存，原图保留' })
    this.updatePreview()
  },
  prepareImage() { return this.runTask(() => this.renderImage()) },
  saveDraft() { return this.runTask(async () => {
    await this.renderImage()
    const workspace = profiles.saveDraft(this.data.draft, this.data.revision)
    this.setData({ revision: workspace.revision, dirty: false })
    this.syncUnloadGuard()
    wx.showToast({ title: '草稿已保存', icon: 'success' })
  }) },
  applyProfile() { return this.runTask(async () => {
    this.stopPreview()
    await this.renderImage()
    await profiles.apply(this.data.draft, this.data.revision, readable)
    digitalHuman.refreshSettings()
    this.loadWorkspace()
    wx.showToast({ title: '已应用到本机', icon: 'success' })
  }) },
  rollback(event) { return this.runTask(async () => {
    this.stopPreview()
    await profiles.rollback(event.currentTarget.dataset.id, this.data.revision, readable)
    digitalHuman.refreshSettings(); this.loadWorkspace()
    wx.showToast({ title: '已恢复本机版本', icon: 'success' })
  }) },
  reloadWorkspace() {
    if (this.data.busy) return
    wx.showModal({ title: '重新加载配置', content: '将放弃本页尚未保存的修改，已保存的草稿和应用版本保留。', success: result => { if (result.confirm) { this.stopPreview(); this.loadWorkspace() } } })
  },
  previewError() { this.setData({ previewImage: builtinRobotPoses.welcome, error: '图片无法读取，预览已回退为内置小景；请重新导入后再应用。' }) },
  copyDesign() { if (adminAccess.allowed(this)) wx.setClipboardData({ data: this.data.designDescription }) },
  createVoicePlayer() {
    if (this.player) return this.player
    this.player = createPlayer({ createAudio: () => wx.createInnerAudioContext(),
      prepare: async text => {
        const settings = store.getState().assistantSettings || {}
        const result = await synthesizeSpeech({
          text,
          voice: this.data.draft.voice || settings.ttsVoice || config.ttsVoice,
          speed: this.data.draft.speed,
          provider: settings.ttsProvider || config.ttsProvider,
          strictProvider: false
        })
        if (result.audioBase64) return { path: await writeAudioFile(result.audioBase64, result.ext, 'avatar-preview-'), owned: true }
        return { path: await downloadAudioSource(result.audioUrl || result.fileID, result.fileID), owned: false }
      },
      cleanup: result => { if (result && result.owned) removeAudioFile(result.path) },
      onState: playback => {
        if (this.alive) this.setData({ playback, playbackLabel: labels[playback.status],
          ...(playback.status === 'error' ? { voiceError: voiceFailureMessage(playback.error) } : playback.status === 'preparing' ? { voiceError: '' } : {}) })
        if (['idle', 'completed', 'error', 'interrupted'].includes(playback.status) && digitalHuman.getState().source === 'avatar-workbench') {
          digitalHuman.setStatus('idle', { source: 'avatar-workbench' })
        }
        if (globalVoice.isOwner('avatar-workbench')) {
          digitalHuman.setStatus(playback.status === 'playing' ? 'speaking' : playback.status === 'preparing' ? 'thinking' : 'idle', { source: 'avatar-workbench' })
          if (['idle', 'completed', 'error', 'interrupted'].includes(playback.status)) globalVoice.release('avatar-workbench')
        }
      }
    })
    return this.player
  },
  async playPreview() {
    if (this.data.busy || !adminAccess.allowed(this)) return
    try { await adminAccess.verify(this) } catch (error) { this.denyAccess(error); return }
    if (globalVoice.isMuted()) { this.setData({ voiceError: '当前全局语音已关闭，请点击“开启语音并试听”。' }); return }
    if (!globalVoice.claim('avatar-workbench', globalVoice.PRIORITIES.VOICE_PREVIEW)) { this.setData({ voiceError: '语音正被占用或被系统中断，请结束其他播放或通话后重试。' }); return }
    try { await this.createVoicePlayer().start(this.data.draft.script, { allowInterrupt: this.data.draft.allowInterrupt }) }
    catch (error) { this.setData({ error: '请输入1至5000字的试听或讲解内容。' }); globalVoice.release('avatar-workbench') }
  },
  enableVoicePreview() {
    if (!adminAccess.allowed(this) || this.data.busy) return
    globalVoice.setMuted(false)
    return this.playPreview()
  },
  pausePreview() { if (this.player) this.player.pause() },
  resumePreview() {
    if (!adminAccess.allowed(this) || !this.player || !['paused', 'interrupted', 'error'].includes(this.player.state().status)) return
    if (globalVoice.claim('avatar-workbench', globalVoice.PRIORITIES.VOICE_PREVIEW)) this.player.resume()
  },
  interruptPreview() { if (this.player && !this.player.interrupt()) wx.showToast({ title: '当前未允许打断，可直接停止', icon: 'none' }) },
  stopPreview() { if (this.player) this.player.stop(); globalVoice.release('avatar-workbench') },
  openRealtime() {
    const navigate = () => { this.stopPreview(); wx.switchTab({ url: '/pages/ai-assistant/index' }) }
    if (this.data.dirty) wx.showModal({ title: '尚有未保存修改', content: '实际问答使用已应用的形象。离开会放弃当前未保存的修改，是否继续？', success: result => { if (result.confirm) navigate() } })
    else navigate()
  }
})
