const test=require('node:test'),assert=require('node:assert/strict')
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path')
const {ChromeAdapter}=require('../chrome-adapter.cjs')
const {ffmpeg}=require('../mse-capture.cjs')

const {tone}=require('./mse-mp4.cjs')

for(const ext of ['mp4','webm'])test('MSE '+ext+' keeps the active tone, start offset and both audio clips',{timeout:60000},async t=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'yunmi-tone-'))
 const a=new ChromeAdapter(),origin='http://localhost'
 t.after(async()=>{await a.close();await fs.rm(dir,{recursive:true,force:true})})
 const mp4=ext==='mp4'
 async function input(hz,duration=2){
  const file=path.join(dir,hz+'-'+duration+'.'+ext)
  const args=hz?['sine=frequency='+hz+':sample_rate=48000:duration='+duration,'-c:a','libopus']:
   ['color=c=red:s=64x64:r=10:d=2','-c:v',mp4?'libvpx-vp9':'libvpx','-deadline','realtime','-g','10']
  const format=mp4?['-movflags','frag_keyframe+empty_moov+default_base_moof','-strict','-2']:['-live','1']
  await ffmpeg(['-hide_banner','-loglevel','error','-f','lavfi','-i',...args,...format,file])
  return (await fs.readFile(file)).toString('base64')
 }
 const data={ext,video:await input(0),low:await input(440),high:await input(880),first:await input(440,1),second:await input(880,1)}
 await a.start({headless:true,channel:'',mseOrigin:origin})
 a.assetDir=dir
 a.mseWaitMs=5000
 await a.page.route(origin+'/**',r=>r.fulfill({contentType:'text/html',body:'<video muted></video>'}))
 for(const mode of ['remove','multiple','delay','sequence','offset']){
  await a.open(origin,{waitSeconds:0})
  const url=await a.page.evaluate(async({data,mode})=>{
   const {ext,video,low,high,first,second}=data
   const source=new MediaSource()
   const opened=new Promise(resolve=>source.onsourceopen=resolve)
   const url=document.querySelector('video').src=URL.createObjectURL(source)
   await opened
   const v=source.addSourceBuffer('video/'+ext+'; codecs="'+(ext==='mp4'?'vp09.00.10.08':'vp8')+'"')
   const audio=()=>source.addSourceBuffer('audio/'+ext+'; codecs="opus"')
   const a=audio()
   const b=['remove','multiple'].includes(mode)?audio():null
   function append(sb,data){
    return new Promise((resolve,reject)=>{
     sb.onupdateend=resolve
     sb.onerror=()=>reject(Error('append failed'))
     sb.appendBuffer(Uint8Array.from(atob(data),c=>c.charCodeAt(0)))
    })
   }
   await append(v,video)
   if(b){
    await append(a,low)
    await append(b,high)
    if(mode==='remove')source.removeSourceBuffer(a)
   }else if(mode==='delay'){
    a.timestampOffset=0.075
    await append(a,low)
   }else{
    if(mode==='sequence')a.mode='sequence'
    await append(a,first)
    if(mode==='offset')a.timestampOffset=1
    await append(a,second)
   }
   source.endOfStream()
   return url
  },{data,mode})
  const result=await a.downloadMedia(url)
  const file=path.join(dir,result.value),raw=path.join(dir,'decoded.pcm')
  const log=await ffmpeg(['-hide_banner','-xerror','-i',file,'-map','0:a:0','-ac','1','-ar','48000','-f','s16le','-y',raw])
  const inputs=log.split('Stream mapping:')[0]
  assert.equal((inputs.match(/Audio:/g)||[]).length,mode==='multiple'?2:1,inputs)
  if(mode==='multiple')assert.equal((inputs.match(/Audio:.*\(default\)/g)||[]).length,1,inputs)
  const pcm=await fs.readFile(raw)
  assert.ok(Math.abs(pcm.length/96000-2)<0.1,mode+' duration '+pcm.length/96000)
  tone(pcm,0.25,mode==='remove'?880:440)
  tone(pcm,1.25,['sequence','offset','remove'].includes(mode)?880:440)
  if(mode==='delay'){
   const timing=await ffmpeg(['-hide_banner','-i',file,'-map','0:a:0','-af','ashowinfo','-frames:a','1','-f','null','-'])
   const time=Number(timing.match(/pts_time:([\d.-]+)/)?.[1])
   assert.ok(Math.abs(time-0.075)<0.015,'unexpected start '+time)
  }
 }
 assert.ok(!(await fs.readdir(dir)).some(name=>name.startsWith('.mse-')))
})
