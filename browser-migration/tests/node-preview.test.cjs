const test=require('node:test'),assert=require('node:assert/strict')
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path'),http=require('node:http')
const {chromium}=require('playwright')
test('canvas clicks execute selected node immediately, repeated clicks, nested scope and manual mode',{timeout:90000},async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'yunmi-preview-'))
 let ctx,server
 try{
  server=http.createServer((q,r)=>{r.setHeader('content-type','text/html');r.end('<h1 id="title">Original</h1><input id="input"><button id="hit" onclick="this.textContent=String(Number(this.textContent)+1)">0</button><a id="next" href="/clicked">next page</a><main><article><button onclick="this.textContent=String(Number(this.textContent)+1)">0</button><h2>Alpha</h2></article><article><button onclick="this.textContent=String(Number(this.textContent)+1)">0</button><h2>Beta</h2></article></main><div style="height:3000px"></div>')})
  await new Promise(r=>server.listen(0,'127.0.0.1',r))
  const url='http://127.0.0.1:'+server.address().port
  const extension=path.join(root,'extension')
  await fs.cp(path.resolve(__dirname,'../extension'),extension,{recursive:true})
  const mp=path.join(extension,'manifest.json'),manifest=JSON.parse(await fs.readFile(mp,'utf8'))
  manifest.host_permissions=['http://127.0.0.1/*']
  await fs.writeFile(mp,JSON.stringify(manifest))
  ctx=await chromium.launchPersistentContext(path.join(root,'profile'),{channel:'chromium',headless:true,args:['--disable-extensions-except='+extension,'--load-extension='+extension]})
  const isExtension=w=>w.url().startsWith('chrome-extension://')&&w.url().endsWith('/background.js')
  const worker=ctx.serviceWorkers().find(isExtension)||await ctx.waitForEvent('serviceworker',{predicate:isExtension,timeout:15000})
  const tab=await ctx.newPage();await tab.goto(url)
  const probe=await ctx.newPage();await probe.goto('chrome-extension://'+new URL(worker.url()).hostname+'/editor.html')
  const tabId=await probe.evaluate(async url=>(await chrome.tabs.query({})).find(t=>t.url===url)?.id,tab.url())
  assert.ok(tabId);await probe.close()
  const p=await ctx.newPage();await p.goto('chrome-extension://'+new URL(worker.url()).hostname+'/editor.html?tab='+tabId)
  await p.waitForFunction(()=>document.querySelector('[role=status]')?.textContent==='已绑定目标网页')
  const steps=[
   {key:'nav',nodeName:'NavigateAction',List:[{value:url+'/next'}],steps:[]},
   {key:'click',nodeName:'ClickAction',XPath:'//button[@id="hit"]'},
   {key:'clicknav',nodeName:'ClickAction',XPath:'//a[@id="next"]'},
   {key:'input',nodeName:'EnterTextAction',XPath:'//input[@id="input"]',List:[{value:'Hello Yunmi'}],steps:[]},
   {key:'edit',nodeName:'EditAction',XPath:'//h1[@id="title"]',List:[{name:'textContent',value:'Edited'}]},
   {key:'loop',nodeName:'LoopAction',List:[{value:'//article'}],steps:[
    {key:'nested',nodeName:'ClickAction',XPath:'/button'},
    {key:'extract',nodeName:'ExtractDataAction',List:[{key:'name',name:'名称',type:'Text',XPath:'/h2'}]}
   ]},
   {key:'branch',nodeName:'BranchAction',XPath:'//h1',steps:[]},
   {key:'scroll',nodeName:'PageAction',Type:'Scroll'},
   {key:'wait',nodeName:'WaitAction',LoopTime:5,WaitSeconds:0,steps:[{key:'notrun',nodeName:'ClickAction',XPath:'//button[@id="hit"]'}]},
   {key:'missing',nodeName:'LoopAction',List:[{value:'//section[@id="absent"]'}],steps:[{key:'badchild',nodeName:'ClickAction',XPath:'//button[@id="hit"]'}]}
  ]
  await p.getByRole('button',{name:'任务',exact:true}).click()
  await p.getByRole('menuitem',{name:'导入任务文件',exact:true}).click()
  await p.getByLabel('选择任务 JSON 文件').setInputFiles({name:'fixture.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify({name:'预览测试',step:{steps}}))})
  await p.getByRole('button',{name:'确认导入任务',exact:true}).click()
  await p.waitForFunction(()=>document.querySelector('[role=status]')?.textContent==='任务导入成功')
  const select=key=>p.locator('[data-node-key="'+key+'"]').click()
  const status=text=>p.waitForFunction(text=>document.querySelector('[role=status]')?.textContent.includes(text),text)
  assert.equal(await p.locator('.preview-mode input[type=checkbox]').isChecked(),true)
  await select('click');await status('已执行 点击元素');assert.equal(await tab.locator('#hit').textContent(),'1')
  await select('click');await status('已执行 点击元素');await tab.waitForFunction(()=>document.querySelector('#hit').textContent==='2')
  await select('input');await status('已执行 输入文本');assert.equal(await tab.locator('#input').inputValue(),'Hello Yunmi')
  await select('edit');await status('已执行 编辑元素');assert.equal(await tab.locator('#title').textContent(),'Edited')
  await select('nested');await status('已执行 点击元素');assert.deepEqual(await tab.locator('article button').allTextContents(),['1','0'])
  await select('extract');await status('已执行 提取数据')
  await select('loop');await status('已执行 元素列表')
  await select('branch');await status('true（元素存在）')
  await select('scroll');await status('已执行 操作页面');assert.ok(await tab.evaluate(()=>scrollY>0))
  await select('wait');await status('控制节点仅在完整任务中执行');assert.equal(await tab.locator('#hit').textContent(),'2')
  await select('badchild');await status('上级元素列表未匹配');assert.equal(await tab.locator('#hit').textContent(),'2')
  await p.locator('.preview-mode input[type=checkbox]').uncheck()
  await select('click');assert.equal(await tab.locator('#hit').textContent(),'2')
  await p.getByRole('button',{name:'预览 / 执行当前节点',exact:true}).click()
  await status('已执行 点击元素');assert.equal(await tab.locator('#hit').textContent(),'3')
  await p.locator('.preview-mode input[type=checkbox]').check()
  // The user should not have to toggle editing after executing navigation.
  await p.getByRole('switch').click()
  await status('编辑模式已启用')
  await select('clicknav');await tab.waitForURL(url+'/clicked')
  await status('编辑模式已启用')
  await tab.locator('#title').click()
  await p.getByRole('button',{name:'采集数据',exact:true}).waitFor()
  await select('nav');await tab.waitForURL(url+'/next')
  await status('编辑模式已启用')
  await tab.locator('#title').click()
  await p.getByRole('button',{name:'采集数据',exact:true}).waitFor()
  await tab.reload();await status('编辑模式已启用')
  await tab.locator('#title').click()
  await p.getByRole('button',{name:'采集数据',exact:true}).waitFor()
  // SPA URL changes are not a new document, but must also clear old selection.
  await tab.evaluate(()=>history.pushState({},'', '/spa'))
  await p.waitForFunction(()=>document.querySelector('[aria-label="网页地址"]')?.value.endsWith('/spa'))
  await status('编辑模式已启用')
  await tab.locator('#title').click()
  await p.getByRole('button',{name:'采集数据',exact:true}).waitFor()
  // An old task knows only an obsolete ID. Repair it without replaying
  // the operation, then verify the saved input survives ID reuse.
  await p.getByRole('button',{name:'取消选择',exact:true}).click()
  await p.locator('.preview-mode input[type=checkbox]').uncheck()
  await select('input')
  await tab.evaluate(()=>{
   const input=document.querySelector('input')
   input.id='temporary-427'
   input.name='query'
   document.body.insertAdjacentHTML('afterbegin','<input id="input">')
  })
  await tab.locator('input[name=query]').click()
  await p.getByRole('button',{name:'更新定位',exact:true}).click()
  await status('定位已更新')
  assert.deepEqual(await tab.locator('input').evaluateAll(nodes=>nodes.map(n=>n.value)),['',''])
  await tab.evaluate(()=>document.querySelector('[name=query]').id='temporary-620')
  await p.getByRole('button',{name:'预览 / 执行当前节点',exact:true}).click()
  await status('已执行 输入文本')
  assert.deepEqual(await tab.locator('input').evaluateAll(nodes=>nodes.map(n=>n.value)),['','Hello Yunmi'])
  await p.getByRole('button',{name:'任务',exact:true}).click()
  const [backup]=await Promise.all([p.waitForEvent('download'),p.getByRole('menuitem',{name:'导出任务',exact:true}).click()])
  const repaired=JSON.parse(await fs.readFile(await backup.path(),'utf8')).step.steps
  assert.equal(repaired.length,steps.length)
  assert.match(repaired.find(s=>s.key==='input').XPath,/@name='query'/)
  assert.equal(repaired.find(s=>s.key==='click').XPath,steps.find(s=>s.key==='click').XPath)
 }finally{await ctx?.close();if(server)await new Promise(r=>server.close(r));await fs.rm(root,{recursive:true,force:true})}
})
