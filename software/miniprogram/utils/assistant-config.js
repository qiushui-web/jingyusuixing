/**
 * 小景问答与语音服务配置
 * 
 * 架构说明：
 * - 对话：统一智能服务
 * - 语音：在线语音与固定景点讲解协同使用
 * - 不再依赖任何自有域名或马来西亚服务器
 * - 保留兼容接口，供 service-check / ai-assistant 页面读取统一配置
 */

// 统一服务标识
const DEFAULT_BASE_URL = 'cloud-function'

// 服务模块
const CLOUD_FUNCTIONS = {
  proxy: 'proxy',
  discover: 'discover',
  integrations: 'integrations'
}

// ============================================
// 公共服务配置
// ============================================

function getBaseUrl() {
  return DEFAULT_BASE_URL
}

function normalizeBaseUrl(baseUrl) {
  const input = String(baseUrl || '').trim()
  if (!input || input === DEFAULT_BASE_URL) return DEFAULT_BASE_URL
  const withProtocol = /^https?:\/\//i.test(input) ? input : `http://${input}`
  return withProtocol.replace(/\/+$/, '')
}

function getBaseUrlCandidates(baseUrl) {
  return [normalizeBaseUrl(baseUrl || DEFAULT_BASE_URL)]
}

function getHealthPathCandidates() {
  return ['/health', '/api/health']
}

function getChatRequestCandidates(baseUrl, payload = {}) {
  return [{
    path: '/api/chat',
    method: 'POST',
    header: { 'Content-Type': 'application/json' },
    data: payload,
    responseType: 'json',
    adapter: 'guide-chat'
  }]
}

function getStreamRequestCandidates(baseUrl, payload = {}) {
  return [{
    path: '/api/chat/stream',
    method: 'POST',
    header: { 'Content-Type': 'application/json' },
    data: payload,
    responseType: 'arraybuffer',
    adapter: 'guide-stream'
  }]
}

function getTtsRequestCandidates(baseUrl, payload = {}) {
  return [{
    path: '/api/tts',
    method: 'POST',
    header: { 'Content-Type': 'application/json' },
    data: payload,
    responseType: 'json',
    adapter: 'guide-tts'
  }]
}

function setBaseUrl(baseUrl) {
  return normalizeBaseUrl(baseUrl)
}

function resetBaseUrl() {
  return DEFAULT_BASE_URL
}

function isSecureBaseUrl(baseUrl) {
  return /^https:\/\//i.test(normalizeBaseUrl(baseUrl))
}

function isShareSafeBaseUrl() {
  // 仅允许安全服务地址
  return false
}

module.exports = {
  // 服务模块配置
  cloudFunctions: CLOUD_FUNCTIONS,
  
  // 公共服务参数
  getBaseUrl,
  getBaseUrlCandidates,
  getHealthPathCandidates,
  getChatRequestCandidates,
  getStreamRequestCandidates,
  getTtsRequestCandidates,
  setBaseUrl,
  resetBaseUrl,
  isSecureBaseUrl,
  isShareSafeBaseUrl,
  normalizeBaseUrl,
  defaultBaseUrl: DEFAULT_BASE_URL,
  
  // 问答服务参数
  model: 'Qwen/Qwen2.5-7B-Instruct',
  visionModel: 'Qwen/Qwen2.5-VL-72B-Instruct',
  
  // 语音服务参数
  ttsProvider: 'siliconflow-tts',
  ttsProviderLabel: '硅基流动语音',
  ttsProviderOptions: [
    { id: 'siliconflow-tts', label: '硅基流动语音', desc: '使用 CosyVoice 生成问答与景点讲解语音。' },
    { id: 'edge-tts', label: 'Edge TTS 兜底', desc: '硅基流动不可用时的备用语音服务。' }
  ],
  ttsModel: 'FunAudioLLM/CosyVoice2-0.5B',
  ttsVoice: 'standard-female',
  // MP3 is decoded reliably by FinClip Studio and native mini-program players.
  // The backend still accepts an explicit WAV request for compatibility.
  ttsResponseFormat: 'mp3',
  timeout: 15000
}
