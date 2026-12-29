const test=require('node:test'),assert=require('node:assert/strict')
const http=require('node:http'),fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path')
const {ChromeAdapter}=require('../chrome-adapter.cjs'),{run}=require('../run-task.cjs')
const {ffmpeg,normalizeCaptureOrigin}=require('../mse-capture.cjs')
test('capture origin must be explicit HTTP(S) origin',()=>{
 assert.equal(normalizeCaptureOrigin('https://example.com/'),'https://example.com')
 assert.equal(normalizeCaptureOrigin(''),'')
 for(const value of ['file:///tmp','https://user:pass@example.com','https://example.com/page','https://example.com/?a=1'])assert.throws(()=>normalizeCaptureOrigin(value))
})
test('authorized clear MSE: append muxed video/audio and remux local output',{timeout:120000},async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'yunmi-mse-'))
 const inputs=path.join(root,'inputs'),output=path.join(root,'output')
 await fs.mkdir(inputs)
 const combined=path.join(inputs,'combined.webm')
 let server,a
 try{
  await ffmpeg(['-hide_banner','-loglevel','error','-f','lavfi','-i','color=c=black:s=32x32:r=5:d=1','-f','lavfi','-i','sine=frequency=440:duration=1','-t','1','-c:v','libvpx','-deadline','realtime','-cpu-used','8','-c:a','libopus','-shortest','-f','webm','-live','1',combined])
  const media=await fs.readFile(combined)
  server=http.createServer((req,res)=>{
   if(req.url==='/media'){res.setHeader('content-type','video/webm');res.end(media);return}
   res.setHeader('content-type','text/html')
   res.end('<video id="media" muted></video><script>window.ready=false;window.problem="";const mediaSource=new MediaSource();const player=document.querySelector("video");player.src=URL.createObjectURL(mediaSource);mediaSource.addEventListener("sourceopen",async()=>{try{const sb=mediaSource.addSourceBuffer("video/webm; codecs="+String.fromCharCode(34)+"vp8,opus"+String.fromCharCode(34));const bytes=await(await fetch("/media")).arrayBuffer();await new Promise((resolve,reject)=>{sb.addEventListener("updateend",resolve,{once:true});sb.addEventListener("error",reject,{once:true});sb.appendBuffer(bytes)});mediaSource.endOfStream();window.ready=true}catch(e){window.problem=String(e)}})</script>')
  })
  await new Promise(r=>server.listen(0,'127.0.0.1',r))
  const origin='http://127.0.0.1:'+server.address().port
  a=new ChromeAdapter();await a.start({headless:true,channel:'',mseOrigin:origin});a.assetDir=output;a.assetPrefix='videos'
  await a.open(origin);await a.page.waitForFunction(()=>window.ready||window.problem)
  assert.equal(await a.page.evaluate(()=>window.problem),'')
  const url=await a.page.locator('#media').evaluate(v=>v.src)
  const info=await a.page.evaluate(url=>__yunmiClearMse.inspect(url),url)
  assert.equal(info.ready,true,JSON.stringify(info))
  assert.equal(info.tracks.length,1)
  const rows=await run([{nodeName:'ExtractDataAction',List:[{key:'video',type:'VIDEO',XPath:'//video'}]}],a)
  const field=rows[0][0]
  assert.equal(field.asset,true,JSON.stringify(field))
  assert.equal(field.mediaMethod,'mse')
  const dest=path.join(output,path.basename(field.value))
  const result=await ffmpeg(['-hide_banner','-i',dest,'-f','null','-'])
  assert.match(result,/Video:/);assert.match(result,/Audio:/)
  // An encrypted event must discard captured bytes and prohibit export.
  await a.page.locator('#media').evaluate(v=>v.dispatchEvent(new Event('encrypted',{bubbles:true})))
  assert.equal((await a.page.evaluate(url=>__yunmiClearMse.inspect(url),url)).error,'MSE_PROTECTED_MEDIA')
  await assert.rejects(a.downloadMedia(url),/MSE_PROTECTED_MEDIA/)
  await a.close();a=new ChromeAdapter()
  await a.start({headless:true,channel:'',mseOrigin:'http://localhost:'+server.address().port})
  await a.open(origin)
  assert.equal(await a.page.evaluate(()=>typeof globalThis.__yunmiClearMse),'undefined')
 }finally{await a?.close();if(server)await new Promise(r=>server.close(r));await fs.rm(root,{recursive:true,force:true})}
})

test('separate clear WebM audio and video tracks are both present in the playable file',{timeout:60000},async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'yunmi-tracks-'))
 const a=new ChromeAdapter()
 t.after(async()=>{await a.close();await fs.rm(root,{recursive:true,force:true})})
 const tracks=[]
 for(const kind of ['video','audio']){
  const v=kind==='video'
  const file=path.join(root,kind+'.webm')
  const args=v?['color=c=red:s=64x64:r=10:d=2','-c:v','libvpx','-deadline','realtime']:
    ['sine=frequency=220:duration=2','-c:a','libopus']
  await ffmpeg(['-hide_banner','-loglevel','error','-f','lavfi','-i',...args,'-f','webm','-live','1',file])
  tracks.push({mime:kind+'/webm; codecs="'+(v?'vp8':'opus')+'"',data:(await fs.readFile(file)).toString('base64')})
 }
 const origin='http://localhost'
 await a.start({headless:true,channel:'',mseOrigin:origin})
 a.assetDir=root
 await a.page.route(origin+'/**',r=>r.fulfill({contentType:'text/html',body:'<video muted></video>'}))
 await a.open(origin,{waitSeconds:0})
 await a.page.evaluate(async tracks=>{
  const source=new MediaSource()
  const opened=new Promise(resolve=>source.onsourceopen=resolve)
  document.querySelector('video').src=URL.createObjectURL(source)
  await opened
  await Promise.all(tracks.map(async({mime,data})=>{
   const sb=source.addSourceBuffer(mime)
   const bytes=Uint8Array.from(atob(data),c=>c.charCodeAt(0))
   for(const part of [bytes.slice(0,96),bytes.slice(96)]) {
    await new Promise((resolve,reject)=>{sb.onupdateend=resolve;sb.onerror=reject;sb.appendBuffer(part)})
   }
  }))
  source.endOfStream()
 },tracks)
 const [[field]]=await run([{nodeName:'ExtractDataAction',List:[{key:'v',type:'VIDEO',XPath:'//video'}]}],a)
 assert.equal(field.mediaMethod,'mse',field.mediaError)
 const info=await ffmpeg(['-hide_banner','-xerror','-i',path.join(root,field.value),'-map','0:v','-map','0:a','-f','null','-'])
 assert.match(info,/Video: vp8/);assert.match(info,/Audio: opus/)
})
