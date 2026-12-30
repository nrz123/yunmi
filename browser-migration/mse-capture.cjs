const fs=require('node:fs/promises'),path=require('node:path'),crypto=require('node:crypto')
const {spawn}=require('node:child_process')
const {createReadStream}=require('node:fs')
const {normalizeCaptureOrigin}=require('./media-origin.cjs')
const {installMseCapture}=require('./mse-page.cjs')

function ffmpeg(args,{timeout=120000,signal}={}){
 return new Promise((resolve,reject)=>{
  const child=spawn(require('@ffmpeg-installer/ffmpeg').path,['-nostdin',...args],{signal,windowsHide:true,stdio:['ignore','ignore','pipe']})
  let stderr='',timedOut=false
  const timer=setTimeout(()=>{timedOut=true;child.kill()},timeout)
  child.stderr.on('data',d=>{stderr=(stderr+d.toString()).slice(-16000)})
  child.once('error',e=>{clearTimeout(timer);reject(e)})
  child.once('close',code=>{clearTimeout(timer);if(code===0&&!timedOut)resolve(stderr);else reject(Error(timedOut?'MSE_MUX_TIMEOUT':'MSE_MUX_FAILED: '+stderr.slice(-500)))})
 })
}
// Check container metadata, not random compressed frame bytes. Reject
// unsupported headers and never send an encrypted track to the muxer.
async function assertClear(file,ext,size){
 const handle=await fs.open(file,'r')
 const read=async(pos,n)=>{
  const buffer=Buffer.alloc(n)
  if((await handle.read(buffer,0,n,pos)).bytesRead!==n)throw Error('MSE_INCOMPLETE')
  return buffer
 }
 const reject=()=>{throw Error('MSE_PROTECTED_OR_UNSUPPORTED')}
 try{
  if(ext==='webm'){
   const data=await read(0,Math.min(size,2*1024*1024))
   const first=data.indexOf(Buffer.from('1f43b675','hex'))
   const header=data.subarray(0,first)
   if(first<0||!header.includes(Buffer.from('1654ae6b','hex'))||header.includes(Buffer.from('5035','hex')))reject()
   return false
  }
  let boxes=0,aac=false
  for(let pos=0;pos<size;){
   if(++boxes>50000)reject()
   const h=await read(pos,8)
   let length=h.readUInt32BE()||size-pos
   if(length===1)length=Number((await read(pos+8,8)).readBigUInt64BE())
   if(length<8||pos+length>size)reject()
   if(h.toString('latin1',4)!=='mdat'){
    if(length>16*1024*1024)reject()
    const meta=await read(pos,length)
    if(h.toString('latin1',4)==='moov'&&meta.includes('mp4a'))aac=true
    if(['pssh','encv','enca','senc','tenc','saiz','saio'].some(x=>meta.includes(x)))reject()
   }
   pos+=length
  }
  return aac
 }finally{await handle.close()}
}
const MiB=1024*1024
const maxBytes=1024*MiB
function checkClips(meta){
 const {type,size,clips}=meta
 if(!Array.isArray(clips)||clips.length>15||(clips.length&&!type.startsWith('audio/')))throw Error('MSE_AUDIO_TIMELINE')
 // New files are opened only at verified append boundaries. The page
 // never supplies a path or a command-line argument.
 let pos=0,time=meta.start??0
 for(const c of clips){
  if(!Number.isSafeInteger(c.at)||c.at<=pos||c.at>=size||!Number.isFinite(c.time)||c.time<=time||c.time>7200)
   throw Error('MSE_AUDIO_TIMELINE')
  pos=c.at
  time=c.time
 }
}

async function captureTracks(adapter,url,tmp,inspect,info){
 const {page,signal,mseWaitMs=60000}=adapter
 const limit=Date.now()+2*3600000
 let idle=Date.now()+mseWaitMs,reported=-1
 const tracks=[]
 function check(){
  if(signal?.aborted)throw Error('TASK_CANCELLED')
  if(Date.now()>=limit)throw Error('MSE_TIME_LIMIT')
  if(Date.now()>=idle)throw Error('MSE_INCOMPLETE')
 }
 while(true){
  check()
  if(!info.known)throw Error('MSE_SOURCE_LOST')
  if(info.error)throw Error(info.error)
  if(info.tracks.length>4||info.tracks.length<tracks.length)throw Error('MSE_UNSUPPORTED_TRACK')
  let total=0
  for(const [i,meta] of info.tracks.entries()){
   const {type,size,clips}=meta
   if(!/^(video|audio)\/(mp4|webm)$/.test(type))throw Error('MSE_UNSUPPORTED_TRACK')
   if(!Number.isSafeInteger(size)||size<0||(total+=size)>maxBytes)throw Error('MSE_CAPTURE_LIMIT')
   const t=tracks[i]??={type,size:0,parts:[]}
   if(type!==t.type||size<t.size)throw Error('MSE_TIMELINE_CHANGED')
   checkClips(meta)
   while(t.size<size){
    check()
    const n=t.parts.length
    if(!n||clips[n-1]?.at===t.size)
     t.parts.push({file:path.join(tmp,'track-'+i+'-'+n),time:n?clips[n-1].time:0,size:0})
    const part=t.parts.at(-1)
    const length=Math.min((clips[t.parts.length-1]?.at??size)-t.size,MiB)
    if(length<1)throw Error('MSE_AUDIO_TIMELINE')
    const encoded=await page.evaluate(args=>globalThis.__yunmiClearMse.chunk(...args),[url,i,t.size,length])
    const data=Buffer.from(encoded,'base64')
    if(data.length!==length)throw Error('MSE_INVALID_CHUNK')
    await fs.appendFile(part.file,data,{mode:0o600,signal})
    t.size+=length
    part.size+=length
    idle=Date.now()+mseWaitMs
   }
   if(info.ready&&meta.active){
    if(!Number.isFinite(meta.start)||meta.start<0||meta.start>7200||t.parts.length!==clips.length+1)
     throw Error('MSE_AUDIO_TIMELINE')
    if(meta.enabled!==undefined&&(!Number.isInteger(meta.enabled)||meta.enabled< -1||meta.enabled>255))
     throw Error('MSE_AUDIO_TRACK')
    t.parts[0].time=meta.start
    t.active=true
    t.enabled=meta.enabled
    t.heAAC=meta.heAAC===true
   }
  }
  if(total!==reported){adapter.onProgress?.({media:'mse',bytes:total});reported=total}
  if(info.ready){
   const audio=t=>t.type.startsWith('audio/')
   const selected=tracks.filter(t=>t.active&&(!audio(t)||t.enabled!==-1))
   if(!selected.length)throw Error('MSE_INCOMPLETE')
   if(tracks.some(audio)&&!selected.some(audio))throw Error('MSE_AUDIO_TRACK')
   const last=await inspect()
   if(last.error||!last.ready||JSON.stringify(last.tracks)!==JSON.stringify(info.tracks))throw Error(last.error||'MSE_INCOMPLETE')
   return selected
  }
  await page.waitForTimeout(200)
  info=await inspect(true)
 }
}

// Inputs here are independent audio files with their own timestamps. Decode
// each with its own header, then join their samples on the browser timeline.
async function joinAudio(track,ext,signal){
 const inputs=[],filters=[],labels=[]
 for(const [i,part] of track.parts.entries()){
  const next=track.parts[i+1]
  inputs.push(...inputArgs(part.file,ext))
  const trim=next?'apad=pad_len=4800,atrim=duration='+(next.time-part.time).toFixed(6)+',':''
  filters.push('['+i+':a:'+(track.enabled??0)+']aresample=48000,'+trim+'asetpts=N/SR/TB[a'+i+']')
  labels.push('[a'+i+']')
 }
 filters.push(labels.join('')+'concat=n='+labels.length+':v=0:a=1[a]')
 const output=track.parts[0].file+'-joined.'+ext
 const codec=ext==='mp4'?['-c:a','aac','-profile:a','aac_low']:['-c:a','libopus']
 await ffmpeg(['-hide_banner','-loglevel','error','-xerror',...inputs,'-filter_complex',filters.join(';'),
  '-map','[a]',...codec,'-b:a','192k','-y',output],{signal,timeout:600000})
 return output
}

function inputArgs(file,ext){
 return ['-protocol_whitelist','file,pipe','-f',ext==='mp4'?'mov':'matroska','-i',file]
}

// Some sites declare AAC-LC or omit the profile even when the decoder
// detects SBR. Probe only AAC-bearing MP4s, after the protection checks.
async function highEfficiency(file,index=0,signal){
 const info=await ffmpeg(['-hide_banner','-nostats','-xerror',...inputArgs(file,'mp4'),
  '-map','0:a:'+index,'-frames:a','1','-f','null','-'],{signal,timeout:15000}).catch(error=>{
   if(signal?.aborted)throw error
   throw Error('MSE_AUDIO_DECODE',{cause:error})
  })
 return /Audio: aac \(HE-AAC(?:v2)?\)/i.test(info)
}

async function mux(adapter,tmp,tracks){
 const ext=tracks[0].type.split('/')[1]
 const args=[],maps=[]
 adapter.onProgress?.({media:'mux'})
 const origin=Math.min(...tracks.map(t=>t.parts[0].time))
 let heAAC=false
 for(const [i,t] of tracks.entries()){
  if(!t.type.endsWith('/'+ext))throw Error('MSE_MIXED_CONTAINERS')
  let aac=false
  for(const part of t.parts)if(await assertClear(part.file,ext,part.size))aac=true
  const joined=t.parts.length>1
  if(joined)adapter.onProgress?.({media:'audio',track:i+1})
  const file=joined?await joinAudio(t,ext,adapter.signal):t.parts[0].file
  const delay=t.parts[0].time-origin
  if(delay>0)args.push('-itsoffset',delay.toFixed(6))
  args.push(...inputArgs(file,ext))
  if(t.type.startsWith('video/'))maps.push('-map',i+':v?')
  if(t.enabled===-1)continue
  const channel=joined?0:t.enabled
  maps.push('-map',i+':a'+(channel===undefined?'?':':'+channel))
  if(!joined&&(t.heAAC||(aac&&await highEfficiency(file,channel,adapter.signal))))heAAC=true
 }
 const output=path.join(tmp,'output.'+ext)
 // Keep MP4 fragmented. Flattening can drop the final video sample when
 // the input lacks a final sample duration. Bundled FFmpeg gates MP4 Opus.
 // Delaying the MP4 header preserves the real start time of each input.
 const options=ext==='mp4'?['-movflags','frag_keyframe+delay_moov+default_base_moof','-strict','-2']:[]
 const audio=heAAC?['-c:a','aac','-profile:a','aac_low','-b:a','192k']:['-c:a','copy']
 await ffmpeg(['-hide_banner','-loglevel','error','-xerror',...args,...maps,'-c:v','copy',...audio,
  '-disposition:a','0','-disposition:a:0','default',...options,'-y',output],
  {signal:adapter.signal,timeout:heAAC?600000:120000})
 const {size}=await fs.stat(output)
 if(!size||size>maxBytes+16*MiB)throw Error('MSE_INVALID_OUTPUT')
 const hash=crypto.createHash('sha256')
 for await(const part of createReadStream(output,{signal:adapter.signal}))hash.update(part)
 const name=hash.digest('hex')+'.'+ext
 await fs.rename(output,path.join(adapter.assetDir,name))
 return {value:(adapter.assetPrefix?adapter.assetPrefix+'/':'')+name,mediaType:'video/'+ext,mediaBytes:size,mediaMethod:'mse'}
}

async function collectMse(adapter,url){
 const page=adapter.page
 if(!adapter.mseOrigin||new URL(page.url()).origin!==adapter.mseOrigin)return null
 const inspect=(advance=false)=>page.evaluate(args=>globalThis.__yunmiClearMse?.inspect(...args)||{known:false},[url,advance])
 const info=await inspect()
 if(!info.known)return null
 if(info.error)throw Error(info.error)
 const cache=adapter.mseResults
 if(cache.has(url))return cache.get(url)
 await fs.mkdir(adapter.assetDir,{recursive:true,mode:0o700})
 const tmp=await fs.mkdtemp(path.join(adapter.assetDir,'.mse-'))
 try{
  const tracks=await captureTracks(adapter,url,tmp,inspect,info)
  const result=await mux(adapter,tmp,tracks)
  if(cache.size>=64)cache.delete(cache.keys().next().value)
  cache.set(url,result)
  return result
 }finally{
  await page.evaluate(([url,ok])=>globalThis.__yunmiClearMse?.finish(url,ok),[url,cache.has(url)]).catch(()=>{})
  await fs.rm(tmp,{recursive:true,force:true})
 }
}
module.exports={normalizeCaptureOrigin,installMseCapture,collectMse,ffmpeg}
