const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const path = require('node:path')
const connect = require('./studio-cdp.cjs')
const { findServiceTarget } = connect
const register = require(path.join(__dirname, '../miniprogram/app.json'))
const stopId = 'ls-007'
const villageId = 'wuxi-lingshan-scenic-area'
const parameters = {
 'pages/route-detail/index': { id: 'ls-route-classic', village: villageId },
 'pages/scenic-detail/index': { id: stopId },
 'pages/place-detail/index': { id: stopId },
 'pages/detail-board/index': { id: stopId },
 'pages/task-detail/index': { id: 'ls-package-visitor' },
 'pages/task-execute/index': { id: 'ls-package-visitor' }
}
const adminRoutes = register.subpackages.flatMap(sub => sub.pages.map(name => sub.root + '/' + name))
const duration = ms => new Promise(resolve => setTimeout(resolve,ms))
const snapshotIssues = []
const emulateOffline = process.env.FINCLIP_STUDIO_SIMULATE_OFFLINE === '1'
const healthProbe = `new Promise(resolve => wx.request({
 url: 'http://127.0.0.1:18967/health', timeout: 2500,
 success: response => resolve({ status: response.statusCode, ok: response.data?.ok === true }),
 fail: error => resolve({ error: error.errMsg || 'request failed' })
}))`
const networkConditions = offline => ({
 offline, latency: 0, downloadThroughput: offline ? 0 : -1, uploadThroughput: offline ? 0 : -1
})
const readRenderedView = `(async()=>{
 const visible = [...document.querySelectorAll(".views webview")].filter(view => view.style.opacity === "1");
 const active = visible.at(-1);
 return active?.executeJavaScript(${JSON.stringify(`(() => {
   const top = document.body.innerText.split(/\\n+/).map(line => line.trim()).filter(Boolean);
   const imageNodes = [...document.querySelectorAll("img, wx-image, finclip-image")];
   return { width: innerWidth, height: innerHeight, text: top.slice(0, 12), imageNodes: imageNodes.length };
 })()`)});
})()`
async function tab(ide, number) {
 await ide.evaluate('document.querySelector(".tabbar-list .tabItem:nth-child('+number+')")?.click()')
}
async function screenshot(ide, route) {
 const directory = process.env.FINCLIP_STUDIO_SCREENSHOTS
 if (!directory) return
 try {
  const data = await ide.evaluate(`(async()=>{
   if (document.visibilityState !== 'visible') throw Error('Studio project window is minimized');
   const active = [...document.querySelectorAll('.views webview')].reverse().find(view => view.style.opacity === '1');
   if (!active) throw Error('Simulator page viewport is unavailable');
   return (await active.capturePage()).toPNG().toString('base64');
  })()`, 8000)
  const png = Buffer.from(data, 'base64')
  if (png.length < 3000) throw Error('Simulator capture lacks visible page content')
  await fs.mkdir(directory,{recursive:true})
  await fs.writeFile(path.join(directory,route.replaceAll('/','-')+'.png'),png)
 } catch (error) {
  snapshotIssues.push({ route, error: error.message })
 }
}
async function waitFor(read, test, label, attempts = 24) {
 for(let i=0; i<attempts; i++) {
  const value=await read()
  if(test(value))return value
  await duration(180)
 }
 throw Error(label)
}
(async()=>{
 const ide=await connect('index');
 const serviceTarget = findServiceTarget(ide.targets)
 if (!serviceTarget) {
  ide.close()
  throw Error('Studio app service renderer is unavailable: CDP exposes an inspector wrapper without an attached runtime target')
 }
 const svc=await connect(serviceTarget.id);
 const errors=[];
 const rows=[];
 const network = {}
 let changedNetwork = false
 let savedState
 try{
  await svc.call('Runtime.enable');
  if (emulateOffline) {
   assert.ok(!process.env.FINCLIP_STUDIO_OPERATOR_TOKEN, 'Disable operator login for this run')
   await svc.call('Network.enable')
   network.before = await svc.evaluate(healthProbe)
   assert.deepEqual(network.before, { status: 200, ok: true })
   await svc.call('Network.emulateNetworkConditions', networkConditions(true))
   changedNetwork = true
   network.offline = await svc.evaluate('navigator.onLine === false')
   assert.equal(network.offline, true)
   network.during = await svc.evaluate(healthProbe)
   assert.ok(network.during.error, 'wx.request must fail while the Studio service renderer is offline')
  }
  const project = await waitFor(
   () => ide.evaluate('({tabs:[...document.querySelectorAll(".tabItem")].map(x=>x.innerText),compile:document.body.innerText.includes("编译成功")})'),
   value => value?.compile,
   'Studio project did not finish compiling', 70
  )
  if (project.tabs.length) assert.deepEqual(project.tabs,['首页','发现','小景','我的']);
  assert.ok(project.compile);
  savedState = await svc.evaluate('require("utils/runtime-store").getState()')
  const current=()=>svc.evaluate('getCurrentPages().at(-1)?.route');
  const expression=route=>JSON.stringify('/'+route+new URLSearchParams(parameters[route]).toString().replace(/^(.+)$/,'?$1'));
  const invokePage=(code)=>svc.evaluate('(async()=>{const p=getCurrentPages().at(-1);'+code+'})()');
  const checkRoute=async (route, targetRows = rows, attempts = 24)=>{
   const index=register.tabBar.list.findIndex(t=>t.pagePath===route);
   if(index>=0){
    if(await current()!==route) {
     await tab(ide,index+1);
     await duration(380);
     if(await current()!==route) {
      await svc.evaluate('new Promise(resolve=>wx.switchTab({url:'+expression(route)+',success:resolve,fail:resolve}))');
     }
    }
   }else{
    const navigation = await svc.evaluate(`new Promise(resolve => {
     const timer=setTimeout(() => resolve({error:"navigateTo callback did not arrive"}),3500);
     const finish = result => { clearTimeout(timer); resolve(result); };
     wx.navigateTo({url:${expression(route)},success:finish,fail:error=>finish({error:error.errMsg})});
    })`);
    if (navigation?.error) throw Error(navigation.error)
   }
   await waitFor(current,x=>x===route,route+' did not activate',attempts);
   await duration(320);
   const data=await invokePage('return {keys:Object.keys(p.data||{}).length,title:p.data?.route?.name||p.data?.scenic?.name||p.data?.place?.name||"",error:p.data?.error||p.data?.errorMessage||""}');
   assert.ok(data.keys>0 || route === 'pages/senior-guide/index');
   const rendered = await waitFor(() => ide.evaluate(readRenderedView), view => view?.width > 0 && view.text?.length, route + ' did not render');
   await screenshot(ide,route);
   targetRows.push({route,...data,rendered});
   if(index<0){
    await svc.evaluate('new Promise(resolve=>wx.navigateBack({success:resolve,fail:resolve}))');
    await waitFor(current,x=>x!==route,route+' did not return');
   }
  };
  await checkRoute(register.pages[0]);
  await invokePage(`
    const store=require("utils/runtime-store");
    store.saveState({...store.getState(),activeRouteId:"ls-route-classic",selectedRole:"visitor"});
    p.refreshHomeState();
  `)
  await waitFor(() => invokePage('return p.data.mapMarkers?.length || 0'), pins => pins >= 2, 'home route stops missing')
  await waitFor(() => invokePage('return p.data.mapPolyline?.[0]?.points?.length || 0'), points => points >= 2, 'home walking route missing')
  const home=await invokePage('const atlas=p.selectComponent("#home-atlas");return {pins:p.data.mapMarkers?.length,route:p.data.selectedRouteName,weather:p.data.weather?.sourceLabel||"",loc:p.data.recommendedLocationEnabled,pathPoints:p.data.mapPolyline?.[0]?.points?.length||0,pathSegments:atlas?.data.routeSegments?.length||0}');
  assert.equal(home.pins,6);
  assert.ok(home.pathPoints>1 && home.pathSegments>0);
  await invokePage(`
    require("utils/location-service").setRecommendedLocation();
    p.refreshHomeState();
  `)
  assert.equal(await invokePage('return p.data.mapMarkers.some(marker=>p.homeMapMarkerSpots?.[marker.id]?.category==="current")'),false);
  await invokePage('p.openRouteMap();return true');
  await waitFor(current,x=>x==='pages/route-detail/index','home route handler');
  await waitFor(()=>invokePage('return p.data.mapPolylines?.[0]?.points?.length||0'),points=>points>1,'route walking path missing');
  const route=await invokePage('const p3=p.data.displayMapPoints[2];p.selectMapPoint({currentTarget:{dataset:{id:p3.id}}});const atlas=p.selectComponent("#route-atlas");return {title:p.data.route.name,current:p.data.focusedMapPoint.title,mode:p.data.locationStatus,stops:p.data.displayMapPoints.length,summary:p.data.routeDistanceTotal,pathPoints:p.data.mapPolylines?.[0]?.points?.length||0,pathSegments:atlas?.data.routeSegments?.length||0}');
  assert.equal(route.title,'灵山经典必游线');assert.equal(route.current,'灵山大佛');
  assert.match(route.summary,/\d+\s*站/);assert.equal((route.summary.match(/\d+\s*站/g)||[]).length,1);
  assert.ok(route.pathPoints>1 && route.pathSegments>0);
  await svc.evaluate('new Promise(resolve=>wx.navigateBack({success:resolve,fail:resolve}))');
  await checkRoute('pages/ai-assistant/index');
  await invokePage('p.onInput({detail:{value:"灵山大佛通高多少米"}});p.sendText();return true');
  const question=await waitFor(()=>invokePage('const m=p.data.messages?.filter(m=>m.role==="assistant").at(-1);return {reply:p.data.lastAssistantReply,mode:m?.answerMode,source:m?.sources?.[0]?.title,robot:p.data.robotImage,location:p.data.locationText}'),x=>/88\s*米/.test(x?.reply||'')&&Boolean(x.source),'sourced answer missing',120);
  assert.match(question.location,/参考位置/);
  if (process.env.FINCLIP_EXPECTED_ANSWER_MODE) {
   assert.equal(question.mode,process.env.FINCLIP_EXPECTED_ANSWER_MODE);
  } else assert.ok(['随包知识','在线模型'].includes(question.mode));
  await waitFor(()=>invokePage('const m=p.data.messages.at(-1);return !p.data.typingInProgress && m?.content?.includes("88")'),Boolean,'answer animation did not finish');
  await screenshot(ide,'pages/ai-assistant/answer');
  const audio=await invokePage('p.playBundledGuide();return {label:p.data.voiceTip,status:p.data.speechStatus}');
  const capabilities=await svc.evaluate('Object.fromEntries(["getLocation","startLocationUpdate","onLocationChange","getRecorderManager","createInnerAudioContext","cloud","login"].map(k=>[k,typeof wx[k]]))');
  if (process.env.FINCLIP_STUDIO_OPERATOR_TOKEN) {
    await tab(ide,4);
    await waitFor(current, route=>route==='pages/profile/index','profile operator entry');
    await svc.evaluate('require("utils/finclip-platform").leaveOperator()');
    await invokePage('const original=wx.showModal;try{wx.showModal=options=>options.success({confirm:true,content:'+JSON.stringify(process.env.FINCLIP_STUDIO_OPERATOR_TOKEN)+'});p.enterLocalOperator();}finally{wx.showModal=original;}');
    await waitFor(current,route=>route==='packages/admin/admin-dashboard/index','operator login failed');
    await waitFor(()=>invokePage('return p.data.dataMode'),mode=>mode==='live','authorized dashboard did not load');
    await svc.evaluate('new Promise(resolve=>wx.navigateBack({success:resolve,fail:resolve}))');
    await waitFor(current, route=>route==='pages/profile/index','operator dashboard back navigation');
  }
  const checkRoutes = async (routes, failed, checked, attempts) => {
   for (const route of routes) {
    try { await checkRoute(route, checked, attempts) }
    catch (error) {
     failed.push({ route, error: error.message })
     if (await current() === route && !register.tabBar.list.some(tab => tab.pagePath === route)) {
      await svc.evaluate('new Promise(resolve=>wx.navigateBack({complete:resolve}))')
      await waitFor(current, value => value !== route, route + ' did not return after a failed check')
     }
    }
   }
  }
  await checkRoutes(register.pages.slice(1).filter(route => route !== 'pages/ai-assistant/index'), errors, rows)
  if (emulateOffline) {
   const offlineAdmin = []
   const offlineAdminErrors = []
   await checkRoutes(adminRoutes, offlineAdminErrors, offlineAdmin, 10)
   network.adminSubpackage = {
    opened: offlineAdmin.map(item => item.route),
    unavailable: offlineAdminErrors
   }
   await svc.call('Network.emulateNetworkConditions', networkConditions(false))
   changedNetwork = false
   network.after = await svc.evaluate(healthProbe)
   assert.deepEqual(network.after, { status: 200, ok: true })
  } else await checkRoutes(adminRoutes, errors, rows)
  console.log(JSON.stringify({studio:'3.0.6',home,route,question,audio,capabilities,rows,errors,snapshotIssues,
   ...(emulateOffline ? { network } : {})},null,2));
  assert.equal(errors.length,0);
 }finally{
  try {
   if (changedNetwork) await svc.call('Network.emulateNetworkConditions', networkConditions(false))
   if (savedState) await svc.evaluate('require("utils/runtime-store").saveState(' + JSON.stringify(savedState) + ')')
  } finally {
   ide.close()
   svc.close()
  }
 }
})().catch(error=>{console.error(error);process.exitCode=1});
