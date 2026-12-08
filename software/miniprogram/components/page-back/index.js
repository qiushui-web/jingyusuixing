const { safeBack } = require('../../utils/navigation')

Component({
  methods: {
    goBack() {
      safeBack('/pages/index/index')
    }
  }
})
