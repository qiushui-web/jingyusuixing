module.exports = {
  schemaVersion: 1,
  subject: '无锡灵山胜境',
  collectedAt: '2026-11-25',
  sources: [{
    id: 'lingshan-official-scenic-profile',
    title: '灵山集团官网：灵山胜境',
    url: 'https://www.chinalingshan.com/member/scenic/1',
    publisher: '灵山集团',
    accessedAt: '2026-11-25',
    fields: ['景区简介', '始建与开园时间', '官方页面列出的景点名称'],
    limitations: '页面未提供景点坐标、实时开放状态、票价、演出场次或逐点位详细介绍。'
  }],
  profile: {
    description: '坐落于太湖之滨，融合湖光山色、历史文化、建筑景观与艺术体验。',
    foundedYear: 1994,
    openedAt: '1997年11月',
    officialAttractions: ['九龙灌浴', '灵山大照壁', '五明桥', '佛足坛', '五智门', '菩提大道', '降魔浮雕', '阿育王柱', '灵山梵宫', '五印坛城', '曼飞龙塔'],
    sourceId: 'lingshan-official-scenic-profile'
  }
}
