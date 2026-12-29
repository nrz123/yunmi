const fs=require('node:fs/promises'),path=require('node:path'),crypto=require('node:crypto')
const {spawn}=require('node:child_process')
function normalizeCaptureOrigin(value){
 if(!value)return ''
 const u=new URL(String(value).trim())
 if(!['http:','https:'].includes(u.protocol)||u.username||u.password||u.pathname!=='/'||u.search||u.hash)throw Error('MSE_ORIGIN_REQUIRED')
 return u.origin
}
function installMseCapture({origin,limit=64*1024*1024}){
 if(window.top!==window||location.origin!==origin||typeof MediaSource==='undefined'||globalThis.__yunmiClearMse)return
 const urls=new Map(),sources=new WeakMap()
 let used=0,protectedPage=false
 const discard=(record,reason)=>{
  if(record.error)return
  record.error=reason
  for(const t of record.tracks){used-=t.size+(t.pending?.byteLength||0);t.size=0;t.parts=[];t.pending=null;t.blob=null}
 }
 const block=()=>{protectedPage=true;for(const record of new Set(urls.values()))discard(record,'MSE_PROTECTED_MEDIA')}
 document.addEventListener('encrypted',block,true)
 // Observe use of EME without changing its outcome or recording keys.
 const setMediaKeys=HTMLMediaElement.prototype.setMediaKeys
 if(typeof setMediaKeys==='function')HTMLMediaElement.prototype.setMediaKeys=function(keys){
  if(keys)block()
  return Reflect.apply(setMediaKeys,this,arguments)
 }
 function track(source,record){
  const add=source.addSourceBuffer
  source.addSourceBuffer=function(mime){
   const buffer=Reflect.apply(add,this,arguments)
   if(this!==source)return buffer
   const type=String(mime).split(';')[0].trim().toLowerCase()
   if(!/^(video|audio)\/(mp4|webm)$/.test(type)||record.tracks.length>=4){discard(record,'MSE_UNSUPPORTED_TRACK');return buffer}
   const t={type,parts:[],size:0,pending:null}
   record.tracks.push(t)
   const append=buffer.appendBuffer
   buffer.appendBuffer=function(data){
    // Snapshot input synchronously, but commit only after successful updateend.
    // Once capture is rejected, playback still proceeds normally.
    let bytes=null
    if(this===buffer&&!record.error&&!protectedPage){
     try{
      const view=ArrayBuffer.isView(data)?new Uint8Array(data.buffer,data.byteOffset,data.byteLength):new Uint8Array(data)
      if(!view.byteLength||used+view.byteLength>limit||t.parts.length>=4096)discard(record,'MSE_CAPTURE_LIMIT')
      else bytes=view.slice()
     }catch{discard(record,'MSE_CAPTURE_FAILED')}
    }
    const result=Reflect.apply(append,this,arguments)
    if(bytes&&!record.error){t.blob=null;t.pending=bytes;used+=bytes.byteLength}
    return result
   }
   buffer.addEventListener('updateend',()=>{
    if(t.pending&&!record.error){t.parts.push(t.pending);t.size+=t.pending.byteLength;t.pending=null}
   })
   for(const event of ['error','abort'])buffer.addEventListener(event,()=>discard(record,'MSE_BUFFER_ERROR'))
   // Editing/replacing an already buffered timeline is not safely reconstructible
   // just by concatenating its original appends.
   for(const method of ['remove','changeType']){
    const fn=buffer[method]
    if(typeof fn==='function')buffer[method]=function(){
     if(this===buffer)discard(record,'MSE_TIMELINE_CHANGED')
     return Reflect.apply(fn,this,arguments)
    }
   }
   return buffer
  }
  source.addEventListener('sourceended',()=>{record.ended=true})
  source.addEventListener('sourceclose',()=>{if(!record.ended)discard(record,'MSE_SOURCE_CLOSED')})
 }
 const create=URL.createObjectURL
 URL.createObjectURL=function(value){
  const url=Reflect.apply(create,this,arguments)
  if(value instanceof MediaSource&&!protectedPage&&urls.size<16){
   let record=sources.get(value)
   if(!record){
    record={tracks:[],ended:false,error:null,source:value}
    sources.set(value,record)
    track(value,record)
   }
   urls.set(url,record)
  }
  return url
 }
 function inspect(url){
  const r=urls.get(url)
  if(!r)return {known:false}
  if(protectedPage||Array.from(document.querySelectorAll('video,audio')).some(v=>v.mediaKeys)){
   block();return {known:true,error:'MSE_PROTECTED_MEDIA'}
  }
  if(r.error)return {known:true,error:r.error}
  return {known:true,ready:r.ended&&r.source.readyState==='ended'&&r.tracks.length>0&&r.tracks.every(t=>t.size>0&&!t.pending),tracks:r.tracks.map(t=>({type:t.type,size:t.size}))}
 }
 async function chunk(url,index,offset,length){
  const info=inspect(url)
  if(!info.ready||info.error)throw Error(info.error||'MSE_INCOMPLETE')
  const track=urls.get(url).tracks[index]
  if(!track||!Number.isSafeInteger(offset)||offset<0||offset>=track.size||!Number.isSafeInteger(length)||length<1||length>1024*1024)throw Error('MSE_INVALID_CHUNK')
  track.blob??=new Blob(track.parts)
  const blob=track.blob.slice(offset,offset+length)
  return new Promise((resolve,reject)=>{
   const reader=new FileReader()
   reader.onload=()=>resolve(String(reader.result).split(',')[1])
   reader.onerror=()=>reject(Error('MSE_READ_FAILED'))
   reader.readAsDataURL(blob)
  })
 }
 Object.defineProperty(globalThis,'__yunmiClearMse',{value:Object.freeze({inspect,chunk}),configurable:false,writable:false})
}
function ffmpeg(args,{timeout=120000}={}){
 return new Promise((resolve,reject)=>{
  const child=spawn(require('@ffmpeg-installer/ffmpeg').path,['-nostdin',...args],{windowsHide:true,stdio:['ignore','ignore','pipe']})
  let stderr='',timedOut=false
  const timer=setTimeout(()=>{timedOut=true;child.kill()},timeout)
  child.stderr.on('data',d=>{stderr=(stderr+d.toString()).slice(-16000)})
  child.once('error',e=>{clearTimeout(timer);reject(e)})
  child.once('close',code=>{clearTimeout(timer);if(code===0&&!timedOut)resolve(stderr);else reject(Error(timedOut?'MSE_MUX_TIMEOUT':'MSE_MUX_FAILED: '+stderr.slice(-500)))})
 })
}
function assertClear(data,type){
 // Conservative fail-closed checks for common encrypted MP4/WebM markers.
 // This is an extra guard, not a universal DRM detector.
 if(type.endsWith('/mp4')&&['pssh','encv','enca','senc','tenc','saiz','saio'].some(x=>data.includes(Buffer.from(x))))throw Error('MSE_PROTECTED_OR_UNSUPPORTED')
 if(type.endsWith('/webm')&&data.includes(Buffer.from([0x50,0x35])))throw Error('MSE_PROTECTED_OR_UNSUPPORTED')
}
async function collectMse(adapter,url){
 const page=adapter.page
 if(!adapter.mseOrigin||new URL(page.url()).origin!==adapter.mseOrigin)return null
 const inspect=()=>page.evaluate(url=>globalThis.__yunmiClearMse?.inspect(url)||{known:false},url)
 let info=await inspect()
 if(!info.known)return null
 const deadline=Date.now()+(adapter.mseWaitMs??60000)
 let reported=-1
 while(!info.ready&&!info.error&&Date.now()<deadline){
  const bytes=info.tracks.reduce((n,t)=>n+t.size,0)
  if(bytes!==reported){adapter.onProgress?.({media:'mse',bytes});reported=bytes}
  await page.waitForTimeout(250);info=await inspect()
  if(!info.known)throw Error('MSE_SOURCE_LOST')
 }
 if(info.error)throw Error(info.error)
 if(!info.ready)throw Error('MSE_INCOMPLETE')
 const total=info.tracks.reduce((n,t)=>n+t.size,0)
 if(!Number.isSafeInteger(total)||total<1||total>64*1024*1024||info.tracks.length>4)throw Error('MSE_CAPTURE_LIMIT')
 const formats=new Set(info.tracks.map(t=>t.type.split('/')[1]))
 if(formats.size!==1)throw Error('MSE_MIXED_CONTAINERS')
 const ext=[...formats][0]
 if(!['mp4','webm'].includes(ext))throw Error('MSE_UNSUPPORTED_TRACK')
 await fs.mkdir(adapter.assetDir,{recursive:true,mode:0o700})
 const tmp=await fs.mkdtemp(path.join(adapter.assetDir,'.mse-'))
 try{
  const args=[]
  for(let i=0;i<info.tracks.length;i++){
   const t=info.tracks[i],chunks=[]
   for(let offset=0;offset<t.size;){
    const encoded=await page.evaluate(({url,i,offset})=>globalThis.__yunmiClearMse.chunk(url,i,offset,1024*1024),{url,i,offset})
    const part=Buffer.from(encoded,'base64')
    if(!part.length||offset+part.length>t.size)throw Error('MSE_INVALID_CHUNK')
    chunks.push(part);offset+=part.length
   }
   const data=Buffer.concat(chunks)
   assertClear(data,t.type)
   const input=path.join(tmp,'track-'+i+'.'+ext)
   await fs.writeFile(input,data,{mode:0o600})
   args.push('-protocol_whitelist','file,pipe','-f',ext==='mp4'?'mov':'matroska','-i',input)
  }
  const last=await inspect()
  if(last.error||!last.ready||JSON.stringify(last.tracks)!==JSON.stringify(info.tracks))throw Error(last.error||'MSE_INCOMPLETE')
  // Only remux the authorized clear tracks; no decryption flags or external URLs.
  const output=path.join(tmp,'output.'+ext)
  for(let i=0;i<info.tracks.length;i++)args.push('-map',i+':v?','-map',i+':a?')
  await ffmpeg(['-hide_banner','-loglevel','error','-xerror',...args,'-c','copy','-y',output])
  const body=await fs.readFile(output)
  if(!body.length||body.length>70*1024*1024)throw Error('MSE_INVALID_OUTPUT')
  const hash=crypto.createHash('sha256').update(body).digest('hex'),name=hash+'.'+ext
  await fs.rename(output,path.join(adapter.assetDir,name))
  return {value:(adapter.assetPrefix?adapter.assetPrefix+'/':'')+name,mediaType:'video/'+ext,mediaBytes:body.length,mediaMethod:'mse'}
 }finally{await fs.rm(tmp,{recursive:true,force:true})}
}
module.exports={normalizeCaptureOrigin,installMseCapture,collectMse,ffmpeg}
