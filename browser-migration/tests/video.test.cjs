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

async function fixture(t,html,serve){
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'yunmi-file-'))
 const server=http.createServer((req,res)=>{
  if(req.url==='/'){res.writeHead(200,{'content-type':'text/html'});return res.end(html)}
  if(serve)return serve(req,res)
  res.writeHead(200,{'content-type':'video/webm'});res.end(video)
 })
 await new Promise(r=>server.listen(0,'127.0.0.1',r))
 const a=new ChromeAdapter()
 t.after(async()=>{await a.close();server.closeAllConnections();await new Promise(r=>server.close(r));await fs.rm(root,{recursive:true,force:true})})
 await a.start({headless:true,channel:''})
 a.assetDir=root;a.dynamicWaitMs=750
 const url='http://127.0.0.1:'+server.address().port+'/'
 await a.open(url,{waitSeconds:0})
 return {a,url,root}
}
const field=key=>({key,type:'VIDEO',XPath:'//*[@id="'+key+'"]'})
test('choose the player under a cover or control, never save a poster or guess between players',async t=>{
 const pixel='data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs='
 const {a,url}=await fixture(t,'<main><div class="video-player"><video preload="none" src="/clip.webm"></video>'+
  '<img id="cover" src="'+pixel+'"><div><button id="play">Play</button></div></div>'+
  '<img id="alone" src="'+pixel+'"><div id="two"><video src="/a"></video><video src="/b"></video></div>'+
  '<a id="link" href="/clip.webm">movie</a><video id="lazy" data-src="/clip.webm"></video></main>')
 const [cover,button,alone,two,link,lazy]=await a.extract(['cover','play','alone','two','link','lazy'].map(field))
 assert.equal(cover.value,url+'clip.webm')
 assert.equal(button.value,cover.value)
 assert.notEqual(alone.status,'ok')
 assert.equal(two.status,'ambiguous_media')
 assert.equal(link.value,cover.value)
 assert.equal(lazy.value,cover.value)
})
test('an empty src is not the page URL while waiting for the real video',async t=>{
 const {a,url}=await fixture(t,'<video id="late" preload="none" src=""></video>')
 await a.page.evaluate(()=>{setTimeout(()=>document.querySelector('video').src='/clip.webm',150)})
 const [late]=await a.extract([field('late')])
 assert.equal(late.value,url+'clip.webm')
})
test('assemble complete and segmented HTTP 206 video responses with bounded progress',async t=>{
 const requests=[]
 const {a,url,root}=await fixture(t,'<video id="v" preload="none" src="/part"></video>',(req,res)=>{
  const start=Number(/^bytes=(\d+)-/.exec(req.headers.range||'')?.[1]||0)
  const end=req.url==='/full'?video.length:Math.min(start+256,video.length)
  requests.push([req.url,start,req.headers['if-range']])
  res.writeHead(206,{'content-type':'video/webm',etag:'"clip"','content-range':'bytes '+start+'-'+(end-1)+'/'+video.length})
  res.end(video.subarray(start,end))
 })
 const [[saved]]=await run([{nodeName:'ExtractDataAction',List:[field('v')]}],a)
 assert.equal(saved.status,'ok',saved.mediaError)
 assert.deepEqual(await fs.readFile(path.join(root,saved.value)),video)
 assert.deepEqual(requests.filter(r=>r[0]==='/part').map(r=>r.slice(1)),
    Array.from({length:Math.ceil(video.length/256)},(_,i)=>[i*256,i?'"clip"':undefined]))
 const full=await a.downloadMedia(url+'full')
 assert.equal(full.value,saved.value)
})
test('bad ranges, changed versions and HTML labelled as videos leave no media file',async t=>{
 const requests=[]
 const {a,url,root}=await fixture(t,'<h1>media</h1>',(req,res)=>{
  requests.push(req.url)
  if(req.url==='/html'){res.writeHead(200,{'content-type':'video/mp4'});return res.end('<html>Not a movie</html>')}
  const next=!!req.headers.range
  const start=next && req.url!=='/stuck'?100:0
  res.writeHead(206,{'content-type':'video/webm',etag:next && req.url==='/changed'?'"v2"':'"v1"',
    'content-range':'bytes '+start+'-'+(start+99)+'/'+video.length})
  res.end(video.subarray(start,start+100))
 })
 await assert.rejects(a.downloadMedia(url+'html'),/NOT_MEDIA_CONTENT|INVALID_MEDIA/)
 for(const name of ['stuck','changed']){
  await assert.rejects(a.downloadMedia(url+name),/PARTIAL_MEDIA_RESPONSE|MEDIA_CHANGED/)
  assert.equal(requests.filter(u=>u==='/'+name).length,2)
 }
 assert.deepEqual(await fs.readdir(root),[])
})

test('a selected control can disappear before execution and the saved file passes the native preview check',async t=>{
 const {a,root}=await fixture(t,'<div class="player"><video id="movie" preload="none" src="/movie"></video><button id="control"><svg><path d="M1 1L9 9"/></svg></button></div>')
 const xpath=await a.page.evaluate(()=>{
  let selection
  const picker=YunmiDOM.create(s=>selection=s)
  picker.start()
  const button=document.querySelector('button')
  button.querySelector('path').dispatchEvent(new MouseEvent('click',{bubbles:true}))
  const [xpath]=picker.videoPaths(selection.absXPaths)
  picker.stop();button.remove()
  return xpath
 })
 const taskId=require('node:crypto').randomUUID()
 a.assetPrefix='Downloads/Yunmi/'+taskId
 a.assetDir=path.join(root,a.assetPrefix)
 const [[saved]]=await run([{nodeName:'ExtractDataAction',List:[{...field('movie'),XPath:xpath}]}],a)
 assert.equal(saved.asset,true,saved.mediaError)
 const parts=[]
 const info=await require('../native/media-preview.cjs').previewMedia(root,{taskId,rows:[[saved]]},
     {row:0,field:0,expected:saved.value},{onProgress:p=>parts.push(Buffer.from(p.chunk,'base64'))})
 assert.equal(info.mime,'video/webm')
 assert.deepEqual(Buffer.concat(parts),video)
})
test('repeated fields share one download, an invalid file never displays its URL as a saved video',async t=>{
 let calls=0
 const {a}=await fixture(t,'<video id="v" preload="none" src="/one"></video><video id="bad" preload="none" src="/bad"></video>',(req,res)=>{
  calls++
  res.writeHead(200,{'content-type':'video/webm'});res.end(req.url==='/bad'?'<html>Login</html>':video)
 })
 const [[first,second,bad]]=await run([{nodeName:'ExtractDataAction',List:[field('v'),{...field('v'),key:'v2'},field('bad')]}],a)
 assert.equal(calls,2)
 assert.equal(first.value,second.value)
 assert.equal(bad.status,'media_error')
 assert.equal(bad.value,'')
 assert.equal(bad.mediaError,'NOT_MEDIA_CONTENT')
})
test('Telegram video with a missing suffix uses the actual container and rejects a truncated cache entry',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'yunmi-telegram-video-'))
 t.after(()=>fs.rm(root,{recursive:true,force:true}))
 const local=path.join(root,'cached')
 await fs.writeFile(local,video)
 const {collect}=require('../telegram/history.cjs')
 const {defaults}=require('../telegram/schema.cjs')
 const step={...defaults(),nodeName:'TelegramAction',key:'tg',accountId:'11',chatId:'-12',kind:'video',media:true,fields:['path']}
 const file={id:15,size:video.length,local:{path:local,is_downloading_completed:true}}
 const session={files:root,accountId:'11',invoke:async q=>{
  if(q._==='getChat')return {id:-12,title:'fixture',type:{_:'chatTypeBasicGroup'}}
  if(q._!=='getChatHistory')throw Error('unexpected request')
  return {messages:q.from_message_id?[]:[{id:1,chat_id:-12,can_be_saved:true,date:1750000000,
    content:{_:'messageVideo',video:{file_name:'clip',video:file}}}]}
 }}
 const get=async()=> (await collect(session,step,{assetPrefix:'videos',downloadDir:path.join(root,'videos')})).rows[0][0]
 const saved=await get()
 assert.match(saved.value,/\.webm$/)
 assert.deepEqual(await fs.readFile(path.join(root,saved.value)),video)
 await fs.truncate(local,0)
 assert.equal((await get()).status,'media_error')
})
test('an MP4 served as binary ranges keeps its audio and video and decodes end to end',{timeout:60000},async t=>{
 const {ffmpeg}=require('../mse-capture.cjs')
 let bytes,count=0
 const {a,url,root}=await fixture(t,'<h1>range demo</h1>',(req,res)=>{
  const start=Number(/^bytes=(\d+)-/.exec(req.headers.range||'')?.[1]||0)
  const end=Math.min(start+2048,bytes.length)
  count++
  res.writeHead(206,{'content-type':'application/octet-stream','content-range':'bytes '+start+'-'+(end-1)+'/'+bytes.length})
  res.end(bytes.subarray(start,end))
 })
 const original=path.join(root,'fixture.mp4')
 await ffmpeg(['-hide_banner','-loglevel','error','-f','lavfi','-i','testsrc2=size=128x72:rate=10',
  '-f','lavfi','-i','anullsrc=r=44100:cl=stereo','-t','1','-c:v','mpeg4','-c:a','aac','-movflags','+faststart',original])
 bytes=await fs.readFile(original)
 const file=await a.downloadMedia(url+'movie')
 assert.equal(file.mediaType,'video/mp4')
 assert.ok(count>1)
 assert.deepEqual(await fs.readFile(path.join(root,file.value)),bytes)
 const decoded=await ffmpeg(['-hide_banner','-xerror','-i',path.join(root,file.value),'-map','0:v','-map','0:a','-f','null','-'])
 assert.match(decoded,/Video: mpeg4/);assert.match(decoded,/Audio: aac/)
})
