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
