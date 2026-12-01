import nativeClient from '../extension/native-client.js'
export const native=(message,options)=>nativeClient.request(message,options)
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
