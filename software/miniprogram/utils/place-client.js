const { cloud: weChatCloud } = require('./finclip-platform')
function callDiscover(data) {
  return new Promise((resolve, reject) => {
    if (!weChatCloud || typeof weChatCloud.callFunction !== 'function') {
      reject(new Error('cloud_unavailable'))
      return
    }
    weChatCloud.callFunction({
      name: 'discover',
      data,
      success: (result) => resolve((result && result.result) || {}),
      fail: reject
    })
  })
}

function getCloudPlaceDetail(placeId) {
  return callDiscover({ action: 'detail', itemId: placeId })
}

function getPlaceReviews(placeId) {
  return callDiscover({ action: 'placeDetail', itemId: placeId })
}

function submitPlaceReview(data) {
  return callDiscover({ action: 'submitReview', ...data })
}

module.exports = { getCloudPlaceDetail, getPlaceReviews, submitPlaceReview }
