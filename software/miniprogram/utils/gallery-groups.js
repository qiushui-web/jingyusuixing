function uniqueImages(images = []) {
  return Array.from(new Set((images || []).filter(Boolean)))
}

function pickGroupImages(list = [], count = 3) {
  return uniqueImages(list).slice(0, count)
}

function buildSpotGalleryGroups(spot) {
  if (!spot) return []
  const cover = spot.coverImage
  const gallery = uniqueImages([cover].concat(spot.gallery || []))
  const detailImages = uniqueImages((spot.gallery || []).slice(0, 2))
  const atmosphereImages = uniqueImages((spot.gallery || []).slice(1).concat(spot.videoPoster || []))
  const presentationImages = uniqueImages([cover, (spot.gallery || [])[0], (spot.gallery || []).slice(-1)[0]])
  return [
    {
      id: 'main',
      title: `${spot.name}主景`,
      desc: '适合先建立点位印象的主景画面',
      images: pickGroupImages(gallery.length ? gallery : [cover], 2)
    },
    {
      id: 'detail',
      title: '建筑细节',
      desc: '适合观察建筑构件、造型层次与艺术细部',
      images: pickGroupImages(detailImages.length ? detailImages : gallery, 2)
    },
    {
      id: 'atmosphere',
      title: '环境氛围',
      desc: '适合表现景观、空间与现场游览氛围',
      images: pickGroupImages(atmosphereImages.length ? atmosphereImages : gallery.slice(-2), 2)
    },
    {
      id: 'presentation',
      title: '代表画面',
      desc: '适合放进路线页、讲解联动的代表画面',
      images: pickGroupImages(presentationImages.length ? presentationImages : [cover], 3)
    }
  ].filter((item) => item.images && item.images.length)
}

function buildVillageGalleryGroups(village, spots = []) {
  const spotList = spots || []
  const mainImages = [village && village.coverImage]
    .concat(spotList.slice(0, 3).map((item) => item.coverImage))
  const detailImages = spotList
    .filter((item) => /大院|文昌阁|牌坊|戏楼/.test(item.name))
    .flatMap((item) => item.gallery || [item.coverImage])
  const atmosphereImages = spotList
    .filter((item) => /河沿街|老街|非遗|花会|花灯/.test(item.name))
    .flatMap((item) => item.gallery || [item.coverImage])
  const presentationImages = [village && village.coverImage]
    .concat(spotList.map((item) => item.coverImage))
    .concat(spotList.map((item) => item.videoPoster))
  return [
    {
      id: 'main',
      title: '主景',
      desc: `先建立${(village && village.name) || '当前景区'}整体印象的代表画面`,
      images: pickGroupImages(mainImages, 3)
    },
    {
      id: 'detail',
      title: '建筑细节',
      desc: '重点观察核心建筑、构件与空间层次',
      images: pickGroupImages(detailImages, 4)
    },
    {
      id: 'atmosphere',
      title: '环境氛围',
      desc: '表现景观、人流与文化活动氛围',
      images: pickGroupImages(atmosphereImages, 4)
    },
    {
      id: 'presentation',
      title: '代表画面',
      desc: '适合路线展示、点位联动和数字人导览',
      images: pickGroupImages(presentationImages, 4)
    }
  ].filter((item) => item.images && item.images.length)
}

function buildRouteGalleryGroups(route, spots = [], village = null) {
  const routeName = route && route.name ? route.name : '当前路线'
  const spotList = spots || []
  const mainImages = [village && village.coverImage].concat(spotList.slice(0, 3).map((item) => item.coverImage))
  const detailImages = spotList
    .filter((item) => /大院|文昌阁|牌坊|戏楼|博物馆/.test(item.name))
    .flatMap((item) => item.gallery || [item.coverImage])
  const atmosphereImages = spotList
    .filter((item) => /河沿街|老街|非遗|花会|花灯/.test(item.name))
    .flatMap((item) => item.gallery || [item.coverImage])
  const presentationImages = [village && village.coverImage]
    .concat(spotList.map((item) => item.coverImage))
    .concat(spotList.map((item) => item.videoPoster))
  return [
    {
      id: 'main',
      title: `${routeName}主景`,
      desc: '适合放在路线页顶部，先把路线气质立住',
      images: pickGroupImages(mainImages, 3)
    },
    {
      id: 'detail',
      title: '建筑细节',
      desc: '集中展示路线核心点位与建筑细部',
      images: pickGroupImages(detailImages, 4)
    },
    {
      id: 'atmosphere',
      title: '环境氛围',
      desc: '用景观、文化和人流画面补充路线现场感',
      images: pickGroupImages(atmosphereImages, 4)
    },
    {
      id: 'presentation',
      title: '代表画面',
      desc: '适合配地图、任务包和数字人联动展示',
      images: pickGroupImages(presentationImages, 4)
    }
  ].filter((item) => item.images && item.images.length)
}

function flattenGalleryGroups(groups = []) {
  return uniqueImages((groups || []).flatMap((item) => item.images || []))
}

module.exports = {
  buildSpotGalleryGroups,
  buildRouteGalleryGroups,
  flattenGalleryGroups
}
