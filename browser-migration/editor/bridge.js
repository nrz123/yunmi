export function native(message,{signal,onProgress}={}){return new Promise((resolve,reject)=>{
 const port=chrome.runtime.connectNative('com.yunmi.collector');let done=false
 const finish=(error,result)=>{if(done)return;done=true;clearTimeout(timer);signal?.removeEventListener('abort',abort);try{port.disconnect()}catch{};error?reject(error):resolve(result)}
 const abort=()=>finish(Error('TASK_CANCELLED'))
 const timer=setTimeout(()=>finish(Error('本地服务响应超时')),15*60*1000)
 if(signal?.aborted){abort();return}
 signal?.addEventListener('abort',abort,{once:true})
 port.onMessage.addListener(r=>{
  if(r?.type==='progress'){onProgress?.(r.progress);return}
  r?.ok?finish(null,r):finish(Error(r?.error||'本地服务错误'))
 })
 port.onDisconnect.addListener(()=>finish(Error(chrome.runtime.lastError?.message||'本地服务已断开')))
 port.postMessage(message)
})}
export async function pageCommand(tabId,type,args={}){
 if(!Number.isInteger(tabId))throw Error('未绑定目标网页')
 const send=()=>chrome.tabs.sendMessage(tabId,{type,...args})
 try{return unwrap(await send())}
 catch(error){
  if(!/Receiving end does not exist|Could not establish connection|message port closed/i.test(error.message))throw error
  await chrome.scripting.executeScript({target:{tabId},files:['dom-core.js','content.js']})
  return unwrap(await send())
 }
}
function unwrap(r){if(!r?.ok)throw Error(r?.error||'网页未就绪');return r.value}
export function download(data,name){const url=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}));const a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)}
export function chooseFile(){return new Promise(resolve=>{const input=document.createElement('input');input.type='file';input.accept='.json,application/json';input.onchange=async()=>{try{resolve(JSON.parse(await input.files[0].text()))}catch{resolve(null)}};input.oncancel=()=>resolve(null);input.click()})}

export function downloadBlob(blob,name){const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)}
