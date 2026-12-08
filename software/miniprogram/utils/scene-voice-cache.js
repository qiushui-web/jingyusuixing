const PERSISTENT_CACHE_KEY = 'jingyuisuixing_scene_voice_cache_v1'
const PERSISTENT_CACHE_LIMIT = 8

function readPersistentCache() {
  try {
    const value = wx.getStorageSync(PERSISTENT_CACHE_KEY)
    return Array.isArray(value) ? value : []
  } catch (error) {
    return []
  }
}

function getPersistentAudio(cacheKey) {
  if (!cacheKey || typeof wx.getFileSystemManager !== 'function') return ''
  const item = readPersistentCache().find((entry) => entry && entry.key === cacheKey)
  if (!item || !item.path) return ''
  try {
    wx.getFileSystemManager().accessSync(item.path)
    return item.path
  } catch (error) {
    return ''
  }
}

function rememberPersistentAudio(cacheKey, path) {
  if (!cacheKey || !path || typeof wx.setStorageSync !== 'function') return
  try {
    const previous = readPersistentCache().filter((entry) => entry && entry.key !== cacheKey)
    const next = [{ key: cacheKey, path, savedAt: Date.now() }, ...previous].slice(0, PERSISTENT_CACHE_LIMIT)
    wx.setStorageSync(PERSISTENT_CACHE_KEY, next)
    const retainedPaths = new Set(next.map((entry) => entry.path).filter(Boolean))
    const evictedPaths = previous
      .slice(PERSISTENT_CACHE_LIMIT - 1)
      .map((entry) => entry.path)
      .filter((entryPath) => entryPath && !retainedPaths.has(entryPath))
    const fs = typeof wx.getFileSystemManager === 'function' ? wx.getFileSystemManager() : null
    if (fs && typeof fs.unlink === 'function') {
      Array.from(new Set(evictedPaths)).forEach((filePath) => {
        fs.unlink({ filePath, fail() {} })
      })
    }
  } catch (error) {}
}

module.exports = { readPersistentCache, getPersistentAudio, rememberPersistentAudio }
