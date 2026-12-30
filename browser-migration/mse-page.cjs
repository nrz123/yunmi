function installMseCapture({origin,limit=64*1024*1024}){
 if(window.top!==window||location.origin!==origin||typeof MediaSource==='undefined'||globalThis.__yunmiClearMse)return
 const urls=new Map(),sources=new WeakMap()
 let used=0,protectedPage=false
 const discard=(record,reason)=>{
  if(record.error)return
  record.error=reason
  for(const t of record.tracks){used-=t.size-t.sent+(t.pending?.byteLength||0);t.parts=[];t.pending=null}
 }
 const block=()=>{protectedPage=true;for(const record of new Set(urls.values()))discard(record,'MSE_PROTECTED_MEDIA')}
 document.addEventListener('encrypted',block,true)
 // Observe use of EME without changing its outcome or recording keys.
 const setMediaKeys=HTMLMediaElement.prototype.setMediaKeys
 if(typeof setMediaKeys==='function')HTMLMediaElement.prototype.setMediaKeys=function(keys){
  if(keys)block()
  return Reflect.apply(setMediaKeys,this,arguments)
 }
 function audioHeader(bytes,type){
  if(type==='audio/mp4')return bytes.length>=8&&String.fromCharCode(...bytes.subarray(4,8))==='ftyp'
  return bytes[0]===0x1a&&bytes[1]===0x45&&bytes[2]===0xdf&&bytes[3]===0xa3
 }
 function track(source,record){
  // Preserve the original per-source HE-AAC fallback for legacy players.
  // Leave the browser's static codec probe untouched.
  source.isTypeSupported=mime=>!String(mime).includes('mp4a.40.5')&&MediaSource.isTypeSupported(mime)
  const add=source.addSourceBuffer
  source.addSourceBuffer=function(mime){
   const buffer=Reflect.apply(add,this,arguments)
   if(this!==source)return buffer
   const type=String(mime).split(';')[0].trim().toLowerCase()
   if(!/^(video|audio)\/(mp4|webm)$/.test(type)||record.tracks.length>=4){discard(record,'MSE_UNSUPPORTED_TRACK');return buffer}
   const heAAC=type.endsWith('/mp4')&&/mp4a\.40\.(5|29)\b/i.test(mime)
   const t={type,buffer,heAAC,parts:[],size:0,sent:0,pending:null,start:null,through:0,clips:[]}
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
    if(bytes&&!record.error){t.pending=bytes;used+=bytes.byteLength}
    return result
   }
   buffer.addEventListener('updateend',()=>{
    if(!t.pending||record.error)return
    // A standalone audio file can start a new local clock in this same
    // SourceBuffer. A normal media fragment (moof/Cluster) is not a new file.
    if(type.startsWith('audio/')&&t.through&&audioHeader(t.pending,type)){
     const time=buffer.mode==='sequence'?t.through:buffer.timestampOffset
     if(time>0){
      if(t.clips.length>=15||Math.abs(time-t.through)>0.1)return discard(record,'MSE_AUDIO_TIMELINE')
      t.clips.push({at:t.size,time})
     }
    }
    t.parts.push(t.pending)
    t.size+=t.pending.byteLength
    t.pending=null
    if(Number.isFinite(source.duration))record.duration=Math.max(record.duration,source.duration)
    const ranges=buffer.buffered
    if(ranges.length&&t.start===null){
     t.start=ranges.start(0)
     // Allow deliberate leading silence but keep rejecting a missing prefix.
     if(Math.abs(t.start-buffer.timestampOffset)<0.1)t.through=t.start
    }
    for(let i=0;i<ranges.length;i++){
     if(ranges.start(i)>t.through+0.1)break
     t.through=Math.max(t.through,ranges.end(i))
    }
   })
   for(const event of ['error','abort'])buffer.addEventListener(event,()=>discard(record,'MSE_BUFFER_ERROR'))
   // Players may evict a captured prefix to keep their playback buffer small.
   // Replacing a range or changing codecs cannot be reproduced by concatenation.
   for(const method of ['remove','changeType']){
    const fn=buffer[method]
    if(typeof fn==='function')buffer[method]=function(){
     const [start,end]=arguments
     const eviction=method==='remove'&&start===0&&end<=t.through&&end<=record.playback?.player.currentTime
     if(this===buffer&&!eviction)discard(record,'MSE_TIMELINE_CHANGED')
     return Reflect.apply(fn,this,arguments)
    }
   }
   return buffer
  }
  source.addEventListener('sourceended',()=>{
   record.ended=true
   record.active=Array.from(source.activeSourceBuffers)
  })
  source.addEventListener('sourceopen',()=>{record.ended=false})
  source.addEventListener('sourceclose',()=>{if(!record.ended)discard(record,'MSE_SOURCE_CLOSED')})
 }
 const create=URL.createObjectURL
 URL.createObjectURL=function(value){
  const url=Reflect.apply(create,this,arguments)
  if(value instanceof MediaSource&&!protectedPage){
   if(urls.size>=16){
    for(const [key,r] of urls)if(r.done||r.error||r.source.readyState==='closed')urls.delete(key)
    if(urls.size>=16)return url
   }
   let record=sources.get(value)
   if(!record){
    record={tracks:[],duration:0,ended:false,error:null,source:value}
    sources.set(value,record)
    track(value,record)
   }
   urls.set(url,record)
  }
  return url
 }
 function inspect(url,advance=false){
  const r=urls.get(url)
  if(!r)return {known:false}
  if(protectedPage||Array.from(document.querySelectorAll('video,audio')).some(v=>v.mediaKeys))block()
  if(r.error)return {known:true,error:r.error}
  // Keep the original indices while draining. A player can retire a
  // language track and replace it before extraction starts.
  const active=r.source.readyState==='closed'&&r.ended?r.active:Array.from(r.source.activeSourceBuffers)
  const tracks=r.tracks.map(t=>{
   const {type,size,buffer,start,heAAC,clips}=t
   const enabled=active.includes(buffer)&&buffer.audioTracks?.length?
    Array.from(buffer.audioTracks).findIndex(a=>a.enabled):undefined
   return {type,size,start,heAAC,clips,enabled,active:active.includes(buffer)}
  })
  const attached=v=>v.isConnected&&(v.currentSrc||v.src)===url
  const player=r.playback?.player || Array.from(document.querySelectorAll('video,audio')).find(attached)
  // A preloaded, closed stream needs no playback. Once we have started
  // a player, let it reach its own ended event, as in the original preload.
  const finished=player?.ended||r.playback?.ended||(!r.playback&&r.source.readyState==='ended')
  const playing=r.tracks.filter((_,i)=>tracks[i].active)
  if(finished&&!playing.length)return {known:true,error:'MSE_INCOMPLETE'}
  if(finished&&playing.every(t=>t.size>0&&!t.pending)){
   if(Number.isFinite(r.source.duration))r.duration=Math.max(r.duration,r.source.duration)
   if(!(r.duration>0)||playing.some(t=>t.through+0.3<r.duration))discard(r,'MSE_INCOMPLETE')
   return {known:true,ready:!r.error,error:r.error,tracks}
  }
  if(advance && !finished){
   if(!player||!attached(player))discard(r,'MSE_SOURCE_LOST')
   else if(player.error)discard(r,'MSE_PLAYBACK_ERROR')
   else advancePlayer(r,player)
  }
  return {known:true,ready:false,error:r.error,tracks}
 }

 // Only an explicit VIDEO extraction drives playback. A poll owns the clock,
 // so a failed task cannot leave a setInterval running on the page.
 function advancePlayer(r,v){
  if(!r.playback){
   const state=r.playback={player:v,paused:v.paused,muted:v.muted,loop:v.loop,end:0,next:0}
   state.onEnd=()=>{state.ended=true}
   v.addEventListener('ended',state.onEnd,{once:true})
  }
  const state=r.playback
  if(performance.now()<state.next)return
  state.next=performance.now()+1000
  v.muted=true
  v.loop=false
  if(v.paused)v.play().catch(error=>{
   if(r.playback===state&&error.name!=='AbortError')discard(r,'MSE_PLAYBACK_ERROR')
  })
  if(v.seeking)return
  const buffered=v.buffered
  for(let i=0;i<buffered.length;i++){
   const end=buffered.end(i)
   if(buffered.start(i)>v.currentTime+0.1||end<=v.currentTime)continue
   if(end-state.end>2 && end-2>v.currentTime){
    state.end=end
    v.currentTime=end-2
   }
   break
  }
 }
 function finish(url,ok){
  const r=urls.get(url)
  if(!r)return
  const state=r.playback
  r.playback=null
  r.done=ok
  if(state){
   const v=state.player
   v.removeEventListener('ended',state.onEnd)
   if(state.paused&&(v.currentSrc||v.src)===url)v.pause()
   v.loop=state.loop
   v.muted=state.muted
  }
  if(!ok)discard(r,'MSE_INCOMPLETE')
 }
 // Drain each committed byte once. The native side supplies a monotonically
 // increasing offset and persists the data before asking for the next chunk.
 async function chunk(url,index,offset,length){
  const r=urls.get(url),t=r?.tracks[index]
  if(!t||r.error||offset!==t.sent||!Number.isSafeInteger(length)||length<1||length>1024*1024||offset+length>t.size)
   throw Error(r?.error||'MSE_INVALID_CHUNK')
  const bytes=new Uint8Array(length)
  for(let pos=0;pos<length;){
   const part=t.parts[0],n=Math.min(part.length,length-pos)
   bytes.set(part.subarray(0,n),pos)
   if(n===part.length)t.parts.shift()
   else t.parts[0]=part.subarray(n)
   pos+=n
  }
  t.sent+=length
  used-=length
  return new Promise((resolve,reject)=>{
   const reader=new FileReader()
   reader.onload=()=>resolve(String(reader.result).split(',')[1])
   reader.onerror=()=>reject(Error('MSE_READ_FAILED'))
   reader.readAsDataURL(new Blob([bytes]))
  })
 }
 Object.defineProperty(globalThis,'__yunmiClearMse',{value:Object.freeze({inspect,chunk,finish}),configurable:false,writable:false})
}
module.exports={installMseCapture}
