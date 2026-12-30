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
   return
  }
  let boxes=0
  for(let pos=0;pos<size;){
   if(++boxes>50000)reject()
   const h=await read(pos,8)
   let length=h.readUInt32BE()||size-pos
   if(length===1)length=Number((await read(pos+8,8)).readBigUInt64BE())
   if(length<8||pos+length>size)reject()
   if(h.toString('latin1',4)!=='mdat'){
    if(length>16*1024*1024)reject()
    const meta=await read(pos,length)
    if(['pssh','encv','enca','senc','tenc','saiz','saio'].some(x=>meta.includes(x)))reject()
   }
   pos+=length
  }
 }finally{await handle.close()}
}
const MiB=1024*1024
const maxBytes=1024*MiB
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
  for(const [i,{type,size}] of info.tracks.entries()){
   if(!/^(video|audio)\/(mp4|webm)$/.test(type))throw Error('MSE_UNSUPPORTED_TRACK')
   if(!Number.isSafeInteger(size)||size<0||(total+=size)>maxBytes)throw Error('MSE_CAPTURE_LIMIT')
   const t=tracks[i]??={type,file:path.join(tmp,'track-'+i),size:0}
   if(type!==t.type||size<t.size)throw Error('MSE_TIMELINE_CHANGED')
   while(t.size<size){
    check()
    const length=Math.min(size-t.size,MiB)
    const encoded=await page.evaluate(args=>globalThis.__yunmiClearMse.chunk(...args),[url,i,t.size,length])
    const part=Buffer.from(encoded,'base64')
    if(part.length!==length)throw Error('MSE_INVALID_CHUNK')
    await fs.appendFile(t.file,part,{mode:0o600,signal})
    t.size+=length
    idle=Date.now()+mseWaitMs
   }
  }
  if(total!==reported){adapter.onProgress?.({media:'mse',bytes:total});reported=total}
  if(info.ready){
   if(!tracks.length||tracks.some(t=>!t.size))throw Error('MSE_INCOMPLETE')
   const last=await inspect()
   if(last.error||!last.ready||JSON.stringify(last.tracks)!==JSON.stringify(info.tracks))throw Error(last.error||'MSE_INCOMPLETE')
   return tracks
  }
  await page.waitForTimeout(200)
  info=await inspect(true)
 }
}

async function mux(adapter,tmp,tracks){
 const ext=tracks[0].type.split('/')[1]
 const args=[]
 for(const t of tracks){
  if(!t.type.endsWith('/'+ext))throw Error('MSE_MIXED_CONTAINERS')
  await assertClear(t.file,ext,t.size)
  args.push('-protocol_whitelist','file,pipe','-f',ext==='mp4'?'mov':'matroska','-i',t.file)
 }
 for(let i=0;i<tracks.length;i++)args.push('-map',i+':v?','-map',i+':a?')
 const output=path.join(tmp,'output.'+ext)
 adapter.onProgress?.({media:'mux'})
 // Keep MP4 fragmented. Flattening can drop the final video sample when
 // the input lacks a final sample duration. Bundled FFmpeg gates MP4 Opus.
 const options=ext==='mp4'?['-movflags','frag_keyframe+empty_moov+default_base_moof','-strict','-2']:[]
 await ffmpeg(['-hide_banner','-loglevel','error','-xerror',...args,'-c','copy',...options,'-y',output],{signal:adapter.signal})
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
