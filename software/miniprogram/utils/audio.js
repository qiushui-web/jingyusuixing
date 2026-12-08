const { cloud: weChatCloud } = require('./finclip-platform')
/**
 * 音频文件工具函数
 * 提供音频格式标准化、文件读写、清理等通用功能
 */

/** 标准化音频扩展名（mpeg → mp3, x-m4a → m4a） */
function normalizeAudioExt(ext = '') {
  const normalized = String(ext || '').trim().toLowerCase()
  if (normalized === 'mpeg') return 'mp3'
  if (normalized === 'x-m4a') return 'm4a'
  return normalized || 'mp3'
}

/** 将 Base64 音频写入本地文件，prefix 用于区分来源 */
function writeAudioFile(audioBase64, ext = 'mp3', prefix = 'jingyuisuixing-tts-') {
  return new Promise((resolve, reject) => {
    const fs = wx.getFileSystemManager()
    const safeExt = normalizeAudioExt(ext).replace(/[^a-z0-9]/gi, '') || 'mp3'
    const filePath = `${wx.env.USER_DATA_PATH}/${prefix}${Date.now()}.${safeExt}`
    fs.writeFile({
      filePath,
      data: audioBase64,
      encoding: 'base64',
      success() {
        resolve(filePath)
      },
      fail(error) {
        reject(error)
      }
    })
  })
}

/** 删除本地音频文件 */
function removeAudioFile(filePath) {
  if (!filePath) return
  wx.getFileSystemManager().unlink({
    filePath,
    fail() {}
  })
}

function downloadAudioSource(source, fileID = '') {
  return new Promise((resolve, reject) => {
    const cloudId = fileID || (/^cloud:\/\//.test(String(source || '')) ? source : '')
    if (cloudId && weChatCloud && typeof weChatCloud.downloadFile === 'function') {
      weChatCloud.downloadFile({ fileID: cloudId, success: (result) => resolve(result.tempFilePath), fail: reject })
      return
    }
    const url = String(source || '')
    if (/^https?:\/\//i.test(url)) {
      wx.downloadFile({ url, success: (result) => {
        if (result.statusCode >= 200 && result.statusCode < 300) resolve(result.tempFilePath)
        else reject(new Error(`音频下载失败：HTTP ${result.statusCode}`))
      }, fail: reject })
      return
    }
    if (url) resolve(url)
    else reject(new Error('未找到可播放音频'))
  })
}

module.exports = {
  normalizeAudioExt,
  writeAudioFile,
  removeAudioFile,
  downloadAudioSource
}
