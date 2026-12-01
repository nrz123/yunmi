/* A picker belongs to a live UI document, not a one-off message. */
(function(root){
function createSession({onLost}={}){
 let port=null
 let pending=null
 function stop(){
  const p=port;port=null
  if(pending){pending(Error('选择连接已关闭'));pending=null}
  try{p?.disconnect()}catch{}
 }
 async function start(tabId){
  stop()
  await chrome.scripting.executeScript({target:{tabId,frameIds:[0]},files:['dom-core.js','content.js']})
  return new Promise((resolve,reject)=>{
   const p=chrome.tabs.connect(tabId,{name:'yunmi-picker-v1',frameId:0})
   port=p
   let ready=false
   const timeout=setTimeout(()=>{if(port===p)stop()},10000)
   pending=e=>{clearTimeout(timeout);reject(e)}
   p.onMessage.addListener(m=>{
    if(port!==p||ready)return
    if(m?.type==='ready'){
     ready=true;clearTimeout(timeout);pending=null;resolve()
    }
   })
   p.onDisconnect.addListener(()=>{
    const error=chrome.runtime.lastError?.message
    if(port!==p)return
    port=null;clearTimeout(timeout)
    if(!ready){const rejectPending=pending;pending=null;rejectPending?.(Error(error||'网页选择连接未建立'))}
    else onLost?.()
   })
   try{p.postMessage({type:'start'})}catch(e){stop()}
  })
 }
 return {start,stop}
}
const api={createSession}
if(typeof module!=='undefined'&&module.exports)module.exports=api
else root.YunmiPickerSession=Object.freeze(api)
})(globalThis)
