const store = require('../../../utils/runtime-store')
const { stopSceneVoice } = require('../../../utils/scene-voice')
const digitalHuman = require('../../../utils/digital-human-runtime')
const globalVoice = require('../../../utils/global-voice')
const { robotPoses } = require('../../../utils/robot-assets')
const adminAccess = require('../../../utils/admin-access')
Page({
  data: { globallyMuted: false, isAdmin: false, homeWelcomeEnabled: true, chatAutoSpeak: true, guideAutoBroadcast: true, sceneVoiceEnabled: true, voiceAutoSwitch: false, ttsVoice: 'standard-female', ttsSpeed: 1, speedLabel: '正常', digitalHumanSkin: 'lingshan', lipSyncEnabled: true, motionEnabled: true, previewPose: 'welcome', previewTitle: '欢迎', previewImage: robotPoses.welcome, voiceOptions: [{ id: 'standard-female', label: '筱筱' }, { id: 'warm-guide', label: '轻柔女声' }, { id: 'steady-male', label: '沉稳男声' }, { id: 'story-male', label: '叙事男声' }, { id: 'clear-female', label: '清亮女声' }, { id: 'shaanxi-female', label: '陕西口音' }, { id: 'northeast-female', label: '东北口音' }, { id: 'sichuan-style', label: '四川风格' }], voiceIndex: 0, previewOptions: [{ id: 'welcome', label: '欢迎', pose: 'welcome' }, { id: 'listening', label: '聆听', pose: 'listen' }, { id: 'thinking', label: '思考', pose: 'think' }, { id: 'speaking', label: '讲解', pose: 'talk' }, { id: 'guide', label: '带路', pose: 'guide' }, { id: 'success', label: '完成', pose: 'heart' }] },
  onShow() { this.setData({ voiceOptions: this.data.voiceOptions.map(item => item.id === 'standard-female' ? { ...item, label: '筱筱' } : item) }); this.syncSettings(); this.checkAdminAccess() },
  checkAdminAccess() {
    this.setData({ isAdmin: false })
    return adminAccess.probe().then(() => this.setData({ isAdmin: true })).catch(() => this.setData({ isAdmin: false }))
  },
  onUnload() { if (this.previewTimer) clearTimeout(this.previewTimer); this.previewTimer = null; digitalHuman.setStatus('idle', { source: 'settings-preview' }) },
  syncSettings() { const settings = store.getState().assistantSettings || {}; const speed = settings.ttsSpeed || 1; const pose = this.data.previewOptions.find(item => item.id === this.data.previewPose); const voiceIndex = Math.max(0, this.data.voiceOptions.findIndex(item => item.id === (settings.ttsVoice || 'standard-female'))); this.setData({ ...settings, voiceIndex, previewImage: robotPoses[pose ? pose.pose : 'welcome'], globallyMuted: !!settings.globalMuted, ttsSpeed: speed, speedLabel: speed < 0.9 ? '较慢' : (speed > 1.1 ? '较快' : '正常') }) },
  saveSettings(next) { const state = store.getState(); state.assistantSettings = { ...(state.assistantSettings || {}), ...next }; store.saveState(state); digitalHuman.refreshSettings(); this.syncSettings() },
  toggleGlobalVoice(event) { const enabled = !!event.detail.value; globalVoice.setMuted(!enabled); digitalHuman.refreshSettings(); this.syncSettings() },
  toggleSetting(event) { const key = event.currentTarget.dataset.key; const enabled = !!event.detail.value; this.saveSettings({ [key]: enabled }) },
  selectVoice(event) { this.saveSettings({ ttsVoice: event.currentTarget.dataset.voice, voiceOptionId: event.currentTarget.dataset.voice, voiceAutoSwitch: false }) },
  changeVoice(event) { const option = this.data.voiceOptions[Number(event.detail.value)]; if (option) this.saveSettings({ ttsVoice: option.id, voiceOptionId: option.id, voiceAutoSwitch: false }) },
  changeSpeed(event) { this.saveSettings({ ttsSpeed: Number(event.detail.value) / 10 }) },
  toggleDigitalHumanSetting(event) { this.saveSettings({ [event.currentTarget.dataset.key]: !!event.detail.value }) },
  previewPose(event) { const option = this.data.previewOptions.find((item) => item.id === event.currentTarget.dataset.pose); if (!option) return; this.setData({ previewPose: option.id, previewTitle: option.label, previewImage: robotPoses[option.pose] }); digitalHuman.setStatus(option.id === 'speaking' ? 'speaking' : option.id, { source: 'settings-preview' }); if (this.previewTimer) clearTimeout(this.previewTimer); this.previewTimer = setTimeout(() => digitalHuman.setStatus('idle', { source: 'settings-preview' }), 1800) },
  openServiceCheck() { wx.navigateTo({ url: '/packages/admin/service-check/index' }) },
  openAvatarWorkbench() { return adminAccess.navigate('/packages/admin/avatar-workbench/index') },
  openAdminDashboard() { wx.navigateTo({ url: '/packages/admin/admin-dashboard/index' }) },
  openKnowledgeDocuments() { wx.navigateTo({ url: '/packages/admin/knowledge-documents/index' }) },
  openPoiManager() { wx.navigateTo({ url: '/packages/admin/poi-manager/index' }) },
  openModelCenter() { wx.navigateTo({ url: '/packages/admin/model-center/index' }) },
  clearCache() { wx.showModal({ title: '清除本地缓存', content: '将清除足迹、聊天和本地偏好，是否继续？', success: (res) => { if (!res.confirm) return; wx.clearStorageSync(); this.syncSettings(); wx.showToast({ title: '已清除', icon: 'none' }) } }) }
})
