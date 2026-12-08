const assert = require('node:assert/strict')
const connect = require('./studio-cdp.cjs')
const { findServiceTarget } = connect

async function run() {
  const ide = await connect('index')
  const serviceTarget = findServiceTarget(ide.targets)
  if (!serviceTarget) {
    ide.close()
    throw Error('Studio app service renderer is unavailable: CDP exposes an inspector wrapper without an attached runtime target')
  }
  const service = await connect(serviceTarget.id)
  const evaluate = (code, timeout) => service.evaluate(`(async()=>{ const page=getCurrentPages().at(-1); const store=require("utils/runtime-store"); ${code} })()`, timeout)
  let saved
  let savedMessages
  let restoreState
  try {
    saved = await evaluate('return store.getState()')
    restoreState = {
      ...saved,
      chatMemory: (saved.chatMemory || []).filter(item => !String(item.id).startsWith('studio-voice-check'))
    }
    await evaluate(`store.saveState(${JSON.stringify(restoreState)})`)
    await evaluate('await new Promise((resolve,reject)=>wx.switchTab({url:"/pages/ai-assistant/index",success:resolve,fail:reject}))')
    savedMessages = await evaluate('return page.data.messages.filter(item=>!String(item.id).startsWith("studio-voice-check"))')
    const result = await evaluate(`
      if (page.route !== "pages/ai-assistant/index") throw Error("Assistant route missing");
      const voice=require("utils/global-voice");
      const platform=require("utils/finclip-platform");
      const nonce=String(Date.now()).slice(-5);
      const text="灵山"+nonce+"大佛景区有"+nonce+"大佛、九龙灌浴和"+nonce+"梵宫等景点，建议先了解开放时间，再结合当前位置规划游览路线。";
      const requests=[];
      const playbackErrors=[];
      const originalCallFunction=platform.cloud.callFunction;
      const callFunction=originalCallFunction.bind(platform.cloud);
      const warn=console.warn.bind(console);
      console.warn=(...args)=>{const text=args.map(value=>typeof value==="string"?value:JSON.stringify(value)).join(" ");if(text.includes("Inner audio playback failed")||text.includes("Voice playback failed"))playbackErrors.push(text.slice(0,500));warn(...args)};
      platform.cloud.callFunction=(options)=>{
        if(options.name==="proxy"&&options.data?.action==="tts"){
          requests.push({text:options.data.payload?.text||"",whileSpeaking:page.data.speechStatusTone==="speaking"});
        }
        return callFunction(options);
      };
      voice.setMuted(false);
      page.stopSpeaking();
      const message = { id: 'studio-voice-check-' + Date.now(), role: 'assistant', content: text };
      page.setData({messages:page.data.messages.filter(item=>!String(item.id).startsWith('studio-voice-check')).concat(message)});
      page.replayMessage({currentTarget:{dataset:{messageId:message.id}}});
      const state={started:false,finished:false,mouthFrames:[]};
      const deadline=Date.now()+45000;
      while(Date.now()<deadline){
        const isSpeaking=page.data.speechStatusTone==="speaking";
        if(isSpeaking){
          state.started=true;
          if(!state.mouthFrames.includes(page.data.mouthFrame))state.mouthFrames.push(page.data.mouthFrame);
        }else if(state.started){
          state.finished=true;
          break;
        }
        await new Promise(resolve=>setTimeout(resolve,80));
      }
      platform.cloud.callFunction=originalCallFunction;
      console.warn=warn;
      return {segmentLimit:15,requests,playbackErrors,...state,
        status:page.data.speechStatusTone,voiceTip:page.data.voiceTip};
    `, 55000)
    assert.ok(result.started && result.finished, JSON.stringify(result))
    assert.ok(result.requests.length > 1, JSON.stringify(result))
    assert.ok(result.requests.every(request => request.text.length <= result.segmentLimit), JSON.stringify(result))
    assert.ok(result.requests.slice(1).some(request => request.whileSpeaking), JSON.stringify(result))
    assert.ok(result.mouthFrames.some(frame => frame > 0))
    assert.equal(result.voiceTip, '')
    console.log(JSON.stringify(result, null, 2))
  } finally {
    try {
      if (saved) await evaluate(`page?.stopSpeaking?.(); page?.setData?.({messages:${JSON.stringify(savedMessages || [])}}); store.saveState(${JSON.stringify(restoreState)}); require("utils/global-voice").setMuted(${Boolean(saved.assistantSettings?.globalMuted)})`)
    } finally {
      service.close()
      ide.close()
    }
  }
}

run().catch(error => { console.error(error.message); process.exitCode = 1 })
