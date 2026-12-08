const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { test } = require('node:test')

const deployDirectory = path.resolve(__dirname, '../deploy')

test('Android sharing page links to the stable downloadable APK route', () => {
  const page = fs.readFileSync(path.join(deployDirectory, 'android-download.html'), 'utf8')
  assert.match(page, /href="\/finclip\/android\/latest\.apk"/)
  assert.match(page, /MicroMessenger/)
  assert.match(page, /iPhone\|iPad\|iPod/)
})

test('release packaging includes the Android package when supplied', () => {
  const packager = fs.readFileSync(path.join(deployDirectory, 'package-ecs.cjs'), 'utf8')
  const deployer = fs.readFileSync(path.join(deployDirectory, 'deploy-android-download.sh'), 'utf8')
  assert.match(packager, /jingyu-scenic-android\.apk/)
  assert.match(packager, /景域随行-Android-演示版\.apk/)
  assert.match(packager, /景域随行-Android下载发布脚本/)
  assert.match(deployer, /application\/vnd\.android\.package-archive/)
  assert.match(deployer, /\/finclip\/android\/latest\.apk/)
  assert.match(deployer, /location = \/finclip\/android\/\s*\{ return 302 \/finclip\/android\/index\.html/)
  assert.match(deployer, /\/finclip\/android\/index\.html/)
  assert.match(deployer, /for attempt in \{1\.\.20\}; do/)
})
