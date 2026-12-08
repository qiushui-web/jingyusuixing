const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { test } = require('node:test')

const projectRoot = path.resolve(__dirname, '../..')
const sourceTrees = ['software/miniprogram', 'apps/miniapp']

test('both mini-programs use the same visitor portrait on profile and chat', () => {
  const assets = sourceTrees.map(tree => fs.readFileSync(path.join(projectRoot, tree, 'assets/images/profile/visitor-default.jpg')))
  assert.deepEqual(assets[0], assets[1])

  for (const tree of sourceTrees) {
    const root = path.join(projectRoot, tree)
    const profile = fs.readFileSync(path.join(root, 'pages/profile/index.wxml'), 'utf8')
    const chat = fs.readFileSync(path.join(root, 'pages/ai-assistant/index.wxml'), 'utf8')
    assert.match(profile, /class="avatar" src="\/assets\/images\/profile\/visitor-default\.jpg"/)
    assert.doesNotMatch(profile, /<view class="avatar">我<\/view>/)
    assert.match(chat, /class="message-user-avatar" src="\/assets\/images\/profile\/visitor-default\.jpg"/)
    assert.doesNotMatch(chat, /class="message-user-avatar">我</)
  }
})
