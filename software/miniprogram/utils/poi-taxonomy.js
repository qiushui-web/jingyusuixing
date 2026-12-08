const CATEGORIES = Object.freeze({
  attraction: { id: 'attraction', label: '景点', group: '景点' },
  culture: { id: 'culture', label: '文化空间', group: '景点' },
  entrance_exit: { id: 'entrance_exit', label: '出入口', group: '通行' },
  ticket: { id: 'ticket', label: '售票/检票', group: '通行' },
  toilet: { id: 'toilet', label: '卫生间', group: '服务' },
  accessible_toilet: { id: 'accessible_toilet', label: '无障碍卫生间', group: '无障碍' },
  parking: { id: 'parking', label: '停车场', group: '通行' },
  shuttle_stop: { id: 'shuttle_stop', label: '观光车站', group: '通行' },
  visitor_center: { id: 'visitor_center', label: '游客中心', group: '服务' },
  first_aid: { id: 'first_aid', label: '医疗/急救', group: '安全' },
  food: { id: 'food', label: '餐饮', group: '服务' },
  shop: { id: 'shop', label: '商店', group: '服务' },
  rest_area: { id: 'rest_area', label: '休息区', group: '服务' },
  water: { id: 'water', label: '饮水点', group: '服务' },
  viewpoint: { id: 'viewpoint', label: '观景台', group: '景点' },
  bridge: { id: 'bridge', label: '桥', group: '空间' },
  waterbody: { id: 'waterbody', label: '湖泊/水域', group: '空间' },
  trail: { id: 'trail', label: '步道', group: '空间' },
  emergency: { id: 'emergency', label: '应急点', group: '安全' },
  current: { id: 'current', label: '当前位置', group: '状态' }
})

const KEYWORD_RULES = [
  { category: 'accessible_toilet', pattern: /无障碍|残疾人厕所|母婴厕所/ },
  { category: 'toilet', pattern: /厕所|卫生间|洗手间/ },
  { category: 'first_aid', pattern: /医务|医疗|急救|诊所/ },
  { category: 'parking', pattern: /停车|停车场|充电桩/ },
  { category: 'shuttle_stop', pattern: /观光车|接驳车|摆渡车|车站/ },
  { category: 'visitor_center', pattern: /游客中心|服务中心|咨询台/ },
  { category: 'entrance_exit', pattern: /入口|出口|门区|检票口/ },
  { category: 'ticket', pattern: /售票|购票|取票/ },
  { category: 'bridge', pattern: /桥|五明桥/ },
  { category: 'waterbody', pattern: /湖|水面|池|溪|瀑布/ },
  { category: 'viewpoint', pattern: /观景|眺望|平台/ },
  { category: 'rest_area', pattern: /休息|座椅|驿站/ },
  { category: 'food', pattern: /餐饮|餐厅|饭店|小吃|素食|素斋|咖啡/ },
  { category: 'shop', pattern: /商店|购物|文创|便利店/ },
  { category: 'water', pattern: /饮水|直饮水/ },
  { category: 'emergency', pattern: /应急|安全集合|消防/ },
  { category: 'culture', pattern: /寺|梵宫|坛城|博览馆|浮雕|塔|佛/ }
]

function textOf(entity = {}) {
  const structured = entity.structured || {}
  return [entity.name, entity.title, entity.type, entity.kind, entity.category, entity.categoryLabel, structured.category].filter(Boolean).join(' ')
}

function classifyPoi(entity = {}) {
  const explicit = String(entity.category || entity.kind || entity.typeCode || '').toLowerCase()
  const direct = Object.keys(CATEGORIES).find((key) => explicit === key || explicit.includes(key))
  if (direct) return direct
  const text = textOf(entity)
  const matched = KEYWORD_RULES.find((rule) => rule.pattern.test(text))
  if (matched) return matched.category
  return entity.spotId || entity.id ? 'attraction' : 'visitor_center'
}

function normalizePoi(raw = {}, options = {}) {
  const category = classifyPoi(raw)
  const latitude = Number(raw.latitude ?? raw.location?.latitude)
  const longitude = Number(raw.longitude ?? raw.location?.longitude)
  const id = String(raw.id || raw.externalId || `${options.scenicAreaId || 'scenic'}:${category}:${raw.name || 'poi'}`)
  return {
    id: id.startsWith('poi:') ? id : `poi:${options.scenicAreaId || raw.villageId || 'scenic'}:${id}`,
    scenicAreaId: options.scenicAreaId || raw.scenicAreaId || raw.villageId || '',
    provider: raw.provider || raw.source || 'local',
    providerId: raw.providerId || raw.externalId || '',
    name: String(raw.name || raw.title || '未命名点位'),
    aliases: raw.aliases || [],
    category,
    categoryLabel: CATEGORIES[category].label,
    geometry: raw.geometry || (Number.isFinite(latitude) && Number.isFinite(longitude) ? { type: 'Point', coordinates: [longitude, latitude] } : null),
    latitude: Number.isFinite(latitude) ? latitude : undefined,
    longitude: Number.isFinite(longitude) ? longitude : undefined,
    coordinateSystem: raw.coordinateSystem || 'gcj02',
    accessibility: raw.accessibility || { wheelchair: category === 'accessible_toilet' },
    hours: raw.hours || '',
    status: raw.status || 'active',
    provenance: raw.provenance || { source: raw.provider || raw.source || 'local', verificationStatus: raw.verificationStatus || 'unverified' },
    source: raw.source || raw.provider || 'local'
  }
}

module.exports = { CATEGORIES, KEYWORD_RULES, classifyPoi, normalizePoi, textOf }
