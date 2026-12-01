const test=require('node:test'),assert=require('node:assert/strict')
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path'),http=require('node:http')
const {chromium}=require('playwright')
test('closing picker UI releases mouse interception and restores selection styles',{timeout:90000},async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'yunmi-picker-close-'))
 let ctx,server
 try{
  server=http.createServer((q,r)=>{r.setHeader('content-type','text/html');r.end('<main><button id="a" onclick="this.textContent=String(Number(this.textContent)+1)">0</button><button id="b">B</button><button id="c" style="background-color: blue">C</button></main>')})
  await new Promise(r=>server.listen(0,'127.0.0.1',r))
  const extension=path.join(root,'extension')
  await fs.cp(path.resolve(__dirname,'../extension'),extension,{recursive:true})
  const mp=path.join(extension,'manifest.json'),manifest=JSON.parse(await fs.readFile(mp,'utf8'))
  manifest.host_permissions=['http://127.0.0.1/*']
  await fs.writeFile(mp,JSON.stringify(manifest))
  ctx=await chromium.launchPersistentContext(path.join(root,'profile'),{channel:'chromium',headless:true,args:['--disable-extensions-except='+extension,'--load-extension='+extension]})
  const isExtension=w=>w.url().startsWith('chrome-extension://')&&w.url().endsWith('/background.js')
  const worker=ctx.serviceWorkers().find(isExtension)||await ctx.waitForEvent('serviceworker',{predicate:isExtension,timeout:15000})
  const tab=await ctx.newPage();await tab.goto('http://127.0.0.1:'+server.address().port)
  const probe=await ctx.newPage();await probe.goto('chrome-extension://'+new URL(worker.url()).hostname+'/editor.html')
  const tabId=await probe.evaluate(async url=>(await chrome.tabs.query({})).find(t=>t.url===url)?.id,tab.url())
  assert.ok(tabId);await probe.close()
  const origin='chrome-extension://'+new URL(worker.url()).hostname+'/'
  for(const type of ['editor','panel']){
   const p=await ctx.newPage();await p.goto(origin+type+'.html?tab='+tabId)
   if(type==='editor'){
    await p.waitForFunction(()=>document.querySelector('[role=status]')?.textContent==='已绑定目标网页')
    await p.getByRole('switch').click()
    await p.waitForFunction(()=>document.querySelector('[role=status]')?.textContent==='编辑模式已启用')
   }else{
    await p.waitForFunction(()=>Boolean(targetTab?.id))
    await p.locator('#start').click()
    await p.waitForFunction(()=>document.querySelector('#status').textContent.startsWith('选择已启用'))
   }
   const before=Number(await tab.locator('#a').textContent())
   const styles=await tab.locator('main button').evaluateAll(nodes=>nodes.map(n=>n.getAttribute('style')))
   await tab.locator('#a').click()
   await tab.locator('#b').click()
   assert.equal(Number(await tab.locator('#a').textContent()),before)
   assert.equal(await tab.locator('#c').evaluate(n=>getComputedStyle(n).outlineColor),'rgb(255, 80, 80)')
   // No STOP button and no page refresh: actually destroy the UI document.
   await p.close()
   await tab.waitForFunction(styles=>Array.from(document.querySelectorAll('main button')).every((n,i)=>n.getAttribute('style')===styles[i]),styles,{timeout:20000}).catch(async e=>{throw Error(type+' cleanup: '+JSON.stringify(await tab.locator('main button').evaluateAll(nodes=>nodes.map(n=>n.getAttribute('style'))))+' expected '+JSON.stringify(styles)+'; '+e.message)})
   await tab.locator('#a').click()
   assert.equal(Number(await tab.locator('#a').textContent()),before+1)
  }
 }finally{await ctx?.close();if(server)await new Promise(r=>server.close(r));await fs.rm(root,{recursive:true,force:true})}
})
