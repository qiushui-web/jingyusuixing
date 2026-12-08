const fs = require('node:fs/promises')
const path = require('node:path')
const connect = require('./studio-cdp.cjs')

async function capture() {
  const ide = await connect('index')
  try {
    const deadline = Date.now() + 60000
    while (await ide.evaluate('document.visibilityState') !== 'visible') {
      if (Date.now() >= deadline) throw Error('请从任务栏展开 FinClip 项目窗口后重新运行。')
      await new Promise(resolve => setTimeout(resolve, 500))
    }
    const clip = await ide.evaluate(`(() => {
      const active = [...document.querySelectorAll('.views webview')].find(view => view.style.opacity === '1')
      const phone = active?.closest('.miniprograme-phone-con')
      if (!phone) return null
      const { x, y, width, height } = phone.getBoundingClientRect()
      return { x, y, width, height, scale: 1 }
    })()`)
    if (!clip || !clip.width || !clip.height) throw Error('请先在 Studio 中打开已编译的小程序模拟器。')
    const result = await ide.call('Page.captureScreenshot', { format: 'png', clip }, 10000)
    const image = Buffer.from(result.data, 'base64')
    if (image.length < 3000) throw Error('截图为空，请检查模拟器预览。')
    const directory = path.resolve(__dirname, '../../计划书/计划书照片/程序截图')
    await fs.mkdir(directory, { recursive: true })
    const filename = path.join(directory, 'FinClip-' + Date.now() + '.png')
    await fs.writeFile(filename, image, { flag: 'wx' })
    console.log(filename)
  } finally {
    ide.close()
  }
}
capture().catch(error => { console.error(error.message); process.exitCode = 1 })
