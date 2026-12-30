const assert=require('node:assert/strict')
const http=require('node:http'),fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path')
const {ffmpeg}=require('../mse-capture.cjs')

// Decoding the file and counting rising zero crossings catches a wrong
// sample rate, a lost second clip, and a wrong default language track.
function tone(pcm,start,expected){
 const first=Math.round(48000*start)
 let rises=0
 for(let i=first;i<first+24000;i++)
  if(pcm.readInt16LE(i*2)<=0&&pcm.readInt16LE(i*2+2)>0)rises++
 assert.ok(Math.abs(2*rises-expected)<=4,'expected '+expected+' Hz, measured '+(2*rises))
}

// Installed Chrome exercises H.264/AAC, bundled Chromium exercises VP9/Opus.
async function verifyMp4(channel){
 const {videoOrigin}=require('../media-origin.cjs')
 const {runWorkflow}=require('../native/run-workflow.cjs')
 const {makeTask}=require('../extension/task-builder.js')
 const id=require('node:crypto').randomUUID()
 const dir=path.join(os.homedir(),'Downloads','Yunmi',id)
 const tmp=await fs.mkdtemp(path.join(os.tmpdir(),'yunmi-frag-'))
 const server=http.createServer()
 const prev=process.env.YUNMI_NATIVE_CHANNEL
 try{
  const tracks=[]
  for(const video of [true,false]){
   const file=path.join(tmp,(video?'video':'audio')+'.mp4')
   const input=channel==='chrome'?
    (video?['color=c=blue:s=64x64:r=10:d=3','-c:v','libx264','-profile:v','baseline','-level','3.0','-g','10']:
     ['sine=frequency=220:duration=3','-c:a','aac']):video?['color=c=blue:s=64x64:r=10:d=3','-c:v','libvpx-vp9','-deadline','realtime','-g','10']:
    ['sine=frequency=220:duration=3','-c:a','libopus','-strict','-2']
   await ffmpeg(['-hide_banner','-loglevel','error','-f','lavfi','-i',...input,
    '-movflags','frag_keyframe+empty_moov+default_base_moof',file])
   const codec=channel==='chrome'?(video?'avc1.42E01E':'mp4a.40.2'):(video?'vp09.00.10.08':'opus')
   const mime=(video?'video':'audio')+'/mp4; codecs="'+codec+'"'
   tracks.push({mime,data:(await fs.readFile(file)).toString('base64')})
  }
  server.on('request',(_,res)=>{
   res.writeHead(200,{'content-type':'text/html'})
   res.end(`<video muted></video><script>
    const source=new MediaSource();
    document.querySelector('video').src=URL.createObjectURL(source);
    source.onsourceopen=async()=>{
     await Promise.all(${JSON.stringify(tracks)}.map(({mime,data})=>new Promise(resolve=>{
      const sb=source.addSourceBuffer(mime)
      sb.onupdateend=resolve
      sb.appendBuffer(Uint8Array.from(atob(data),c=>c.charCodeAt(0)))
     })))
     source.endOfStream()
    }</script>`)
  })
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  const origin='http://127.0.0.1:'+server.address().port
  const task=makeTask(origin+'/1',{absXPaths:['//video']}).step
  task.headless=true
  assert.equal(videoOrigin(task),'')
  const nav=task.steps[0]
  nav.steps[0].List[0].type='VIDEO'
  nav.List.push({value:'https://example.org/2'})
  assert.equal(videoOrigin(task),'')
  assert.equal(videoOrigin({...task,mseOrigin:origin}),origin)
  nav.List[1].value=origin+'/2'
  assert.equal(videoOrigin(task),origin)
  const saved={id,name:'MP4',step:task}
  const context={signal:new AbortController().signal,write:async()=>{},storeAssets:async rows=>rows.length}
  await assert.rejects(runWorkflow(saved,task,{confirmMseOrigin:'https://other.test'},context),/网站已变更/)
  process.env.YUNMI_NATIVE_CHANNEL=channel
  const result=await runWorkflow(saved,task,{confirmMseOrigin:origin},context)
  assert.equal(result.rows.length,2)
  for(const [field] of result.rows){
   assert.equal(field.mediaMethod,'mse',field.mediaError)
   assert.equal(field.mediaType,'video/mp4')
   const info=await ffmpeg(['-hide_banner','-xerror','-i',path.join(os.homedir(),field.value),'-map','0:v','-map','0:a','-f','null','-'])
   assert.match(info,channel==='chrome'?/Video: h264/:/Video: vp9/)
   assert.match(info,channel==='chrome'?/Audio: aac/:/Audio: opus/)
   assert.match(info,/frame=\s*30\b/)
   const raw=path.join(tmp,'decoded.pcm')
   await ffmpeg(['-hide_banner','-xerror','-i',path.join(os.homedir(),field.value),
    '-map','0:a:0','-ac','1','-ar','48000','-f','s16le','-y',raw])
   const pcm=await fs.readFile(raw)
   assert.ok(Math.abs(pcm.length/96000-3)<0.1,'audio duration '+pcm.length/96000)
   tone(pcm,0.25,220)
   tone(pcm,2.25,220)
  }
 }finally{
  if(prev===undefined)delete process.env.YUNMI_NATIVE_CHANNEL
  else process.env.YUNMI_NATIVE_CHANNEL=prev
  server.closeAllConnections()
  await new Promise(resolve=>server.close(resolve))
  for(const folder of [dir,tmp])await fs.rm(folder,{recursive:true,force:true})
 }
}
module.exports={verifyMp4,tone}
