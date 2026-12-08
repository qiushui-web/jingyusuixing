const primaryLandmarks = new Set(['灵山大佛', '九龙灌浴', '灵山梵宫', '五印坛城'])
const landmarkPhotos = {
  '灵山大佛': { image: '/assets/photos/places/spot-lingshan-buddha.jpg', placement: 'left' },
  '九龙灌浴': { image: '/assets/photos/lingshan/jiulong-bathing.jpg', placement: 'lower-left' },
  '灵山梵宫': { image: '/assets/photos/lingshan/fangong-dome.jpg', placement: 'right' },
  '五印坛城': { image: '/assets/photos/lingshan/wuyin-tan-city.jpg', placement: 'lower-right' }
}

function projectMarkers(markers = [], overview = false) {
  const locations = markers.filter(({ latitude, longitude }) =>
    Number.isFinite(latitude) && Number.isFinite(longitude))
  if (!locations.length) return []
  const latitudes = locations.map((point) => point.latitude)
  const longitudes = locations.map((point) => point.longitude)
  const north = Math.max(...latitudes)
  const west = Math.min(...longitudes)
  const height = north - Math.min(...latitudes)
  const width = Math.max(...longitudes) - west
  return locations.map((marker) => {
    const label = String(marker.title || marker.callout && marker.callout.content || '景区点位').split('\n')[0]
    return {
      id: marker.id,
      iconPath: marker.iconPath,
      label,
      routeIndex: Number(marker.routeIndex) || 0,
      showLabel: primaryLandmarks.has(label),
      landmark: overview ? landmarkPhotos[label] || null : null,
      isCurrent: overview && label === '当前位置',
      x: width ? 11 + ((marker.longitude - west) / width) * 78 : 50,
      y: height ? 15 + ((north - marker.latitude) / height) * 70 : 50
    }
  })
}

function buildRouteSegments(pins = [], width = 0, height = 0) {
  if (!width || !height) return []
  const routePins = pins.filter((pin) => pin.routeIndex > 0).sort((left, right) => left.routeIndex - right.routeIndex)
  return routePins.slice(1).map((pin, index) => {
    const previous = routePins[index]
    const x = previous.x / 100 * width
    const y = previous.y / 100 * height
    const nextX = pin.x / 100 * width
    const nextY = pin.y / 100 * height
    const length = Math.hypot(nextX - x, nextY - y)
    const angle = Math.atan2(nextY - y, nextX - x) * 180 / Math.PI
    return {
      id: `${previous.id}-${pin.id}`,
      style: `left:${x}px;top:${y}px;width:${length}px;transform:rotate(${angle}deg)`
    }
  })
}

Component({
  properties: {
    markers: {
      type: Array,
      value: [],
      observer(markers) { this.updateMapLayers(markers, this.data?.overview) }
    },
    overview: {
      type: Boolean,
      value: false,
      observer(overview) { this.updateMapLayers(this.data.markers, overview) }
    }
  },
  data: { pins: [], routeSegments: [] },
  lifetimes: {
    ready() {
      if (typeof wx.createSelectorQuery !== 'function') return
      wx.createSelectorQuery().in(this).select('.schematic-plot').boundingClientRect((rect) => {
        if (!rect) return
        this.plotSize = { width: rect.width, height: rect.height }
        this.setData({ routeSegments: buildRouteSegments(this.data.pins, rect.width, rect.height) })
      }).exec()
    }
  },
  methods: {
    updateMapLayers(markers, overview) {
      const pins = projectMarkers(markers, overview)
      this.setData({ pins, routeSegments: buildRouteSegments(pins, this.plotSize?.width, this.plotSize?.height) })
    },
    selectMarker(event) {
      this.triggerEvent('markertap', { markerId: Number(event.currentTarget.dataset.id) })
    }
  }
})
