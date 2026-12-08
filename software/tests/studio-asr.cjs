const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const connect = require('./studio-cdp.cjs')
const { findServiceTarget } = connect

async function run() {
  const audio = fs.readFileSync(path.join(__dirname, '../miniprogram/assets/audio/lingshan/lingshan-buddha.mp3')).toString('base64')
  const ide = await connect('index')
  const serviceTarget = findServiceTarget(ide.targets)
  if (!serviceTarget) {
    ide.close()
    throw Error('Studio app service renderer is unavailable: CDP exposes an inspector wrapper without an attached runtime target')
  }
  const service = await connect(serviceTarget.id)
  try {
    await service.evaluate('new Promise((resolve,reject)=>wx.switchTab({url:"/pages/ai-assistant/index",success:resolve,fail:reject}))')
    const result = await service.evaluate(`(async()=>{
      const page=getCurrentPages().at(-1);
      if(page.route!=="pages/ai-assistant/index")throw Error("Assistant route missing");
      const files=require("utils/audio");
      const filename=await files.writeAudioFile(${JSON.stringify(audio)},"mp3","finclip-asr-");
      const previous=page.data.inputValue;
      const messages=page.data.messages.length;
      try{
        page.setData({recording:true,inputValue:""});
        await page.acceptRecording({tempFilePath:filename});
        const text=page.data.inputValue;
        return {
          fixture:"lingshan-buddha.mp3",
          characters:text.length,
          matchesTopic:/灵山|大佛/.test(text),
          editable:page.data.voiceTip.includes("编辑"),
          sentAutomatically:page.data.messages.length!==messages,
          recording:page.data.recording,
          transcribing:page.data.transcribing
        };
      }finally{
        files.removeAudioFile(filename);
        page.setData({inputValue:previous});
      }
    })()`, 35000)
    assert.ok(result.characters > 0 && result.matchesTopic, JSON.stringify(result))
    assert.ok(result.editable)
    assert.equal(result.sentAutomatically, false)
    assert.equal(result.recording, false)
    assert.equal(result.transcribing, false)
    console.log(JSON.stringify(result, null, 2))
  } finally {
    service.close()
    ide.close()
  }
}

run().catch(error => { console.error(error.message); process.exitCode = 1 })
