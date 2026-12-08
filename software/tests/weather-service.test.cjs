const assert = require('node:assert/strict')
const { test } = require('node:test')

test('天气先保留本地缓存，并合并同坐标的并发请求', async () => {
  const storage = new Map([
    ['jingyu-finclip-local-session', `${'a'.repeat(24)}.${'b'.repeat(43)}`]
  ])
  let weatherRequests = 0
  global.wx = {
    getStorageSync(key) { return storage.get(key) },
    setStorageSync(key, value) { storage.set(key, value) },
    request(options) {
      if (options.url.endsWith('/functions/integrations')) {
        weatherRequests += 1
        setTimeout(() => options.success({
          statusCode: 200,
          data: { source: 'amap', city: '无锡', weather: '晴', temperature: '10', reportTime: '2026-11-28 08:00:00' }
        }), 10)
      } else {
        options.fail({ errMsg: 'unexpected request' })
      }
    }
  }

  const servicePath = require.resolve('../miniprogram/utils/weather-service')
  delete require.cache[servicePath]
  try {
    const service = require(servicePath)
    const cached = { city: '无锡', weather: '多云', temperature: '9' }
    storage.set('jingyusuixing_weather_cache_v1', {
      latitude: 31.4172,
      longitude: 120.0925,
      updatedAt: Date.now() - 11 * 60 * 1000,
      data: cached
    })
    assert.deepEqual(service.getStoredWeather(31.4172, 120.0925), cached)

    const first = service.getWeather({ latitude: 31.4172, longitude: 120.0925, force: true })
    const second = service.getWeather({ latitude: 31.4172, longitude: 120.0925, force: true })
    assert.equal(first, second)
    const [firstResult, secondResult] = await Promise.all([first, second])
    assert.equal(firstResult.temperature, '10')
    assert.equal(secondResult.temperature, '10')
    assert.equal(weatherRequests, 1)

    const fresh = await service.getWeather({ latitude: 31.4172, longitude: 120.0925 })
    assert.equal(fresh.cached, true)
    assert.equal(weatherRequests, 1)
  } finally {
    delete require.cache[servicePath]
    delete global.wx
  }
})
