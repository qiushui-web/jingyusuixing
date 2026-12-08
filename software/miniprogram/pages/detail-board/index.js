const {
  getEnabledVillages,
  getDefaultVillage,
  getVillageSpots,
  getVillageStoryLines,
  getVillageTaskPackages,
  getMemoryAssets
} = require('../../utils/village-registry')

const villages = getEnabledVillages()
const defaultVillage = getDefaultVillage() || villages[0]
const defaultVillageGallery = defaultVillage ? defaultVillage.gallery || [] : []
const storyLines = defaultVillage ? getVillageStoryLines(defaultVillage.id) : []
const taskPackages = defaultVillage ? getVillageTaskPackages(defaultVillage.id) : []
const memoryAssets = getMemoryAssets()

const routeSpotMap = {
  'ls-route-classic': ['ls-003', 'ls-006', 'ls-007', 'ls-009', 'ls-010', 'ls-012'],
  'ls-route-culture': ['ls-001', 'ls-004', 'ls-006', 'ls-007', 'ls-009', 'ls-010'],
  'ls-route-family': ['ls-003', 'ls-005', 'ls-009', 'ls-010']
}

const defaultSpots = defaultVillage ? getVillageSpots(defaultVillage.id) : []

const archiveGalleryMap = {
  'memory-1': [defaultVillageGallery[0], defaultVillageGallery[2], defaultSpots[0] && defaultSpots[0].coverImage].filter(Boolean),
  'memory-2': [defaultVillageGallery[1], defaultSpots[1] && defaultSpots[1].coverImage, defaultSpots[2] && defaultSpots[2].coverImage].filter(Boolean),
  'memory-3': [defaultVillageGallery[2], defaultSpots[3] && defaultSpots[3].coverImage, defaultSpots[4] && defaultSpots[4].coverImage].filter(Boolean)
}

Page({
  data: {
    type: '',
    title: '',
    subtitle: '',
    desc: '',
    tags: [],
    items: [],
    gallery: [],
    relatedSpots: []
  },
  onLoad(options) {
    const { type, id } = options
    if (type === 'route') {
      const current = storyLines.find((item) => item.id === id) || storyLines[0]
      const relatedSpots = (routeSpotMap[current.id] || []).map((spotId) => defaultSpots.find((spot) => spot.id === spotId)).filter(Boolean)
      this.setData({
        type,
        title: current.name,
        subtitle: `${current.fitFor} · ${current.duration}`,
        desc: current.core,
        tags: current.gains,
        items: current.gains.map((item, index) => ({
          id: `${current.id}-${index}`,
          title: item,
          desc: index === 0 ? '适合作为路线第一目标' : '可作为过程成果或观察项'
        })),
        gallery: relatedSpots.map((item) => item.coverImage),
        relatedSpots
      })
      wx.setNavigationBarTitle({ title: '路线详情' })
      return
    }

    if (type === 'task') {
      const current = taskPackages.find((item) => item.id === id) || taskPackages[0]
      this.setData({
        type,
        title: current.name,
        subtitle: `${current.fitFor} · ${current.trigger}`,
        desc: current.value,
        tags: [current.fitFor, '任务包'],
        items: current.tasks.map((item, index) => ({
          id: `${current.id}-${index}`,
          title: item,
          desc: '建议在导览过程中完成观察，并到任务页更新进度。'
        })),
        gallery: defaultVillageGallery.length ? defaultVillageGallery.slice(0, 3) : relatedSpots.map((item) => item.coverImage),
        relatedSpots: []
      })
      wx.setNavigationBarTitle({ title: '任务详情' })
      return
    }

    const current = memoryAssets.find((item) => item.id === id) || memoryAssets[0]
    this.setData({
      type: 'archive',
      title: current.title,
      subtitle: current.type,
      desc: current.desc,
      tags: ['数字记忆', '长期沉淀'],
      items: [
        { id: `${current.id}-1`, title: '内容范围', desc: '景区沿革、文化人物、影像与游览故事。' },
        { id: `${current.id}-2`, title: '继续了解', desc: '可从景点介绍、导览路线和景区故事中继续浏览。' },
        { id: `${current.id}-3`, title: '适合什么时候看', desc: '游览前了解背景，或途中补充文化故事。' }
      ],
      gallery: archiveGalleryMap[current.id] || (defaultVillageGallery[0] ? [defaultVillageGallery[0]] : []),
      relatedSpots: []
    })
    wx.setNavigationBarTitle({ title: '档案详情' })
  },
  previewImage(event) {
    const { image } = event.currentTarget.dataset
    wx.previewImage({
      current: image,
      urls: this.data.gallery
    })
  },
  openSpot(event) {
    const { id } = event.currentTarget.dataset
    wx.navigateTo({
      url: `/pages/scenic-detail/index?id=${id}`
    })
  }
})
