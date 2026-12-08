class KnowledgeGraph {
  constructor() {
    this.nodes = []
    this.edges = []
    this.indexes = {}
  }

  loadFromVillage(villageId) {
    const { getVillageSpots } = require('./village-registry')
    const spots = getVillageSpots(villageId)

    this.nodes = spots.map(spot => ({
      id: spot.id,
      type: 'spot',
      name: spot.name,
      category: spot.type || 'scenic',
      latitude: spot.latitude,
      longitude: spot.longitude,
      properties: {
        intro: spot.intro,
        storyValue: spot.storyValue,
        highlights: spot.highlights || [],
        relatedFigures: spot.relatedFigures || [],
        relatedSpots: spot.relatedSpots || []
      }
    }))

    this.buildEdges()
    this.buildIndexes()
  }

  buildEdges() {
    this.edges = []

    this.nodes.forEach(node => {
      const relatedSpots = node.properties.relatedSpots || []
      
      relatedSpots.forEach(relatedId => {
        const targetNode = this.nodes.find(n => n.id === relatedId)
        if (targetNode && !this.hasEdge(node.id, relatedId)) {
          this.edges.push({
            from: node.id,
            to: relatedId,
            type: 'related',
            label: '相关联'
          })
        }
      })

      const relatedFigures = node.properties.relatedFigures || []
      relatedFigures.forEach(figureName => {
        this.edges.push({
          from: node.id,
          to: `figure-${figureName}`,
          type: 'associated',
          label: '关联人物'
        })
      })
    })

    this.addProximityEdges()
  }

  hasEdge(from, to) {
    return this.edges.some(e => 
      (e.from === from && e.to === to) || 
      (e.from === to && e.to === from)
    )
  }

  addProximityEdges() {
    const threshold = 500

    for (let i = 0; i < this.nodes.length; i++) {
      for (let j = i + 1; j < this.nodes.length; j++) {
        const dist = this.calculateDistance(
          this.nodes[i].latitude, this.nodes[i].longitude,
          this.nodes[j].latitude, this.nodes[j].longitude
        )

        if (dist < threshold && !this.hasEdge(this.nodes[i].id, this.nodes[j].id)) {
          this.edges.push({
            from: this.nodes[i].id,
            to: this.nodes[j].id,
            type: 'nearby',
            label: '附近',
            distance: Math.round(dist)
          })
        }
      }
    }
  }

  calculateDistance(lat1, lng1, lat2, lng2) {
    const R = 6371000
    const dLat = (lat2 - lat1) * Math.PI / 180
    const dLng = (lng2 - lng1) * Math.PI / 180
    const a = 
      Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) *
      Math.sin(dLng / 2) * Math.sin(dLng / 2)
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))
    return R * c
  }

  buildIndexes() {
    this.indexes.byId = new Map()
    this.indexes.byCategory = new Map()

    this.nodes.forEach(node => {
      this.indexes.byId.set(node.id, node)
      
      if (!this.indexes.byCategory.has(node.category)) {
        this.indexes.byCategory.set(node.category, [])
      }
      this.indexes.byCategory.get(node.category).push(node)
    })
  }

  addCultureNodes(cultureCards) {
    cultureCards.forEach((card, index) => {
      const node = {
        id: `culture-${index}`,
        type: 'culture',
        name: card.title || card.name,
        category: 'culture',
        properties: {
          description: card.desc,
          type: card.type,
          relatedSpots: card.relatedSpots || []
        }
      }
      this.nodes.push(node)
      
      card.relatedSpots?.forEach(spotId => {
        if (!this.hasEdge(node.id, spotId)) {
          this.edges.push({
            from: node.id,
            to: spotId,
            type: 'culture-link',
            label: '文化关联'
          })
        }
      })
    })
    
    this.buildIndexes()
  }

  addFigureNodes(figures) {
    figures.forEach((figure, index) => {
      const node = {
        id: `figure-${figure.name}`,
        type: 'figure',
        name: figure.name,
        category: 'figure',
        properties: {
          description: figure.desc,
          era: figure.era,
          achievement: figure.achievement,
          relatedSpots: figure.relatedSpots || []
        }
      }
      this.nodes.push(node)
      
      figure.relatedSpots?.forEach(spotId => {
        if (!this.hasEdge(node.id, spotId)) {
          this.edges.push({
            from: node.id,
            to: spotId,
            type: 'figure-link',
            label: '关联人物'
          })
        }
      })
    })
    
    this.buildIndexes()
  }

  getNodeById(nodeId) {
    return this.indexes.byId.get(nodeId)
  }

  getNodesByCategory(category) {
    return this.indexes.byCategory.get(category) || []
  }

  getNeighbors(nodeId, maxDepth = 2) {
    const visited = new Set([nodeId])
    const neighbors = []
    const queue = [{ nodeId, depth: 0 }]

    while (queue.length > 0) {
      const { nodeId: currentId, depth } = queue.shift()
      
      this.edges.forEach(edge => {
        let neighborId = null
        
        if (edge.from === currentId) {
          neighborId = edge.to
        } else if (edge.to === currentId) {
          neighborId = edge.from
        }

        if (neighborId && !visited.has(neighborId) && depth < maxDepth) {
          visited.add(neighborId)
          const neighborNode = this.getNodeById(neighborId)
          
          if (neighborNode) {
            neighbors.push({
              node: neighborNode,
              edge: edge,
              depth: depth + 1
            })
          }
          
          queue.push({ nodeId: neighborId, depth: depth + 1 })
        }
      })
    }

    return neighbors.sort((a, b) => a.depth - b.depth)
  }

  queryRelatedSpots(spotId) {
    const neighbors = this.getNeighbors(spotId, 1)
    return neighbors
      .filter(n => n.node.type === 'spot')
      .map(n => ({
        spot: n.node,
        relation: n.edge.label,
        distance: n.edge.distance
      }))
  }

  queryCulturalContext(spotId) {
    const neighbors = this.getNeighbors(spotId, 2)
    
    const cultures = neighbors
      .filter(n => n.node.type === 'culture')
      .map(n => n.node)
    
    const figures = neighbors
      .filter(n => n.node.type === 'figure')
      .map(n => n.node)
    
    return { cultures, figures }
  }

  findOldestBuilding() {
    const spots = this.getNodesByCategory('scenic').filter(n => n.properties.storyValue)
    
    if (spots.length === 0) return null
    
    return spots.reduce((oldest, spot) => {
      const yearMatch = spot.properties.storyValue.match(/(\d{4})年/)
      const year = yearMatch ? parseInt(yearMatch[1]) : Infinity
      const oldestYearMatch = oldest.properties.storyValue.match(/(\d{4})年/)
      const oldestYear = oldestYearMatch ? parseInt(oldestYearMatch[1]) : Infinity
      
      return year < oldestYear ? spot : oldest
    })
  }

  findMostCulturallySignificant() {
    const spots = this.getNodesByCategory('scenic')
    
    return spots.map(spot => {
      const cultureEdges = this.edges.filter(e => 
        (e.from === spot.id || e.to === spot.id) && 
        (e.type === 'culture-link' || e.type === 'figure-link')
      )
      return { spot, score: cultureEdges.length }
    }).sort((a, b) => b.score - a.score)[0]?.spot || null
  }

  generateChronologicalRoute() {
    const spots = this.getNodesByCategory('scenic').map(spot => {
      const yearMatch = spot.properties.storyValue?.match(/(\d{4})年/)
      return {
        ...spot,
        year: yearMatch ? parseInt(yearMatch[1]) : null
      }
    }).filter(s => s.year !== null)
    
    return spots.sort((a, b) => a.year - b.year)
  }

  answerQuestion(question, currentSpotId = null) {
    const lowerQuestion = String(question || '').toLowerCase()
    
    if (lowerQuestion.includes('最古老') || lowerQuestion.includes('最早')) {
      const oldest = this.findOldestBuilding()
      if (oldest) {
        return `当前知识库中可追溯时间最早的点位是${oldest.name}。${oldest.properties.storyValue || ''}`
      }
      return '暂时无法确定最古老的建筑。'
    }

    const mentionedSpot = this.nodes
      .filter(node => node.type === 'spot' && node.name)
      .sort((left, right) => right.name.length - left.name.length)
      .find(node => lowerQuestion.includes(node.name.toLowerCase()))

    if (mentionedSpot) {
      const { intro = '', storyValue = '', highlights = [] } = mentionedSpot.properties || {}
      const highlightsText = highlights.filter(Boolean).join('、')

      if (lowerQuestion.includes('看点') || lowerQuestion.includes('值得看') || lowerQuestion.includes('看什么')) {
        const focus = highlightsText ? `主要看点有${highlightsText}。` : ''
        return `${mentionedSpot.name}：${focus}${intro || storyValue}`
      }

      if (lowerQuestion.includes('历史') || lowerQuestion.includes('来历') || lowerQuestion.includes('故事')) {
        return `${mentionedSpot.name}：${storyValue || intro}`
      }

      if (lowerQuestion.includes('介绍') || lowerQuestion.includes('是什么') || lowerQuestion.includes('什么地方')) {
        return `${mentionedSpot.name}：${intro}${storyValue && storyValue !== intro ? storyValue : ''}`
      }

      return `${mentionedSpot.name}：${intro}${storyValue && storyValue !== intro ? storyValue : ''}`
    }

    if (lowerQuestion.includes('文化') || lowerQuestion.includes('历史')) {
      const significant = this.findMostCulturallySignificant()
      if (significant) {
        const context = this.queryCulturalContext(significant.id)
        const cultures = context.cultures.map(c => c.name).join('、')
        return `${significant.name}是当前景区文化信息较丰富的点位之一，关联${cultures || '历史与艺术'}等内容。`
      }
      return '当前景区知识库包含历史、建筑、艺术和游览服务等内容。'
    }

    if (lowerQuestion.includes('附近') || lowerQuestion.includes('周边')) {
      if (!currentSpotId) {
        return '请先告诉我你现在所在的位置。'
      }
      const related = this.queryRelatedSpots(currentSpotId)
      if (related.length > 0) {
        const names = related.map(r => r.spot.name).join('、')
        return `附近有${names}等点位。`
      }
      return '附近没有其他点位。'
    }

    if (lowerQuestion.includes('路线') || lowerQuestion.includes('顺序')) {
      const route = this.generateChronologicalRoute()
      if (route.length > 0) {
        const names = route.map(r => r.name).join(' → ')
        return `按年代顺序游览：${names}`
      }
      return '无法生成年代顺序路线。'
    }

    return null
  }
}

module.exports = KnowledgeGraph
