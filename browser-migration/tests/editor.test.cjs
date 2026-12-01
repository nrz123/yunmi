const test=require('node:test'),assert=require('node:assert/strict')
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path'),http=require('node:http')
const {chromium}=require('playwright')
test('React workflow editor renders all 11 original property panels and supports tree editing',{timeout:60000},async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'yunmi-editor-'))
 let ctx,server
 try{
  server=http.createServer((q,r)=>r.end('<h1>fixture</h1>'));await new Promise(r=>server.listen(0,'127.0.0.1',r))
  const extension=path.join(root,'fixture-extension')
  await fs.cp(path.resolve(__dirname,'../extension'),extension,{recursive:true})
  const manifestPath=path.join(extension,'manifest.json'),manifest=JSON.parse(await fs.readFile(manifestPath,'utf8'))
  manifest.host_permissions=['http://127.0.0.1/*'];await fs.writeFile(manifestPath,JSON.stringify(manifest)) // fixture-only permission
  ctx=await chromium.launchPersistentContext(root,{channel:'chromium',headless:true,args:['--disable-extensions-except='+extension,'--load-extension='+extension]})
  const worker=ctx.serviceWorkers()[0]||await ctx.waitForEvent('serviceworker',{timeout:15000})
  const tab=await ctx.newPage();await tab.goto('http://127.0.0.1:'+server.address().port)
  const tabId=await worker.evaluate(async url=>(await chrome.tabs.query({})).find(t=>t.url===url)?.id,tab.url())
  assert.ok(tabId)
  const p=await ctx.newPage();await p.goto('chrome-extension://'+new URL(worker.url()).hostname+'/editor.html?tab='+tabId)
  await p.getByRole('status').waitFor()
  await p.waitForFunction(()=>document.querySelector('[role=status]')?.textContent==='已绑定目标网页')
  await p.getByRole('switch').click()
  await p.waitForFunction(()=>document.querySelector('[role=status]')?.textContent==='编辑模式已启用')
  await tab.locator('h1').click()
  await p.getByRole('button',{name:'采集数据',exact:true}).click()
  await p.locator('.canvas .step').filter({hasText:'提取数据'}).waitFor()
  await p.locator('.canvas button').filter({hasText:'删除'}).first().click()
  await p.locator('.palette button').first().waitFor()
  assert.equal(await p.locator('.palette button').count(),11)
  for(const label of ['打开网页','会话列表','输入文本','点击元素','提取数据','元素列表','条件判断','延时等待','编辑元素','操作页面','结束流程']){
    await p.getByLabel('插入位置').selectOption('root')
    await p.locator('.palette button').filter({hasText:label}).click()
    await p.locator('.properties .ant-collapse').waitFor()
  }
  assert.equal(await p.locator('.canvas .step').count(),12)
  await p.getByRole('button',{name:'删除',exact:true}).click()
  assert.equal(await p.locator('.canvas .step').filter({hasText:'结束流程'}).count(),0)
 }finally{await ctx?.close();if(server)await new Promise(r=>server.close(r));await fs.rm(root,{recursive:true,force:true})}
})
