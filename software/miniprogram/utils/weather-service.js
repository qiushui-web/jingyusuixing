const { cloud: weChatCloud } = require('./finclip-platform')
const CACHE_KEY = 'jingyusuixing_weather_cache_v1'
const HISTORY_KEY = 'jingyusuixing_weather_history_v1'
const CACHE_TTL = 10 * 60 * 1000
const REQUEST_TIMEOUT = 8000
const pendingRequests = new Map()

function pad(value) { return String(value).padStart(2, '0') }

function toDateKey(value) {
  const matched = String(value || '').match(/(\d{4})[-/](\d{1,2})[-/](\d{1,2})/)
  if (matched) return `${matched[1]}-${pad(matched[2])}-${pad(matched[3])}`
  const now = new Date()
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
}

function weatherIcon(text) {
  const value = String(text || '')
  if (/雷/.test(value)) return '⚡'
  if (/雨/.test(value)) return '☂'
  if (/雪/.test(value)) return '❄'
  if (/阴|云|雾|霾/.test(value)) return '☁'
  return '☀'
}

function weatherTheme(text, temperature) {
  if (Number(temperature) >= 35) return 'weather-theme-hot'
  if (/雷|雨|雪/.test(String(text || ''))) return 'weather-theme-rain'
  if (/阴|云|雾|霾/.test(String(text || ''))) return 'weather-theme-cloudy'
  return 'weather-theme-sunny'
}

function formatForecastLabel(date, index) {
  const dateKey = toDateKey(date)
  const today = toDateKey()
  const todayTime = Date.parse(`${today}T00:00:00`)
  const dateTime = Date.parse(`${dateKey}T00:00:00`)
  const dayOffset = Number.isFinite(dateTime) && Number.isFinite(todayTime) ? Math.round((dateTime - todayTime) / 86400000) : index
  if (dayOffset === 0) return '今天'
  if (dayOffset === 1) return '明天'
  if (dayOffset === 2) return '后天'
  const parts = String(date || '').split('-')
  return parts.length === 3 ? `${Number(parts[1])}/${Number(parts[2])}` : `未来${index}天`
}

function saveWeatherHistory(weather = {}) {
  if (!weather.weather) return
  try {
    const date = toDateKey(weather.reportTime)
    const history = wx.getStorageSync(HISTORY_KEY)
    const items = Array.isArray(history) ? history : []
    const snapshot = {
      date,
      city: weather.city || '',
      weather: weather.weather || '',
      temperature: weather.temperature || '',
      dayTemperature: weather.dayTemperature || weather.temperature || '',
      nightTemperature: weather.nightTemperature || '',
      reportTime: weather.reportTime || ''
    }
    const next = items.filter((item) => item && item.date !== date).concat(snapshot)
      .sort((a, b) => String(a.date).localeCompare(String(b.date)))
      .slice(-7)
    wx.setStorageSync(HISTORY_KEY, next)
  } catch (error) {}
}

function getWeatherHistory() {
  try {
    const today = toDateKey()
    const history = wx.getStorageSync(HISTORY_KEY)
    return (Array.isArray(history) ? history : [])
      .filter((item) => item && item.date && item.date < today)
      .slice(-3)
      .map((item) => ({
        ...item,
        label: item.date.slice(5).replace('-', '/'),
        icon: weatherIcon(item.weather),
        temperatureRange: item.nightTemperature
          ? `${item.nightTemperature}~${item.dayTemperature}℃`
          : `${item.temperature}℃`,
        history: true
      }))
  } catch (error) { return [] }
}

function getCachedWeather(latitude, longitude) {
  try {
    const cached = wx.getStorageSync(CACHE_KEY)
    if (!cached || !cached.updatedAt) return null
    if (Date.now() - cached.updatedAt > CACHE_TTL) return null
    if (Math.abs(Number(cached.latitude) - latitude) > 0.2 || Math.abs(Number(cached.longitude) - longitude) > 0.2) return null
    return cached.data || null
  } catch (error) { return null }
}

function getStoredWeather(latitude, longitude) {
  try {
    const cached = wx.getStorageSync(CACHE_KEY)
    if (!cached || !cached.data) return null
    if (Math.abs(Number(cached.latitude) - latitude) > 0.2 || Math.abs(Number(cached.longitude) - longitude) > 0.2) return null
    return cached.data
  } catch (error) { return null }
}

function getLastWeather() {
  try {
    const cached = wx.getStorageSync(CACHE_KEY)
    return cached && cached.data ? cached.data : null
  } catch (error) { return null }
}

function getWeather({ latitude, longitude, force = false } = {}) {
  const lat = Number(latitude)
  const lng = Number(longitude)
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return Promise.reject(new Error('location_required'))
  const cached = force ? null : getCachedWeather(lat, lng)
  if (cached) {
    saveWeatherHistory(cached)
    return Promise.resolve({ ...cached, cached: true })
  }
  const requestKey = `${lat.toFixed(3)},${lng.toFixed(3)}`
  if (pendingRequests.has(requestKey)) return pendingRequests.get(requestKey)
  if (!weChatCloud || typeof weChatCloud.callFunction !== 'function') {
    return Promise.reject(new Error('cloud_unavailable'))
  }
  const cloudRequest = weChatCloud.callFunction({ name: 'integrations', data: { action: 'weather', latitude: lat, longitude: lng } })
  let timeoutId = null
  const timeoutRequest = new Promise((resolve, reject) => {
    timeoutId = setTimeout(() => reject(new Error('weather_request_timeout')), REQUEST_TIMEOUT)
  })
  const request = Promise.race([cloudRequest, timeoutRequest]).finally(() => {
    if (timeoutId) clearTimeout(timeoutId)
  }).then((response) => {
    const result = response && response.result ? response.result : {}
    if (result.error) throw new Error(result.error)
    try {
      wx.setStorageSync(CACHE_KEY, { latitude: lat, longitude: lng, updatedAt: Date.now(), data: result })
    } catch (error) {}
    saveWeatherHistory(result)
    return result
  }).catch((error) => {
    const stale = getStoredWeather(lat, lng)
    if (stale) return { ...stale, cached: true, stale: true, fallbackReason: error.message || String(error) }
    throw error
  })
  const trackedRequest = request.finally(() => {
    if (pendingRequests.get(requestKey) === trackedRequest) pendingRequests.delete(requestKey)
  })
  pendingRequests.set(requestKey, trackedRequest)
  return trackedRequest
}

function buildWeatherContext(weather = {}) {
  if (!weather.weather) return null
  return {
    city: weather.city,
    weather: weather.weather,
    temperature: weather.temperature,
    humidity: weather.humidity,
    windDirection: weather.windDirection,
    windPower: weather.windPower,
    advice: weather.advice,
    reportTime: weather.reportTime,
    source: weather.source || 'amap'
  }
}

function decorateWeather(weather = {}) {
  const weatherText = `${weather.weather || ''}${weather.dayWeather || ''}${weather.nightWeather || ''}`
  const reportTime = String(weather.reportTime || '').trim()
  const forecastSource = Array.isArray(weather.forecasts) && weather.forecasts.length
    ? weather.forecasts
    : (weather.weather ? [{
        date: toDateKey(weather.reportTime),
        dayWeather: weather.dayWeather || weather.weather,
        nightWeather: weather.nightWeather || weather.weather,
        dayTemperature: weather.dayTemperature || weather.temperature,
        nightTemperature: weather.nightTemperature || weather.temperature
      }] : [])
  const forecastItems = forecastSource.map((item, index) => {
    const summary = item.dayWeather || item.nightWeather || ''
    return {
      ...item,
      label: formatForecastLabel(item.date, index),
      icon: weatherIcon(`${item.dayWeather || ''}${item.nightWeather || ''}`),
      weather: item.dayWeather === item.nightWeather || !item.nightWeather
        ? summary
        : `${item.dayWeather}转${item.nightWeather}`,
        temperatureRange: `${item.nightTemperature == null || item.nightTemperature === '' ? '--' : item.nightTemperature}~${item.dayTemperature == null || item.dayTemperature === '' ? '--' : item.dayTemperature}℃`
    }
  })
  return {
    ...weather,
    icon: weatherIcon(weatherText),
    themeClass: weatherTheme(weatherText, weather.temperature),
    sourceLabel: weather.stale ? '上次天气（离线缓存）' : (weather.source === 'amap' ? '高德天气' : '天气服务'),
    reportTimeLabel: reportTime ? reportTime.slice(5, 16) : (weather.stale ? '上次成功获取' : '10分钟内有效'),
    temperatureRange: weather.nightTemperature != null && weather.nightTemperature !== '' && weather.dayTemperature != null && weather.dayTemperature !== ''
      ? `${weather.nightTemperature}~${weather.dayTemperature}℃`
      : `${weather.temperature || '--'}℃`,
    forecastItems
  }
}

module.exports = { getWeather, getCachedWeather, getStoredWeather, getLastWeather, buildWeatherContext, decorateWeather, getWeatherHistory }
