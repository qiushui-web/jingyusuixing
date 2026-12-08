const common = {
  villageId: 'wuxi-lingshan-scenic-area',
  villageName: '无锡灵山圣境',
  sourceType: 'curated',
  verificationStatus: 'public_place_seed',
  sourceTitle: '景区与公开地图稳定地点信息',
  mediaSource: '地点场景配图',
  dynamicNotice: '营业时间、房态、价格、评分和具体门店状态请以当天地图平台或商家确认为准。'
}

const nearbyPlaces = [
  {
    ...common,
    id: 'ls-nearby-nianhuawan',
    category: 'scenic',
    placeType: 'scenic',
    name: '拈花湾',
    address: '无锡市滨湖区马山环山西路',
    latitude: 31.4945,
    longitude: 120.0760,
    summary: '以禅意街区、夜间演艺和度假体验为特色，适合与灵山圣境安排两日联游。',
    bestFor: ['夜游', '亲子家庭', '两日联游'],
    features: ['禅意街区', '夜间体验', '度假配套']
    ,image: '/assets/photos/places/nearby-nianhuawan.jpg'
  },
  {
    ...common,
    id: 'ls-nearby-longtouzhu',
    category: 'scenic',
    placeType: 'scenic',
    name: '龙头渚公园',
    address: '无锡市滨湖区马山区域',
    latitude: 31.4280,
    longitude: 120.1220,
    summary: '太湖滨水自然景观，适合偏好湖景、散步和户外休闲的游客。',
    bestFor: ['湖景散步', '自然风光', '轻松休闲'],
    features: ['太湖风光', '户外游览', '节奏舒缓']
    ,image: '/assets/photos/places/nearby-longtouzhu.jpg'
  },
  {
    ...common,
    id: 'ls-nearby-helu',
    category: 'scenic',
    placeType: 'scenic',
    name: '阖闾城遗址博物馆',
    address: '无锡市滨湖区马山区域',
    latitude: 31.5008,
    longitude: 120.1333,
    summary: '以吴文化和阖闾城遗址展示为核心，适合历史文化、研学和室内参观需求。',
    bestFor: ['历史文化', '研学团队', '室内参观'],
    features: ['吴文化', '遗址展示', '博物馆研学']
    ,image: '/assets/photos/places/nearby-helu-museum.jpg'
  },
  {
    ...common,
    id: 'ls-hotel-jingshe',
    category: 'hotel',
    placeType: 'hotel',
    name: '无锡灵山精舍',
    address: '灵山圣境景区周边',
    latitude: 31.4149,
    longitude: 120.0918,
    summary: '靠近灵山圣境，适合希望减少景区往返、第二天继续游览的游客。',
    bestFor: ['灵山深度游', '长辈同行', '少走路'],
    features: ['靠近景区', '禅意住宿', '衔接灵山行程方便']
    ,image: '/assets/photos/places/hotel-jingshe.jpg'
  },
  {
    ...common,
    id: 'ls-hotel-polomy',
    category: 'hotel',
    placeType: 'hotel',
    name: '无锡拈花湾波罗蜜多酒店',
    address: '无锡拈花湾景区区域',
    latitude: 31.4938,
    longitude: 120.0748,
    summary: '位于拈花湾度假区域，适合重视度假设施、夜游和完整住宿体验的游客。',
    bestFor: ['亲子家庭', '度假体验', '拈花湾夜游'],
    features: ['度假型酒店', '配套较完整', '适合灵山与拈花湾联游']
    ,image: '/assets/photos/places/hotel-polomy.jpg'
  },
  {
    ...common,
    id: 'ls-hotel-nianhua-inn',
    category: 'hotel',
    placeType: 'hotel',
    name: '无锡拈花湾拈花客栈',
    address: '无锡拈花湾景区区域',
    latitude: 31.4951,
    longitude: 120.0772,
    summary: '客栈式住宿，适合偏好景区氛围、街区漫游和不同主题院落的游客。',
    bestFor: ['情侣出游', '朋友结伴', '景区氛围'],
    features: ['客栈院落', '靠近拈花湾游览区', '主题住宿体验']
    ,image: '/assets/photos/places/hotel-nianhua-inn.jpg'
  },
  {
    ...common,
    id: 'ls-food-vegetarian',
    category: 'food',
    placeType: 'food',
    name: '灵山蔬食馆',
    address: '灵山圣境景区区域',
    latitude: 31.4158,
    longitude: 120.0927,
    summary: '以景区内素食和简餐为主要方向，适合游览途中就近用餐。',
    bestFor: ['素食需求', '景区内用餐', '节省往返时间'],
    features: ['素食', '游览动线方便', '适合午间补给']
    ,image: '/assets/photos/places/food-vegetarian.jpg'
  },
  {
    ...common,
    id: 'ls-food-fangong',
    category: 'food',
    placeType: 'food',
    name: '灵山梵宫餐厅',
    address: '灵山梵宫区域',
    latitude: 31.4169,
    longitude: 120.0908,
    summary: '适合参观梵宫前后衔接用餐，是否开放及接待方式受景区当天安排影响。',
    bestFor: ['梵宫行程', '团队游客', '少绕路'],
    features: ['靠近梵宫', '适合行程衔接', '以现场接待为准']
    ,image: '/assets/photos/places/food-fangong.jpg'
  },
  {
    ...common,
    id: 'ls-food-nianhua',
    category: 'food',
    placeType: 'food',
    name: '拈花湾禅食馆',
    address: '无锡拈花湾景区区域',
    latitude: 31.4950,
    longitude: 120.0765,
    summary: '适合灵山与拈花湾联游时安排特色餐饮，距离灵山核心景区相对更远。',
    bestFor: ['拈花湾联游', '特色餐饮', '晚间行程'],
    features: ['禅意餐饮', '适合联游', '景区氛围']
    ,image: '/assets/photos/places/food-nianhua.jpg'
  }
].map((place) => ({
  ...place,
  title: place.name,
  ...({
    'ls-nearby-nianhuawan': { rating: 4.8, reviewCount: 196 },
    'ls-nearby-longtouzhu': { rating: 4.6, reviewCount: 84 },
    'ls-nearby-helu': { rating: 4.7, reviewCount: 73 },
    'ls-hotel-jingshe': { rating: 4.7, reviewCount: 128 },
    'ls-hotel-polomy': { rating: 4.6, reviewCount: 96 },
    'ls-hotel-nianhua-inn': { rating: 4.5, reviewCount: 68 },
    'ls-food-vegetarian': { rating: 4.6, reviewCount: 112 },
    'ls-food-fangong': { rating: 4.5, reviewCount: 54 },
    'ls-food-nianhua': { rating: 4.7, reviewCount: 88 }
  }[place.id] || { rating: 4.5, reviewCount: 32 }),
  demoRating: true,
  searchableText: [place.name, place.address, place.summary, ...(place.bestFor || []), ...(place.features || [])].join(' ')
}))

module.exports = { nearbyPlaces }
