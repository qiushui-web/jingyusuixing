// 景区地图的内容定义集中在这里；坐标来源未完成现场核验时必须保留状态。
const manifests = {
  'wuxi-lingshan-scenic-area': {
    areas: [
      { id: 'entrance-culture', name: '入口文化区', category: 'culture', polygon: [[120.09395, 31.41435], [120.09505, 31.41435], [120.09475, 31.41575], [120.09335, 31.4156], [120.09395, 31.41435]] },
      { id: 'central-axis', name: '中轴礼佛区', category: 'attraction', polygon: [[120.0927, 31.41535], [120.09405, 31.41575], [120.09375, 31.41875], [120.09215, 31.41905], [120.0927, 31.41535]] },
      { id: 'buddha-platform', name: '大佛文化区', category: 'culture', polygon: [[120.09165, 31.41865], [120.0932, 31.4190], [120.0932, 31.42055], [120.09185, 31.42055], [120.09165, 31.41865]] },
      { id: 'fan-palace-altar-city', name: '梵宫与坛城', category: 'culture', polygon: [[120.08945, 31.41555], [120.09145, 31.41615], [120.09105, 31.41755], [120.08925, 31.41705], [120.08945, 31.41555]] }
    ]
  }
}

function getScenicMapManifest(id) {
  return manifests[id] || { areas: [] }
}

module.exports = { getScenicMapManifest }
