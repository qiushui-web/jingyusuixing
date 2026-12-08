const assert = require('node:assert/strict')
const connect = require('./studio-cdp.cjs')
const { findServiceTarget } = connect

async function run() {
  const ide = await connect('index')
  const serviceView = findServiceTarget(ide.targets)
  ide.close()
  assert.ok(serviceView, 'Studio app service renderer is unavailable: CDP exposes an inspector wrapper without an attached runtime target')
  const service = await connect(serviceView.id)
  let saved
  const results = {}
  let stage = 'starting'
  const page = (body, timeout) => service.evaluate('(async()=>{const p=getCurrentPages().at(-1);const store=require("utils/runtime-store");' + body + '})()', timeout)
  const current = () => service.evaluate('getCurrentPages().at(-1)?.route')
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
  async function waitForRoute(matches, expected) {
    let route
    for (let attempt = 0; attempt < 35; attempt++) {
      route = await current()
      if (matches(route)) {
        await wait(280)
        if (matches(await current())) return
      }
      await wait(140)
    }
    throw new Error('Expected ' + expected + ', current page is ' + route)
  }
  async function navigate(api, url) {
    stage = api + ' ' + url
    if (api === 'switchTab' && await current() === url.slice(1)) return
    await service.evaluate(
      'new Promise((resolve,reject)=>wx[' + JSON.stringify(api) + ']({url:' + JSON.stringify(url) +
      ',success:resolve,fail:e=>reject(Error(e.errMsg))}))'
    )
    await waitForRoute(route => route === url.slice(1).split('?')[0], url)
  }
  async function back() {
    const previous = await current()
    await service.evaluate('new Promise((resolve,reject)=>wx.navigateBack({success:resolve,fail:e=>reject(Error(e.errMsg))}))')
    await waitForRoute(route => route !== previous, 'a return from ' + previous)
  }
  async function follow(body, route) {
    stage = 'opening ' + route
    await page(body)
    await waitForRoute(value => value === route, route)
  }
  async function waitForPage(expression) {
    for (let attempt = 0; attempt < 42; attempt++) {
      if (await page('return ' + expression)) return
      await wait(180)
    }
    throw new Error('The simulator did not reach the expected page state: ' + expression)
  }
  try {
    saved = await service.evaluate('require("utils/runtime-store").getState()')
    await navigate('switchTab', '/pages/index/index')
    results.weather = await page(`
      p.openWeatherDetail();
      const opened=p.data.weatherDetailOpen;
      p.closeWeatherDetail();
      return {opened,closed:!p.data.weatherDetailOpen};`)
    assert.deepEqual(results.weather, { opened: true, closed: true })

    await page('store.saveState({...store.getState(),selectedVillageId:"wuxi-lingshan-scenic-area"})')
    await navigate('navigateTo', '/pages/story/index')
    results.story = await page(`
      p.onSearchInput({detail:{value:"大佛"}});
      const spot=p.data.visibleSpots.find(item=>item.id==="ls-007");
      const before=p.data.villageCheckinCount;
      p.toggleCheckin({currentTarget:{dataset:{id:spot.id,name:spot.name}}});
      p.toggleCheckin({currentTarget:{dataset:{id:spot.id,name:spot.name}}});
      const story=p.data.storyLines.at(-1);
      p.changeStory({currentTarget:{dataset:{id:story.id}}});
      return {lines:p.data.storyLines.length,spot:spot.name,activeStory:p.data.activeStoryId,checkins:p.data.villageCheckinCount-before};`)
    assert.ok(results.story.lines > 1)
    assert.equal(results.story.spot, '灵山大佛')
    assert.ok([0, 1].includes(results.story.checkins))
    await follow('p.startRoute()', 'pages/route-detail/index')
    assert.equal(await page('return p.data.route.id'), results.story.activeStory)
    await back()
    await follow('p.goDetail({currentTarget:{dataset:{id:"ls-007"}}})', 'pages/scenic-detail/index')
    results.scenic = await page(`
      p.toggleEvidence();
      const evidenceOpen = p.data.showEvidence;
      p.toggleEvidence();
      const source = p.data.galleryPreviewUrls[0];
      const original = wx.previewImage;
      let preview;
      try {
        wx.previewImage = options => { preview = options };
        p.previewGallery({currentTarget:{dataset:{src:source}}});
      } finally { wx.previewImage = original; }
      return {name:p.data.scenic.name,evidenceOpen,evidenceClosed:!p.data.showEvidence,
        photos:preview.urls.length,correctPhoto:preview.current===source,nearby:p.data.nearbySpots.length};`)
    assert.equal(results.scenic.name, '灵山大佛')
    assert.ok(results.scenic.evidenceOpen && results.scenic.evidenceClosed && results.scenic.correctPhoto)
    assert.ok(results.scenic.photos > 0 && results.scenic.nearby > 0)
    await back()
    await back()

    await navigate('navigateTo', '/pages/route-list/index')
    const routeIds = await page('return p.data.storyLines.map(line=>line.id)')
    results.routeList = []
    for (const id of routeIds) {
      await follow(`p.openRoute({currentTarget:{dataset:{id:${JSON.stringify(id)}}}})`, 'pages/route-detail/index')
      const route = await page('return {id:p.data.route.id,stops:p.data.displayMapPoints.length}')
      assert.equal(route.id, id)
      assert.ok(route.stops > 0)
      results.routeList.push(route)
      await back()
    }
    assert.equal(results.routeList.length, 3)
    await back()

    results.detailBoard = {}
    for (const [type, id] of [['route', 'ls-route-classic'], ['task', 'ls-package-visitor'], ['archive', 'memory-1']]) {
      await navigate('navigateTo', `/pages/detail-board/index?type=${type}&id=${id}`)
      const board = await page('return {type:p.data.type,title:p.data.title,items:p.data.items.length,photos:p.data.gallery.length}')
      assert.equal(board.type, type)
      assert.ok(board.title && board.items && board.photos)
      results.detailBoard[type] = board
      if (type === 'route') {
        await follow('p.openSpot({currentTarget:{dataset:{id:p.data.relatedSpots[0].id}}})', 'pages/scenic-detail/index')
        await back()
      }
      await back()
    }

    await navigate('navigateTo', '/pages/role-select/index')
    results.roles = await page(`
      return ["visitor","student","party","team","senior"].map(id=>{
        p.selectRole({currentTarget:{dataset:{id}}});
        const state=store.getState();
        const value={id:state.selectedRole,route:state.activeRouteId,package:state.activePackageId,prompt:p.data.showStartModal};
        p.closeStartModal();
        return value;
      })`)
    assert.deepEqual(results.roles.map(role => role.id), ['visitor', 'student', 'party', 'team', 'senior'])
    assert.ok(results.roles.every(role => role.route && role.package && role.prompt))
    await page('p.selectRole({currentTarget:{dataset:{id:"visitor"}}});p.closeStartModal();')
    await back()

    await navigate('navigateTo', '/pages/task-engine/index')
    await follow('const id=p.data.taskPackages.at(-1).id;p.switchPackage({currentTarget:{dataset:{id}}});p.openTaskDetail({currentTarget:{dataset:{id}}})', 'pages/task-detail/index')
    results.taskDetail = await page(`
      const event={currentTarget:{dataset:{index:0}}};
      const before=p.data.taskStates[0].done;
      p.toggleTask(event);
      const toggled=p.data.taskStates[0].done;
      p.toggleTask(event);
      return {id:p.data.taskPackage.id,before,toggled,restored:p.data.taskStates[0].done===before};`)
    assert.notEqual(results.taskDetail.before, results.taskDetail.toggled)
    assert.equal(results.taskDetail.restored, true)
    await follow('p.startExecute()', 'pages/task-execute/index')
    assert.equal(await page('return p.data.taskPackage.id'), results.taskDetail.id)
    await back()
    await back()
    await back()

    await navigate('navigateTo', '/pages/village-list/index')
    results.villages = await page(`
      const reserved=p.data.otherVillages.find(village=>village.isReserved);
      if(reserved)p.enterVillage({currentTarget:{dataset:{id:reserved.id}}});
      return {active:p.data.village.name,reserved:p.data.otherVillages.filter(village=>village.isReserved).length,
        routes:p.data.routeCount,photos:p.data.villagePhotos.length};`)
    assert.equal(await current(), 'pages/village-list/index')
    await follow('p.enterVillage({currentTarget:{dataset:{id:p.data.village.id}}})', 'pages/role-select/index')
    assert.equal(await page('return store.getState().selectedVillageName'), results.villages.active)
    await back()
    await back()

    await navigate('navigateTo', '/pages/senior-guide/index')
    results.senior = await page('const state=store.getState();return {role:state.selectedRole,speed:state.assistantSettings.ttsSpeed}')
    assert.deepEqual(results.senior, { role: 'senior', speed: 0.8 })
    await follow('p.goServices()', 'pages/service-hub/index')
    results.services = await page('return {village:p.data.villageName,cards:p.data.serviceHub.length}')
    assert.ok(results.services.cards > 1)
    await follow('p.openAssistant()', 'pages/ai-assistant/index')
    results.services.assistantOpened = true
    results.canceledRecording = await page(`
      const fs=wx.getFileSystemManager();
      const filePath=wx.env.USER_DATA_PATH+"/finclip-cancel-"+Date.now()+".mp3";
      await new Promise((resolve,reject)=>fs.writeFile({filePath,data:"test-contents",success:resolve,fail:reject}));
      const before=p.data.inputValue;
      p.cancelRecording();
      try {
        await p.acceptRecording({tempFilePath:filePath});
        for(let attempt=0;attempt<12;attempt++){
          const exists=await new Promise(resolve=>fs.access({path:filePath,success:()=>resolve(true),fail:()=>resolve(false)}));
          if(!exists)return {fileRemoved:true,inputUnchanged:p.data.inputValue===before};
          await new Promise(resolve=>setTimeout(resolve,100));
        }
        return {fileRemoved:false,inputUnchanged:p.data.inputValue===before};
      }finally{fs.unlink({filePath,fail(){}})}`)
    assert.deepEqual(results.canceledRecording, { fileRemoved: true, inputUnchanged: true })
    await navigate('switchTab', '/pages/index/index')

    await navigate('navigateTo', '/pages/task-execute/index?id=ls-package-visitor')
    results.task = await page(`
      if (p.data.taskStates[0].done) p.markDone({currentTarget:{dataset:{index:0}}});
      const before=p.data.completedCount;
      p.markDone({currentTarget:{dataset:{index:0}}});
      const during=p.data.completedCount;
      p.markDone({currentTarget:{dataset:{index:0}}});
      return {before,during,after:p.data.completedCount,package:p.data.taskPackage.id};`)
    assert.equal(results.task.during, results.task.before + 1)
    assert.equal(results.task.after, results.task.before)
    await back()

    await navigate('switchTab', '/pages/memory/index')
    results.discover = await page(`
      p.switchView({currentTarget:{dataset:{mode:"map"}}});
      const state=store.getState().discoverViewState;
      const map={mode:p.data.viewMode,pins:p.data.mapMarkers.length,persisted:state.viewMode};
      if(p.data.mapMarkers.length)p.onMarkerTap({detail:{markerId:p.data.mapMarkers[0].id}});
      const place=p.data.selectedMapPlace?.id||"";
      p.switchView({currentTarget:{dataset:{mode:"list"}}});
      return {map,place,list:p.data.viewMode};`)
    assert.equal(results.discover.map.mode, 'map')
    assert.equal(results.discover.map.persisted, 'map')
    assert.ok(results.discover.map.pins > 0 && results.discover.place)
    assert.equal(results.discover.list, 'list')

    await navigate('switchTab', '/pages/profile/index')
    await follow('p.openAppSettings()', 'packages/admin/settings/index')
    results.preferences = await page(`
      const before=p.data.ttsSpeed;
      const next=before===0.8?12:8;
      p.changeSpeed({detail:{value:next}});
      const during=store.getState().assistantSettings.ttsSpeed;
      const pose=p.data.previewOptions[0];
      p.previewPose({currentTarget:{dataset:{pose:pose.id}}});
      return {route:p.route,before,during,pose:p.data.previewPose,asset:p.data.previewImage};`)
    assert.equal(results.preferences.route, 'packages/admin/settings/index')
    assert.notEqual(results.preferences.during, results.preferences.before)
    assert.match(results.preferences.asset, /^\/assets\/images\/robot\//)
    const expectedPreferences = await page(`
      const toggle = (key, value) => p.toggleSetting({currentTarget:{dataset:{key}},detail:{value}});
      toggle("guideAutoBroadcast", false);
      toggle("chatAutoSpeak", false);
      toggle("sceneVoiceEnabled", false);
      p.changeVoice({detail:{value:2}});
      toggle("voiceAutoSwitch", true);
      p.toggleGlobalVoice({detail:{value:false}});
      return {guideAutoBroadcast:false,chatAutoSpeak:false,sceneVoiceEnabled:false,voiceAutoSwitch:true,
        ttsVoice:p.data.voiceOptions[2].id,globallyMuted:true,ttsSpeed:p.data.ttsSpeed};`)
    await back()
    await follow('p.openAppSettings()', 'packages/admin/settings/index')
    results.preferences.persisted = await page(`
      return Object.fromEntries(${JSON.stringify(Object.keys(expectedPreferences))}.map(key=>[key,p.data[key]]));`)
    assert.deepEqual(results.preferences.persisted, expectedPreferences)
    await page('store.saveState({...store.getState(),assistantSettings:' + JSON.stringify(saved.assistantSettings) + '})')
    await back()

    const operatorToken = process.env.FINCLIP_STUDIO_OPERATOR_TOKEN
    if (operatorToken) {
      await page('await require("utils/finclip-platform").authenticateOperator(' + JSON.stringify(operatorToken) + ')')
    }
    await navigate('navigateTo', '/packages/admin/avatar-workbench/index')
    await new Promise(resolve => setTimeout(resolve, 700))
    if (operatorToken) {
      results.avatar = await page(`
        const profiles=require("utils/avatar-profile");
        const name=p.data.draft.name;
        p.changeName({detail:{value:"FinClip 本机验收"}});
        await p.saveDraft();
        const updated=p.data.draft.name;
        p.changeName({detail:{value:name}});
        await p.saveDraft();
        return {updated,restored:p.data.draft.name===name,preview:p.data.previewImage,active:profiles.display().name};`)
      assert.equal(results.avatar.updated, 'FinClip 本机验收')
      assert.equal(results.avatar.restored, true)
      assert.ok(results.avatar.preview)
    } else {
      results.avatar = await page('return {accessState:p.data.accessState,isAdmin:p.data.isAdmin,hasDraft:Boolean(p.data.draft&&p.data.draft.name),message:p.data.accessText}')
      assert.equal(results.avatar.accessState, 'denied')
      assert.equal(results.avatar.isAdmin, false)
      assert.equal(results.avatar.hasDraft, false)
    }
    await back()

    if (operatorToken) {
      await page('require("utils/finclip-platform").leaveOperator()')
      await navigate('navigateTo', '/pages/place-detail/index?id=ls-food-vegetarian')
      await waitForPage('p.data.place?.canBook')
      results.review = await page(`
        const text="本机验收评价";
        p.chooseReviewRating({currentTarget:{dataset:{rating:4}}});
        p.onReviewInput({detail:{value:text}});
        await p.submitReview();
        return {published:p.data.reviewSubmitted,visible:p.data.reviews.some(review=>review.rating===4&&review.content===text)};`)
      assert.deepEqual(results.review, { published: true, visible: true })
      results.booking = await page(`
        const modal=wx.showModal;
        const request=wx.request;
        let confirmed;
        try {
          wx.showModal=options=>{confirmed=options.success({confirm:true})};
          wx.request=options=>options.data?.request?.params?.name==="booking.create" ?
            options.fail({errMsg:"request:fail simulated service loss"}) : request.call(wx,options);
          p.saveBookingDraft();
          await confirmed;
          return {itemId:p.data.place.id,queued:store.getLocalBookings().some(item=>item.itemId===p.data.place.id)};
        } finally { wx.showModal=modal;wx.request=request; }`)
      assert.ok(results.booking.queued)
      await back()
      await follow('p.openBookings()', 'pages/bookings/index')
      await waitForPage('!p.data.loading && p.data.localItems.some(item=>item.itemId==="ls-food-vegetarian")')
      await page('await p.syncPendingBookings()')
      const booking = await page('return p.data.items.find(item=>item.itemId==="ls-food-vegetarian")')
      results.booking.synchronized = Boolean(booking && !booking.localOnly && booking.status === 'draft')
      assert.ok(results.booking.synchronized)
      await page(`
        const booking=p.data.items.find(item=>item.itemId==="ls-food-vegetarian");
        const modal=wx.showModal;
        let confirmed;
        try {
          wx.showModal=options=>{confirmed=options.success({confirm:true})};
          p.removeBooking({currentTarget:{dataset:{id:booking._id}}});
          await confirmed;
        }finally{wx.showModal=modal;}`)
      await waitForPage('!p.data.loading && !p.data.items.some(item=>item.itemId==="ls-food-vegetarian")')
      results.booking.removed = true
      await back()
      await follow('p.openAdminDashboard()', 'packages/admin/admin-dashboard/index')
      await waitForPage('!p.data.loading')
      assert.equal(await page('return p.data.dataMode'), 'unavailable')
      await back()
      await page(`const platform=require("utils/finclip-platform");await platform.authenticateOperator(${JSON.stringify(operatorToken)});`)
      await follow('p.openAdminDashboard()', 'packages/admin/admin-dashboard/index')
      await waitForPage('!p.data.loading')
      results.dashboard = await page('return {mode:p.data.dataMode,days:p.data.periodDays,documents:p.data.cloudDocumentCount}')
      assert.equal(results.dashboard.mode, 'live')
      assert.equal(results.dashboard.days, 7)
      await page('p.selectPeriod({detail:{value:1}})')
      await waitForPage('!p.data.loading')
      results.dashboard.alternateDays = await page('return p.data.periodDays')
      assert.equal(results.dashboard.alternateDays, 30)
      await follow('p.openInsights({currentTarget:{dataset:{section:"service",visualization:"serviceTrend"}}})', 'packages/admin/admin-insights/index')
      await waitForPage('!p.data.loading && p.data.activeVisualization')
      results.insights = []
      for (const section of ['service', 'collection', 'quality', 'feedback']) {
        await page(`p.switchSection({currentTarget:{dataset:{section:${JSON.stringify(section)}}}})`)
        await waitForPage(`!p.data.loading && p.data.section === ${JSON.stringify(section)} && p.data.activeVisualization`)
        results.insights.push(await page('return {section:p.data.section,charts:p.data.sectionCharts.length,days:p.data.periodDays}'))
      }
      assert.deepEqual(results.insights.map(item => item.section), ['service', 'collection', 'quality', 'feedback'])
      assert.ok(results.insights.every(item => item.charts > 0 && item.days === 30))
      await back()
      await follow('p.openKnowledgeSection()', 'packages/admin/knowledge-documents/index')
      await waitForPage('p.data.isAdmin && !p.data.loading')
      results.document = await page(`
        const path=wx.env.USER_DATA_PATH+"/finclip-acceptance.md";
        const fs=wx.getFileSystemManager();
        await new Promise((resolve,reject)=>fs.writeFile({filePath:path,data:"# 验收文档\\n灵山大佛通高 88 米。",encoding:"utf8",success:resolve,fail:reject}));
        try{
          await p.uploadAndIndex({name:"FinClip 验收资料.md",path,size:48});
          return {ready:p.data.uploadProgress===100,error:p.data.pipelineError,listed:p.data.documents.some(item=>item.title==="FinClip 验收资料.md")};
        }finally{fs.unlink({filePath:path});}`, 60000)
      assert.deepEqual(results.document, { ready: true, error: '', listed: true })
      await back()
      await follow('p.openRetrievalCompare()', 'packages/admin/retrieval-compare/index')
      await waitForPage('p.alive')
      results.retrieval = await page(`
        p.pickPreset({currentTarget:{dataset:{text:"灵山大佛有多高"}}});
        await p.runComparison();
        return Object.fromEntries(["keyword","vector","hybrid"].map(id=>[id,{rows:p.data[id].results.length,error:p.data[id].error,loading:p.data[id].loading}]));`)
      assert.ok(results.retrieval.keyword.rows > 0 && results.retrieval.hybrid.rows > 0)
      assert.ok(Object.values(results.retrieval).every(item => !item.loading))
      assert.equal(results.retrieval.keyword.error, '')
      assert.equal(results.retrieval.hybrid.error, '')
      if (process.env.FINCLIP_STUDIO_EXPECT_VECTOR === '1') {
        assert.equal(results.retrieval.vector.error, '')
        assert.ok(results.retrieval.vector.rows > 0)
      } else {
        assert.equal(results.retrieval.vector.rows, 0)
        assert.match(results.retrieval.vector.error, /向量服务暂不可用/)
      }
      await back()
      await follow('p.openNoticeReview()', 'packages/admin/notice-review/index')
      await waitForPage('p.data.loaded')
      const notice = await page(`
        const field=(field,value)=>p.onFormInput({currentTarget:{dataset:{field}},detail:{value}});
        field("sourceId","studio-"+Date.now());
        field("sourceTitle","本机流程验收");
        field("evidenceText","灵山大照壁暂时关闭。");
        field("validFrom",new Date(Date.now()-60*1000).toISOString());
        field("validTo",new Date(Date.now()+60*60*1000).toISOString());
        p.toggleExperiment({detail:{value:true}});
        await p.submitNotice();
        const pending=p.data.items.find(item=>item.sourceId===p.data.form.sourceId);
        if(!pending)return {error:p.data.error};
        const event={currentTarget:{dataset:{id:pending.factId,decision:"approved"}}};
        await p.reviewNotice(event);
        const notices=require("utils/notice-service");
        const approved=(await notices.publicSnapshot()).evidence.some(item=>item.sourceTitle==="本机流程验收");
        return {id:pending.factId,approved,error:p.data.error};`)
      assert.equal(notice.approved, true)
      assert.equal(notice.error, '')
      const readVisitorNotice = async () => {
        await page('require("utils/finclip-platform").leaveOperator()')
        await navigate('switchTab', '/pages/memory/index')
        await waitForPage('p.data.feed.some(item=>item.id==="ls-001"&&item.noticeState) && !!p.noticeSnapshot')
        const discovery = await page(`
          const item=p.data.feed.find(item=>item.id==="ls-001");
          return {state:item.noticeState,source:item.noticeSource};`)
        await navigate('switchTab', '/pages/ai-assistant/index')
        await page('p.sendText({detail:{value:"灵山大照壁开放吗"}})')
        await waitForPage('!p.data.loading && typeof p.data.lastAssistantReply === "string" && p.data.lastAssistantReply.includes("灵山大照壁")')
        const assistant = await page(`
          const answer=p.data.messages.filter(message=>message.role==="assistant").at(-1);
          return {reply:p.data.lastAssistantReply,sources:answer.sources?.map(source=>source.title||source.sourceTitle)||[]};`)
        return { discovery, assistant }
      }
      const approved = await readVisitorNotice()
      assert.equal(approved.discovery.state, 'closed')
      assert.match(approved.discovery.source, /本机流程验收/)
      assert.match(approved.assistant.reply, /公告显示临时关闭/)
      assert.ok(approved.assistant.sources.includes('本机流程验收'))
      await navigate('navigateTo', '/pages/route-detail/index?id=ls-route-culture')
      const guide = await page(`
        const original=wx.showToast;
        let message="";
        try {
          wx.showToast=options=>{message=options.title;};
          await p.openSpot({currentTarget:{dataset:{id:"ls-001"}}});
          return {blocked:getCurrentPages().at(-1).route===p.route,message};
        } finally { wx.showToast=original; }`)
      assert.equal(guide.blocked, true)
      assert.match(guide.message, /临时关闭/)
      await back()
      await navigate('switchTab', '/pages/profile/index')
      await page(`await require("utils/finclip-platform").authenticateOperator(${JSON.stringify(operatorToken)})`)
      await follow('p.openAdminDashboard()', 'packages/admin/admin-dashboard/index')
      await follow('p.openNoticeReview()', 'packages/admin/notice-review/index')
      await waitForPage('p.data.loaded')
      await page(`await p.revokeNotice({currentTarget:{dataset:{id:${JSON.stringify(notice.id)}}}})`)
      assert.equal(await page('return p.data.error'), '')
      const revoked = await readVisitorNotice()
      assert.equal(revoked.discovery.state, 'unknown')
      assert.equal(revoked.discovery.source, '')
      assert.match(revoked.assistant.reply, /开放状态待核实/)
      assert.deepEqual(revoked.assistant.sources, [])
      results.notice = { approved, guide, revoked }
      await navigate('switchTab', '/pages/profile/index')
      await page(`await require("utils/finclip-platform").authenticateOperator(${JSON.stringify(operatorToken)})`)
      await follow('p.openAdminDashboard()', 'packages/admin/admin-dashboard/index')
      await follow('p.openPoiManager()', 'packages/admin/poi-manager/index')
      await waitForPage('p.data.collectorCanManage && !p.data.loading')
      await page('await p.choosePreset({currentTarget:{dataset:{id:"food"}}})')
      await waitForPage('!p.data.loading && p.data.activePreset === "food" && !p.data.statusText.includes("正在")')
      results.poi = await page(`
        const item=p.data.items.find(item=>item.externalId);
        if(!item)return {items:0,source:p.data.statusText};
        p.toggleItem({currentTarget:{dataset:{id:item.externalId}}});
        const selected=p.data.selectedCount;
        const original=wx.showToast;
        let notification="";
        try {
          wx.showToast=options=>{notification=options.title;};
          await p.importSelected();
        }finally{wx.showToast=original;}
        return {items:p.data.items.length,source:p.data.statusText,selected,notification};`)
      assert.ok(results.poi.items > 0)
      assert.equal(results.poi.selected, 1)
      assert.match(results.poi.notification, /已导入1个/)
      if (process.env.FINCLIP_STUDIO_EXPECT_VECTOR === '1') assert.match(results.poi.source, /公开地图服务/)
      await back()

      await follow('p.openModelCenter()', 'packages/admin/model-center/index')
      await waitForPage('!p.data.loading && !!p.data.config.preset')
      results.modelCenter = await page(`
        p.selectPreset({currentTarget:{dataset:{preset:"fast"}}});
        p.toggleAdvanced();
        p.onTestQuestionInput({detail:{value:"灵山大佛通高多少米"}});
        await p.runTestQuestion();
        return {preset:p.data.config.preset,advanced:p.data.showAdvanced,
          answersMeters:/88\\s*米/.test(p.data.testResult?.reply||""),
          sourceCount:p.data.testResult?.sourceCount||0,
          timings:p.data.testResult?.stages?.length||0};`, 45000)
      assert.equal(results.modelCenter.preset, 'fast')
      assert.equal(results.modelCenter.advanced, true)
      assert.equal(results.modelCenter.timings, 4)
      if (process.env.FINCLIP_STUDIO_EXPECT_VECTOR === '1') {
        assert.ok(results.modelCenter.answersMeters && results.modelCenter.sourceCount > 0)
      }
      await back()
      await back()
    }
    console.log(JSON.stringify(results, null, 2))
  } catch (error) {
    throw new Error(stage + ' · ' + error.message, { cause: error })
  } finally {
    try {
      if (saved) {
        await page('require("utils/finclip-platform").leaveOperator()')
        await service.evaluate('require("utils/runtime-store").saveState(' + JSON.stringify(saved) + ')')
      }
    } finally {
      service.close()
    }
  }
}

run().catch(error => { console.error(error.message); process.exitCode = 1 })
