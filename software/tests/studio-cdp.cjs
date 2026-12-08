async function connect(target) {
 if (target === '__studio-service-webview-bridge__') {
  const ide = await connect('index')
  const evaluate = async (expression, timeout) => ide.evaluate(`(async()=>{
   const service=document.querySelector('webview.service');
   if(!service)throw Error('Studio service webview is unavailable');
   return await service.executeJavaScript(${JSON.stringify(expression)});
  })()`, timeout)
  return {
   call: async (method) => {
    if (method === 'Runtime.enable' || method === 'Network.enable') return {}
    if (method === 'Network.emulateNetworkConditions') throw Error('Network emulation is unavailable through the Studio service bridge')
    throw Error('Unsupported Studio service bridge method: ' + method)
   },
   evaluate,
   close: () => ide.close(),
   target: { id: target, type: 'webview', title: 'Studio service webview bridge' },
   targets: ide.targets
  }
 }
 const port = Number(process.env.FINCLIP_STUDIO_CDP_PORT || 8001);
 const targets=await (await fetch('http://127.0.0.1:'+port+'/json/list')).json();
 const pages = targets.filter(t => t.type === 'page' && new URL(t.url).pathname.endsWith('/' + target + '.html'));
 const found = targets.find(t => t.id === target)
   || (target === 'index' && pages.find(t => new URL(t.url).hash.length > 1))
   || pages[0];
 if (!found) throw Error('No target '+target+' '+JSON.stringify(targets.map(t=>[t.id,t.type,t.url])));
 const socket=new WebSocket(found.webSocketDebuggerUrl);
 await new Promise((resolve,reject)=>{socket.onopen=resolve;socket.onerror=reject;});
 const pending=new Map();
 let sequence=0;
 socket.onmessage=event=>{
  const envelope=JSON.parse(event.data);
  const entry=pending.get(envelope.id);
  if (!entry) return;
  pending.delete(envelope.id);
  clearTimeout(entry.timer);
  if (envelope.error) entry.reject(new Error(envelope.error.message));
  else entry.resolve(envelope.result);
 };
 const call=(method,params={},timeout=25000)=>new Promise((resolve,reject)=>{
  const id=++sequence;
  const timer=setTimeout(()=>{pending.delete(id);reject(new Error(method+' timed out'));},timeout);
  pending.set(id,{resolve,reject,timer});
  socket.send(JSON.stringify({id,method,params}));
 });
 const evaluate=async (expression,timeout)=>{const r=await call('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true},timeout);if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);return r.result.value;};
 return {call,evaluate,close:()=>socket.close(),target:found,targets};
}

function findServiceTarget(targets) {
 const direct = targets.find(target => target.type === 'webview' && target.url.includes('/service.html?'))
 if (direct) return direct
 const inspector = targets.find(target => target.type === 'webview' && target.title.includes('/service.html?'))
 if (inspector) return { id: '__studio-service-webview-bridge__', type: 'webview', title: 'Studio service webview bridge' }
 return null
}

module.exports=connect;
module.exports.findServiceTarget=findServiceTarget;
