const { CATEGORIES, classifyPoi } = require('./poi-taxonomy')

const MAP_TOKENS = Object.freeze({
  background: '#F5F9FC', surface: '#FFFFFF', border: '#D7E6F0', text: '#0E2F4A', muted: '#52738A',
  primary: '#147BC1', primaryStrong: '#07538C', route: '#147BC1', current: '#2B9FE8', warning: '#5AAFE4', danger: '#D95C58'
})

const ICONS = Object.freeze({
  attraction: '/assets/images/map/marker-landmark-blue.png', culture: '/assets/images/map/marker-building-blue.png',
  entrance_exit: '/assets/images/map/marker-building-blue.png', ticket: '/assets/images/map/marker-service-blue.png',
  toilet: '/assets/images/map/marker-service-blue.png', accessible_toilet: '/assets/images/map/marker-service-blue.png',
  parking: '/assets/images/map/marker-service-blue.png', shuttle_stop: '/assets/images/map/marker-service-blue.png',
  visitor_center: '/assets/images/map/marker-service-blue.png', first_aid: '/assets/images/map/marker-service-blue.png',
  food: '/assets/images/map/marker-service-blue.png', shop: '/assets/images/map/marker-service-blue.png',
  rest_area: '/assets/images/map/marker-service-blue.png', water: '/assets/images/map/marker-water-blue.png',
  viewpoint: '/assets/images/map/marker-landmark-blue.png', bridge: '/assets/images/map/marker-building-blue.png',
  waterbody: '/assets/images/map/marker-water-blue.png', emergency: '/assets/images/map/marker-service-blue.png',
  current: '/assets/images/map/marker-current-blue.png'
})

const LEGACY = {
  landmark: { id: 'landmark', label: '核心地标', badge: '★', category: 'attraction' },
  culture: { id: 'culture', label: '文化空间', badge: '文', category: 'culture' },
  service: { id: 'service', label: '便民服务', badge: '服', category: 'visitor_center' },
  scenic: { id: 'scenic', label: '沿途景点', badge: '景', category: 'attraction' },
  current: { id: 'current', label: '当前位置', badge: '我', category: 'current' }
}

function getMapTheme(entity = {}) {
  const category = entity.category && CATEGORIES[entity.category] ? entity.category : classifyPoi(entity)
  const name = String(entity.name || entity.title || '')
  const legacy = /大佛|九龙|坛城/.test(name) ? LEGACY.landmark : null
  const categoryInfo = CATEGORIES[category] || CATEGORIES.attraction
  const isWaterScene = /九龙灌浴|湖|水域|池|瀑布/.test(name)
  const isBuilding = /梵宫|坛城|寺|塔|门|博览馆|照壁|浮雕|阿育王柱/.test(name)
  const shortLabel = name
    .replace('五智门与菩提大道', '五智门')
    .replace('降魔浮雕与阿育王柱', '阿育王柱')
    .replace('佛教文化博览馆', '文化博览馆')
  const symbol = /灵山大佛/.test(name) ? '✦' : (isWaterScene ? '≋' : (isBuilding ? '⌂' : '●'))
  const iconPath = /灵山大佛/.test(name) ? '/assets/images/map/marker-landmark-blue.png'
    : isWaterScene ? '/assets/images/map/marker-water-blue.png'
      : isBuilding ? '/assets/images/map/marker-building-blue.png' : (ICONS[category] || ICONS.attraction)
  return {
    id: legacy ? legacy.id : category,
    category,
    label: legacy ? legacy.label : categoryInfo.label,
    badge: symbol,
    symbol,
    shortLabel,
    showLabel: /灵山大佛|九龙灌浴|灵山梵宫|五印坛城/.test(name),
    iconPath,
    color: category === 'current' ? MAP_TOKENS.current : MAP_TOKENS.primary,
    tokens: MAP_TOKENS
  }
}

const THEMES = Object.freeze(Object.keys(CATEGORIES).reduce((result, category) => {
  result[category] = getMapTheme({ category })
  return result
}, { ...LEGACY }))

function getMapLegend(categories = Object.keys(CATEGORIES)) {
  return categories.filter((category) => CATEGORIES[category]).map((category) => ({
    ...CATEGORIES[category], iconPath: ICONS[category] || ICONS.attraction, color: category === 'current' ? MAP_TOKENS.current : MAP_TOKENS.primary
  }))
}

module.exports = { MAP_TOKENS, ICONS, THEMES, getMapTheme, getMapLegend }
