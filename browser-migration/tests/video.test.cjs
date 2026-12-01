const test=require('node:test'),assert=require('node:assert/strict')
const http=require('node:http'),fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path')
const {ChromeAdapter}=require('../chrome-adapter.cjs'),{run}=require('../run-task.cjs')
const video=Buffer.from('GkXfo59ChoEBQveBAULygQRC84EIQoKEd2VibUKHgQJChYECGFOAZwEAAAAAAAJdEU2bdLpNu4tTq4QVSalmU6yBoU27i1OrhBZUrmtTrIHWTbuMU6uEElTDZ1OsggEjTbuMU6uEHFO7a1OsggJH7AEAAAAAAABZAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAVSalmsCrXsYMPQkBNgIxMYXZmNjEuNy4xMDNXQYxMYXZmNjEuNy4xMDNEiYhAj0AAAAAAABZUrmvIrgEAAAAAAAA/14EBc8WI30LxRsH2OOqcgQAitZyDdW5kiIEAhoVWX1ZQOIOBASPjg4QL68IA4JCwgSC6gSCagQJVsIRVuYEBElTDZ/tzc59jwIBnyJlFo4dFTkNPREVSRIeMTGF2ZjYxLjcuMTAzc3PWY8CLY8WI30LxRsH2OOpnyKFFo4dFTkNPREVSRIeUTGF2YzYxLjE5LjEwMSBsaWJ2cHhnyKFFo4hEVVJBVElPTkSHkzAwOjAwOjAxLjAwMDAwMDAwMAAfQ7Z1QJ7ngQCjvYEAAIDQAgCdASogACAAAEcIhYWIhYSIAgICdaoD+AIIIQg9AP7/TRL//FhX8WFfxYV/8WFf/PzO7cX85gCjlYEAyACxAQAFEKwAGAAYWC/0AAhwAKOVgQGQALEBAAUQrAAYABhYL/QACHAAo5WBAlgAsQEABRCsABgAGFgv9AAIcACjlYEDIACxAQAFEKwAGAAYWC/0AAhwABxTu2uRu4+zgQC3iveBAfGCAaPwgQM=','base64')
test('collect actual WebM video from direct, source, wrapper, octet-stream and ordinary Blob URLs',{timeout:90000},async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'yunmi-video-'))
 const server=http.createServer((req,res)=>{
  if(req.url==='/clip.webm'||req.url==='/binary'){
   res.setHeader('content-type',req.url==='/binary'?'application/octet-stream':'video/webm');res.end(video);return
  }
  if(req.url==='/stream.m3u8'){res.setHeader('content-type','application/vnd.apple.mpegurl');res.end('#EXTM3U');return}
  if(req.url==='/bad'){res.setHeader('content-type','text/html');res.end('<p>Not a video</p>');return}
  res.setHeader('content-type','text/html')
  res.end('<video id="direct" src="/clip.webm" preload="none"></video><div id="wrap"><video preload="none"><source id="src" src="/clip.webm" type="video/webm"></video></div><video id="binary" src="/binary" preload="none"></video><video id="blob" preload="none"></video><video id="stream" src="/stream.m3u8" preload="none"></video><video id="bad" src="/bad" preload="none"></video><script>document.getElementById("blob").src=URL.createObjectURL(new Blob([Uint8Array.from(atob("'+video.toString('base64')+'"),c=>c.charCodeAt(0))],{type:"video/webm"}))</script>')
 })
 await new Promise(r=>server.listen(0,'127.0.0.1',r))
 const a=new ChromeAdapter()
 try{
  await a.start({headless:true,channel:''});a.assetDir=root;a.assetPrefix='videos'
  await a.open('http://127.0.0.1:'+server.address().port)
  const ids=['direct','wrap','src','binary','blob','stream','bad']
  const rows=await run([{nodeName:'ExtractDataAction',List:ids.map(key=>({key,type:'VIDEO',XPath:'//*[@id="'+key+'"]'}))}],a)
  const f=Object.fromEntries(rows[0].map(x=>[x.key,x]))
  for(const key of ids.slice(0,5)){
   assert.equal(f[key].asset,true,JSON.stringify(f[key]));assert.equal(f[key].status,'ok');assert.equal(f[key].mediaType,'video/webm')
   assert.equal(f[key].mediaBytes,video.length)
   assert.deepEqual(await fs.readFile(path.join(root,path.basename(f[key].value))),video)
  }
  assert.equal((await fs.readdir(root)).length,1,'deduplicate identical video content')
  assert.equal(f.stream.status,'media_error');assert.equal(f.stream.mediaError,'STREAM_MANIFEST_NOT_SUPPORTED')
  assert.equal(f.bad.status,'media_error');assert.equal(f.bad.mediaError,'NOT_MEDIA_CONTENT')
  // Play the saved bytes in Chromium to verify they are real video, not a URL.
  await a.page.evaluate(async encoded=>{
   const player=document.createElement('video');player.id='verify';player.muted=true;document.body.append(player)
   player.src=URL.createObjectURL(new Blob([Uint8Array.from(atob(encoded),c=>c.charCodeAt(0))],{type:'video/webm'}))
   await new Promise((resolve,reject)=>{player.onloadedmetadata=resolve;player.onerror=reject})
  },(await fs.readFile(path.join(root,path.basename(f.direct.value)))).toString('base64'))
  assert.equal(await a.page.locator('#verify').evaluate(v=>v.videoWidth),32)
 }finally{await a.close();await new Promise(r=>server.close(r));await fs.rm(root,{recursive:true,force:true})}
})
