const assert = require('node:assert/strict')
const connect = require('./studio-cdp.cjs')
const { findServiceTarget } = connect

const pause = ms => new Promise(resolve => setTimeout(resolve, ms))

async function until(callback) {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const result = await callback()
    if (result) return result
    await pause(175)
  }
  throw new Error('Studio location test timed out')
}

async function run() {
  const ide = await connect('index')
  const serviceTarget = findServiceTarget(ide.targets)
  if (!serviceTarget) {
    ide.close()
    throw Error('Studio app service renderer is unavailable: CDP exposes an inspector wrapper without an attached runtime target')
  }
  const service = await connect(serviceTarget.id)
  const evaluate = code => service.evaluate(`(async()=>{ const page=getCurrentPages().at(-1); const store=require("utils/runtime-store"); ${code} })()`)
  const visible = text => ide.evaluate(`[...document.querySelectorAll(".views webview")]
    .find(view => view.style.opacity === "1")
    ?.executeJavaScript(${JSON.stringify(`document.body.innerText.includes(${JSON.stringify(text)})`)})`)
  let saved
  try {
    saved = await evaluate('return store.getState()')
    await evaluate(`
      await new Promise((resolve,reject)=>wx.switchTab({url:"/pages/index/index",success:resolve,fail:reject}));
    `)
    await until(() => evaluate('return page.route === "pages/index/index"'))
    await pause(300)
    await evaluate(`
      require("utils/location-service").disableRecommendedLocation();
      await new Promise((resolve,reject)=>wx.navigateTo({
        url:"/pages/route-detail/index?id=ls-route-classic&village=wuxi-lingshan-scenic-area",
        success:resolve,fail:reject
      }));
    `)
    await until(() => evaluate('return page.route === "pages/route-detail/index" && Boolean(page.data.route)'))
    const baseline = await evaluate(`
      if (!page.data.immersiveMode) page.toggleImmersive();
      return new Promise(resolve=>wx.startLocationUpdate({
        type:"gcj02",
        success:()=>wx.stopLocationUpdate({complete:()=>resolve({implemented:true})}),
        fail:error=>resolve({implemented:false,error:error.errMsg})
      }));
    `)
    assert.equal(baseline.implemented, false)
    assert.match(baseline.error, /not implemented/i)
    await until(() => visible('开启定位'))
    await evaluate(`
      page.stopLocationTrigger();
      page.toggleSchematicLocation();
    `)
    const active = await until(() => evaluate(`
      const sample=page.locationTrigger?.getLastLocation();
      return sample?.source==="polling" && {
        source:sample.source, timestamp:sample.updatedAt, accuracy:sample.accuracy,
        status:page.data.locationStatus, enabled:page.data.schematicLocationEnabled
      };
    `))
    assert.equal(active.enabled, true)
    await until(() => visible('停止定位'))
    const second = await until(() => evaluate(`
      const sample=page.locationTrigger?.getLastLocation();
      return sample?.updatedAt > ${active.timestamp} && { timestamp:sample.updatedAt, source:sample.source };
    `))
    const stopped = await evaluate(`
      page.toggleSchematicLocation();
      return {active:page.locationTrigger.isRunning,enabled:page.data.schematicLocationEnabled,status:page.data.locationStatus};
    `)
    assert.deepEqual(stopped, { active: false, enabled: false, status: '已停止位置更新。' })
    await until(() => visible('已停止位置更新。'))
    await pause(3200)
    assert.equal(await evaluate('return page.locationTrigger.getLastLocation().updatedAt'), second.timestamp)
    await evaluate('await new Promise((resolve,reject)=>wx.navigateBack({success:resolve,fail:reject}))')
    await until(() => evaluate('return page.route === "pages/index/index"'))
    console.log(JSON.stringify({
      studio: '3.0.6', baseline,
      periodic: { source: active.source, accuracyMeters: active.accuracy, status: active.status, samples: 2, renderedControls: true },
      stopped: { ...stopped, extraSamples: 0 }
    }, null, 2))
  } finally {
    try {
      if (saved) {
        await evaluate(`page?.stopLocationTrigger?.(); store.saveState(${JSON.stringify(saved)})`)
      }
    } finally {
      service.close()
      ide.close()
    }
  }
}

run().catch(error => { console.error(error.message); process.exitCode = 1 })
