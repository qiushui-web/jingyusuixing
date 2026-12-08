Component({
  properties: {
    trail: {
      type: String,
      value: ''
    },
    title: {
      type: String,
      value: ''
    },
    desc: {
      type: String,
      value: ''
    }
  },
  methods: {
    goBack() {
      const pages = getCurrentPages()
      if (pages.length > 1) {
        wx.navigateBack({ delta: 1, fail: () => wx.switchTab({ url: '/pages/index/index' }) })
        return
      }
      wx.switchTab({ url: '/pages/index/index' })
    },
    goHome() {
      wx.switchTab({ url: '/pages/index/index' })
    }
  }
})
