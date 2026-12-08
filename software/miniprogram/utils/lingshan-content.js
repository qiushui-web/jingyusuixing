const { places: mappedPlaces } = require('../data/lingshan-map')
const sourceTitle = '灵山圣境公开文化与服务资料'
const sourceNote = '景点文化内容依据公开资料整理；演出、票价和开放信息以景区当日公告为准。'
const publicProfileData = require('../data/lingshan-public-profile')
const officialSpotIds = new Set(['ls-001', 'ls-002', 'ls-003', 'ls-004', 'ls-009', 'ls-010', 'ls-012'])
const photoBase = '/assets/photos/lingshan'
const placePhotoBase = '/assets/photos/places'
const defaultImage = `${photoBase}/overview-lake.jpg`
const audioBase = '/assets/audio/lingshan'
const demoSpotRatings = {
  'ls-001': [4.8, 186], 'ls-002': [4.7, 142], 'ls-003': [4.9, 268], 'ls-004': [4.6, 86],
  'ls-005': [4.7, 74], 'ls-006': [4.8, 119], 'ls-007': [4.9, 312], 'ls-008': [4.6, 58],
  'ls-009': [4.8, 207], 'ls-010': [4.7, 96], 'ls-011': [4.6, 63], 'ls-012': [4.5, 42]
}
const mediaDefaults = {
  sourceLabel: '景区公开资料与项目素材库',
  updatedAt: '2026-07-15',
  cloudImage: ''
}

const village = {
  id: 'wuxi-lingshan-scenic-area',
  name: '无锡灵山圣境',
  status: '当前导览景区',
  theme: '湖光禅境，智慧随行',
  summary: '无锡灵山圣境位于太湖之滨，是融合佛教文化、建筑艺术、动态演艺与自然景观的国家5A级旅游景区。',
  coverImage: defaultImage,
  accent: '#1686d9',
  brief: '太湖佛国，文化艺术胜境',
  highlights: ['灵山大佛', '九龙灌浴', '灵山梵宫', '五印坛城'],
  gallery: [`${photoBase}/overview-lake.jpg`, `${photoBase}/overview-axis.jpg`, `${photoBase}/overview-aerial.jpg`],
  spotCount: 12,
  dataStatus: 'curated_content',
  managementGroup: 'current',
  sourceTitle,
  publicProfile: publicProfileData.profile,
  publicProfileSource: publicProfileData.sources[0]
}

const spotPhotoMap = {
  'ls-001': [`${placePhotoBase}/spot-dazhaobi.jpg`],
  'ls-002': [`${placePhotoBase}/spot-wisdom-gate.jpg`],
  'ls-003': [`${photoBase}/jiulong-bathing.jpg`, `${photoBase}/overview-axis.jpg`],
  'ls-004': [`${placePhotoBase}/spot-relief-column.jpg`],
  'ls-005': [`${placePhotoBase}/spot-mitreya-sculpture.jpg`],
  'ls-006': [`${placePhotoBase}/spot-xiangfu-temple.jpg`],
  'ls-007': [`${placePhotoBase}/spot-lingshan-buddha.jpg`],
  'ls-008': [`${placePhotoBase}/spot-culture-museum.jpg`],
  'ls-009': [`${photoBase}/fangong-interior.jpg`, `${photoBase}/fangong-dome.jpg`, `${photoBase}/fangong-performance.jpg`],
  'ls-010': [`${photoBase}/wuyin-tan-city.jpg`],
  'ls-011': [`${photoBase}/first-palm.jpg`],
  'ls-012': [`${photoBase}/manfeilong-pagoda.jpg`]
}
const representativeSpotImages = new Set(['ls-001', 'ls-002', 'ls-004', 'ls-005', 'ls-006', 'ls-007', 'ls-008'])
const spotAudioMap = {
  'ls-003': `${audioBase}/jiulong-bathing.mp3`,
  'ls-007': `${audioBase}/lingshan-buddha.mp3`,
  'ls-009': `${audioBase}/fangong.mp3`,
  'ls-010': `${audioBase}/wuyin-tan-city.mp3`
}

function createSpot(config) {
  const spotGallery = config.gallery || spotPhotoMap[config.id] || [config.coverImage || defaultImage]
  return {
    villageId: village.id,
    villageName: village.name,
    type: '文化景点',
    coverImage: defaultImage,
    gallery: spotGallery,
    audioFile: config.audioFile || spotAudioMap[config.id] || '',
    sourceTitle,
    sourceNote,
    sourceUrl: officialSpotIds.has(config.id) ? publicProfileData.sources[0].url : '',
    sourceEvidence: officialSpotIds.has(config.id) ? '景区官方页面列出该景点名称，详细讲解为项目整理内容。' : '',
    mediaSource: config.mediaSource || (representativeSpotImages.has(config.id) ? '景点场景配图' : mediaDefaults.sourceLabel),
    mediaUpdatedAt: config.mediaUpdatedAt || mediaDefaults.updatedAt,
    cloudImage: config.cloudImage || mediaDefaults.cloudImage,
    verificationStatus: 'content_verified',
    coordinateStatus: '导航位置以地图与景区现场指引为准',
    rating: (demoSpotRatings[config.id] || [4.6, 32])[0],
    reviewCount: (demoSpotRatings[config.id] || [4.6, 32])[1],
    demoRating: true,
    ...config,
    ...mappedPlaces[config.id],
    coverImage: config.cloudImage || config.coverImage || spotGallery[0] || defaultImage,
    gallery: spotGallery,
    structured: {
      category: '文化景点',
      routeRole: '路线节点',
      audioFocus: config.audioScript || config.intro || '',
      askable: [`${config.name}有什么看点`, `${config.name}适合停留多久`],
      nearbySpots: config.nearbySpots || [],
      nearbyServices: ['游客服务', '休息区'],
      ...(config.structured || {})
    }
  }
}

const spots = [
  createSpot({ id: 'ls-001', name: '灵山大照壁', intro: '景区入口的文化序章，赵朴初先生题写“灵山胜境”。', storyValue: '照壁长39.8米、高7米，被誉为“华夏第一壁”，正面题字与背面诗刻共同奠定景区文化基调。', latitude: 31.4147, longitude: 120.0940, duration: '15分钟', highlights: ['鎏金题字', '诗刻文化', '太湖远景'], audioScript: '这里是灵山大照壁。建议先看正面的鎏金题字，再留意背面的诗刻，完成灵山文化之旅的第一段认知。', nextAction: '穿过五明桥，继续沿中轴线前行。', nearbySpots: ['五明桥', '佛足坛'] }),
  createSpot({ id: 'ls-002', name: '五智门与菩提大道', intro: '由核心门户进入朝圣步道，沿途理解五方五佛与六度智慧。', storyValue: '五智门采用五门六柱石牌坊造型，菩提大道连接入口文化区与九龙灌浴核心区。', latitude: 31.4155, longitude: 120.0937, duration: '25分钟', highlights: ['汉白玉牌坊', '六度智慧', '林荫步道'], audioScript: '穿过五智门后进入菩提大道。这里适合放慢脚步，观察门柱经文、莲花纹样与中轴线空间关系。', nextAction: '沿菩提大道前往九龙灌浴广场。', nearbySpots: ['佛足坛', '九龙灌浴'] }),
  createSpot({ id: 'ls-003', name: '九龙灌浴', intro: '以音乐、喷泉与动态群雕演绎“花开见佛”的景区标志性演艺。', storyValue: '九龙灌浴依据佛陀诞生故事打造，核心为莲花、太子佛与九龙喷水装置。', latitude: 31.4164, longitude: 120.0936, duration: '30分钟', highlights: ['动态莲花', '九龙喷水', '音乐演艺'], audioScript: '这里是九龙灌浴。演出时间会随运营调整，请先查看当日公告，并建议提前十分钟选择观赏位置。', bestVisitTime: '按当日演出公告提前到场', openTips: '演出场次会随季节与运营安排调整，请以景区当日公告为准。', nextAction: '演出结束后可继续前往降魔浮雕与祥符禅寺。', nearbySpots: ['降魔浮雕', '百子戏弥勒'] }),
  createSpot({ id: 'ls-004', name: '降魔浮雕与阿育王柱', intro: '以石雕艺术讲述佛陀成道与佛教传播历史。', storyValue: '降魔浮雕长26米、高4.6米；阿育王柱以四向狮子表达和平、包容与传播。', latitude: 31.4173, longitude: 120.0934, duration: '25分钟', highlights: ['高低浮雕层次', '四狮柱头', '佛教传播史'], audioScript: '这一段适合细看雕刻细节。可以对比佛陀的沉静与周围人物的动态，再观察阿育王柱四向狮子的象征。', nextAction: '继续前往祥符禅寺。', nearbySpots: ['九龙灌浴', '祥符禅寺'] }),
  createSpot({ id: 'ls-005', name: '百子戏弥勒', intro: '融合佛教欢喜理念与民间祈福文化的亲子互动点。', storyValue: '青铜群雕以弥勒佛与百名孩童表现欢喜、包容和家庭和睦。', latitude: 31.4177, longitude: 120.0931, duration: '15分钟', highlights: ['百子群雕', '亲子观察', '欢喜文化'], audioScript: '这里适合亲子游客一起观察。可以寻找孩童不同的动作和表情，从轻松的雕塑语言理解欢喜与包容。', nextAction: '前往祥符禅寺或灵山大佛。', nearbySpots: ['祥符禅寺', '灵山大佛'] }),
  createSpot({ id: 'ls-006', name: '祥符禅寺', intro: '灵山佛教文化的历史根基，承载唐代以来的寺院记忆。', storyValue: '祥符禅寺始建于唐贞观年间，保留千年银杏、古井与祥符禅钟等文化线索。', latitude: 31.4185, longitude: 120.0928, duration: '40分钟', highlights: ['唐风建筑', '千年银杏', '祥符禅钟'], audioScript: '进入寺院请保持安静并尊重宗教礼仪。讲解重点是寺院沿革、古银杏和禅钟所承载的历史连续性。', nextAction: '从寺院继续向灵山大佛登云道前行。', nearbySpots: ['百子戏弥勒', '灵山大佛'] }),
  createSpot({ id: 'ls-007', name: '灵山大佛', intro: '高88米的露天青铜释迦牟尼立像，是灵山圣境核心地标。', storyValue: '大佛主体79米、莲花瓣9米，总用铜量725吨；216级登云道对应108烦恼与108愿望的文化解释。', latitude: 31.4200, longitude: 120.0924, duration: '60分钟', highlights: ['88米青铜佛像', '登云道', '太湖视野'], audioScript: '这里是灵山大佛。先观察右手施无畏印、左手施与愿印，再根据体力决定是否登上平台。长辈和行动不便游客请优先选择舒适路线。', nextAction: '下行后前往佛教文化博览馆或灵山梵宫。', nearbySpots: ['佛教文化博览馆', '祥符禅寺'] }),
  createSpot({ id: 'ls-008', name: '佛教文化博览馆', intro: '位于大佛座基内的文化科普空间。', storyValue: '展陈涵盖五方五佛、佛教名山与世界佛教发展等内容，是理解景区文化体系的重要补充。', latitude: 31.4197, longitude: 120.0925, duration: '35分钟', highlights: ['佛教历史', '文化展陈', '室内休整'], audioScript: '博览馆适合在登云道之后进入，一边休整，一边补充五方五佛与佛教传播的知识。', nextAction: '随后前往灵山梵宫。', nearbySpots: ['灵山大佛', '灵山梵宫'] }),
  createSpot({ id: 'ls-009', name: '灵山梵宫', intro: '融合传统工艺、建筑艺术与数字演艺的文化殿堂。', storyValue: '梵宫是世界佛教论坛重要会址，汇集木雕、壁画、琉璃等传统艺术，并通过声光影呈现文化内容。', latitude: 31.4169, longitude: 120.0908, duration: '60分钟', highlights: ['穹顶艺术', '东阳木雕', '吉祥颂演艺'], audioScript: '进入梵宫后请留意现场拍摄规定。建议从穹顶、木雕和琉璃作品三个层次观察，演出场次以当日公告为准。', bestVisitTime: '结合当日《吉祥颂》场次安排', openTips: '演出与开放时段会动态调整，请以景区当日公告为准。', nextAction: '继续前往五印坛城。', nearbySpots: ['五印坛城', '佛教文化博览馆'] }),
  createSpot({ id: 'ls-010', name: '五印坛城', intro: '集中展示藏传佛教建筑与艺术特色的文化空间。', storyValue: '坛城以金顶红墙、曼茶罗壁画和转经廊等元素呈现藏传佛教文化。', latitude: 31.4161, longitude: 120.0898, duration: '45分钟', highlights: ['金顶红墙', '曼茶罗艺术', '转经廊'], audioScript: '参观五印坛城时，重点比较它与中轴线上汉传佛教建筑的空间和色彩差异，并遵守现场礼仪。', nextAction: '可在平台稍作休息，再返回出口。', nearbySpots: ['灵山梵宫', '曼飞龙塔'] }),
  createSpot({ id: 'ls-011', name: '天下第一掌', intro: '以灵山大佛右手为原型的祈福文化景观。', storyValue: '佛掌高11.7米、宽5.5米，以通俗互动方式表达平安祝愿。', latitude: 31.4178, longitude: 120.0941, duration: '15分钟', highlights: ['佛掌比例', '祈福体验', '合影节点'], audioScript: '这里是天下第一掌。可以观察掌纹和比例，但请避免拥挤，按照现场秩序完成参观。', nextAction: '继续前往祥符禅寺或灵山大佛。', nearbySpots: ['百子戏弥勒', '祥符禅寺'] }),
  createSpot({ id: 'ls-012', name: '曼飞龙塔', intro: '体现南传佛教建筑风格与园林融合的特色景观。', storyValue: '曼飞龙塔以傣族佛教建筑语言丰富了灵山多元佛教文化表达。', latitude: 31.4158, longitude: 120.0905, duration: '20分钟', highlights: ['南传建筑', '园林景观', '多元文化'], audioScript: '曼飞龙塔适合从建筑轮廓、色彩和园林关系三个方面观察，理解灵山对不同佛教艺术传统的呈现。', nextAction: '可前往五印坛城或出口服务区。', nearbySpots: ['五印坛城', '灵山梵宫'] })
]

const routes = [
  { id: 'ls-route-classic', villageId: village.id, name: '灵山经典必游线', fitFor: '首次到访游客', duration: '约5小时', core: '串联动态演艺、千年古刹、大佛、梵宫与坛城塔群，完整建立灵山文化认知。', gains: ['核心地标', '动态演艺', '文化艺术'], stages: ['九龙灌浴', '祥符禅寺', '灵山大佛', '灵山梵宫', '五印坛城', '曼飞龙塔'], moments: [{ spotId: 'ls-003', title: '观看九龙灌浴', duration: '30分钟' }, { spotId: 'ls-006', title: '走进千年古刹', duration: '40分钟' }, { spotId: 'ls-007', title: '参观灵山大佛', duration: '60分钟' }, { spotId: 'ls-009', title: '欣赏梵宫艺术', duration: '60分钟' }, { spotId: 'ls-010', title: '游览五印坛城', duration: '45分钟' }, { spotId: 'ls-012', title: '观赏曼飞龙塔', duration: '20分钟' }] },
  { id: 'ls-route-culture', villageId: village.id, name: '历史文化深度线', fitFor: '历史与建筑爱好者', duration: '6小时', core: '沿中轴线理解佛教历史、造像艺术与多元建筑体系。', gains: ['历史脉络', '建筑比较', '知识问答'], stages: ['大照壁与五智门', '祥符禅寺与灵山大佛', '佛教文化博览馆', '梵宫与五印坛城', '多元建筑景观'], moments: [{ spotId: 'ls-001', title: '从大照壁开启文化序章', duration: '15分钟' }, { spotId: 'ls-002', title: '穿过五智门沿菩提大道前行', duration: '25分钟' }, { spotId: 'ls-004', title: '理解成道与传播故事', duration: '25分钟' }, { spotId: 'ls-011', title: '观察天下第一掌造型', duration: '15分钟' }, { spotId: 'ls-006', title: '走进祥符禅寺了解寺院历史', duration: '40分钟' }, { spotId: 'ls-007', title: '近距离观察灵山大佛造像艺术', duration: '60分钟' }, { spotId: 'ls-008', title: '在佛教文化博览馆补充文化知识', duration: '35分钟' }, { spotId: 'ls-009', title: '欣赏梵宫当代佛教艺术', duration: '60分钟' }, { spotId: 'ls-010', title: '在五印坛城比较多元文化', duration: '45分钟' }, { spotId: 'ls-012', title: '从曼飞龙塔观察南传建筑风格', duration: '20分钟' }] },
  { id: 'ls-route-family', villageId: village.id, name: '亲子轻松互动线', fitFor: '亲子家庭与长辈', duration: '3小时', core: '减少长距离往返，以动态演艺、互动雕塑与室内艺术为主。', gains: ['轻松步行', '亲子观察', '服务优先'], stages: ['九龙灌浴', '百子戏弥勒', '梵宫', '五印坛城'], moments: [{ spotId: 'ls-003', title: '观看动态演艺', duration: '30分钟' }, { spotId: 'ls-005', title: '寻找百子姿态', duration: '20分钟' }, { spotId: 'ls-009', title: '发现色彩与工艺', duration: '50分钟' }, { spotId: 'ls-010', title: '体验多元文化', duration: '35分钟' }] }
]

const services = [
  { id: 'ls-service-center', villageId: village.id, villageName: village.name, name: '景区游客服务', type: '游客中心', icon: '问', coverImage: `${placePhotoBase}/service-center.jpg`, address: '灵山圣境入口服务区域', distance: '入口区域', hours: '以景区当日公告为准', tip: '建议入园后先确认演出时间、无障碍路线和观光车安排。', routeHint: '作为行程规划、失物与应急咨询入口。', verificationStatus: 'official_confirmation_required' },
  { id: 'ls-service-transport', villageId: village.id, villageName: village.name, name: '景区观光车', type: '休息区', icon: '车', coverImage: `${placePhotoBase}/service-shuttle.jpg`, address: '以景区现场站点为准', distance: '园区内', hours: '以景区当日公告为准', tip: '票价、运行时段及停靠站点请以现场服务信息为准。', routeHint: '长辈、亲子和体力有限游客可优先咨询。', verificationStatus: 'official_confirmation_required' },
  { id: 'ls-service-toilet', villageId: village.id, villageName: village.name, name: '卫生间与无障碍服务', type: '卫生间', icon: '卫', coverImage: `${placePhotoBase}/service-accessible.jpg`, address: '以景区导览图和现场指引为准', distance: '多点分布', hours: '随景区开放', tip: '小景可结合当前位置提示附近服务方向，具体位置以现场指引为准。', routeHint: '进入长距离路线前先确认服务点。', verificationStatus: 'official_confirmation_required' },
  { id: 'ls-service-food', villageId: village.id, villageName: village.name, name: '素食与餐饮服务', type: '餐饮', icon: '食', coverImage: `${placePhotoBase}/service-dining.jpg`, address: '梵宫及景区服务区域', distance: '园区内', hours: '以餐厅当日营业为准', tip: '可选择素斋、素面与简餐，价格和供应情况以现场为准。', routeHint: '深度路线建议预留用餐时间。', verificationStatus: 'official_confirmation_required' }
]

const taskPackages = [
  { id: 'ls-package-visitor', villageId: village.id, name: '经典文化导览', fitFor: '普通游客', value: '理解核心文化', difficulty: 'easy', tasks: [{ id: 'ls-v-1', name: '记录一处最震撼的景观', triggerSpot: 'ls-003', description: '观看九龙灌浴后记录动态演艺中的一个文化符号', difficulty: 'easy', stamp: 'lingshan-show' }, { id: 'ls-v-2', name: '识别大佛手印', triggerSpot: 'ls-007', description: '观察施无畏印与施与愿印的形态和含义', difficulty: 'easy', stamp: 'lingshan-buddha' }] },
  { id: 'ls-package-study', villageId: village.id, name: '多模态文化研学', fitFor: '学生与实践团队', value: '观察、比较与表达', difficulty: 'medium', tasks: [{ id: 'ls-s-1', name: '比较两类建筑艺术', triggerSpot: 'ls-010', description: '比较梵宫与五印坛城的空间、色彩和艺术语言', difficulty: 'medium', stamp: 'lingshan-architecture' }, { id: 'ls-s-2', name: '形成一分钟讲解', triggerSpot: 'ls-009', description: '从木雕、壁画或琉璃中选择一项形成讲解稿', difficulty: 'hard', stamp: 'lingshan-report' }] },
  { id: 'ls-package-senior', villageId: village.id, name: '长辈舒适慢游', fitFor: '长辈与体力有限游客', value: '少走、慢听、服务优先', difficulty: 'easy', tasks: [{ id: 'ls-e-1', name: '确认演出与观光车', triggerSpot: 'ls-003', description: '先确认当日演出和观光车信息，再安排路线', difficulty: 'easy', stamp: 'lingshan-care' }, { id: 'ls-e-2', name: '完成室内艺术参观', triggerSpot: 'ls-009', description: '选择一处室内艺术作品慢慢欣赏', difficulty: 'easy', stamp: 'lingshan-art' }] }
]

const serviceHub = services.map((service) => ({ id: service.id, name: service.name, type: service.type, address: service.address, tips: [service.tip, service.routeHint], latitude: service.latitude, longitude: service.longitude, linkUrl: '' }))

const serviceModules = [
  { id: 'ls-module-show', title: '演出提醒', subtitle: '九龙灌浴 / 吉祥颂', ask: '请根据资料和当日公告提醒我灵山圣境的演出安排与提前到场时间。', targetSpotId: 'ls-003' },
  { id: 'ls-module-transport', title: '少走路线', subtitle: '观光车 / 长辈友好', ask: '请为我安排少走路、休息点优先的灵山圣境路线。', targetSpotId: 'ls-007' },
  { id: 'ls-module-service', title: '便民服务', subtitle: '卫生间 / 休息 / 问询', ask: '请结合我的位置说明最近的游客服务、卫生间和休息方向。', targetSpotId: 'ls-001' },
  { id: 'ls-module-food', title: '餐饮建议', subtitle: '素食 / 用餐时段', ask: '请根据真实来源说明灵山圣境的用餐选择，价格和营业状态以现场为准。', targetSpotId: 'ls-009' }
]

module.exports = { village, spots, routes, services, taskPackages, serviceHub, serviceModules, sourceTitle, sourceNote, audioBase, spotAudioMap, publicProfileData }
