const cloud = require('../../cloud.cjs')
const { createNoticeService } = require('./lib/notice-service')
const { createCloudRepository } = require('./lib/cloud-repository')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const scenicAreaId = 'wuxi-lingshan-scenic-area'
const entities = Array.from({ length: 12 }, (_, index) => `ls-${String(index + 1).padStart(3, '0')}`)
const service = createNoticeService({
  repository: createCloudRepository(cloud.database(), scenicAreaId), entities, scenicAreaId,
  adminOpenids: String(process.env.ADMIN_OPENIDS || '').split(',').map((value) => value.trim()).filter(Boolean),
  enabled: process.env.NOTICE_RESEARCH_ENABLED === 'true'
})
exports.main = async (event = {}) => {
  try {
    const context = cloud.getWXContext()
    return await service.handle(event, { openid: context.OPENID })
  } catch (error) {
    const code = /^[A-Z][A-Z0-9_]+$/.test(error.message) ? error.message : 'NOTICE_SERVICE_UNAVAILABLE'
    return { success: false, error: code }
  }
}
