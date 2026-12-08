function buildSpotArrivalNarration({ villageName = '', spot, nextSpot, weather } = {}) {
  if (!spot || !spot.name) return ''
  const place = [villageName, spot.name].filter(Boolean).join('的')
  const weatherUpdate = buildGuideWeatherNarration(weather)
  const summaryLimit = weatherUpdate ? 42 : 72
  const summary = String(spot.audioScript || spot.summary || spot.intro || '').replace(/\s+/g, ' ').trim().slice(0, summaryLimit)
  const introduction = summary ? `${summary}${/[。！？.!?]$/.test(summary) ? '' : '。'}` : ''
  const nextStep = nextSpot && nextSpot.name
    ? `接下来沿路线前往${nextSpot.name}。`
    : '这里是本条路线的最后一站。'
  return `已到达${place}。${weatherUpdate ? `${weatherUpdate}。` : ''}${introduction}${nextStep}`
}

function buildGuideWeatherNarration(weather = {}) {
  if (!weather.weather) return ''
  const location = weather.city ? `${weather.city}` : '景区'
  const condition = weather.stale ? `最近${location}天气` : `${location}当前天气`
  const temperature = weather.temperature === undefined || weather.temperature === null || weather.temperature === ''
    ? ''
    : `${weather.temperature}度`
  const wind = [weather.windDirection, weather.windPower].filter(Boolean).join('风')
  const current = [condition, weather.weather, temperature, wind].filter(Boolean).join('，')
  const forecast = (weather.forecastItems || weather.forecasts || [])[0]
  const forecastText = forecast
    ? `今天${forecast.weather || forecast.dayWeather || ''}${forecast.temperatureRange ? `，${forecast.temperatureRange}` : ''}`
    : ''
  const advice = String(weather.advice || '').trim().slice(0, 30)
  return [current, forecastText, advice ? `出行提示：${advice}` : ''].filter(Boolean).join('。')
}

module.exports = { buildSpotArrivalNarration, buildGuideWeatherNarration }
