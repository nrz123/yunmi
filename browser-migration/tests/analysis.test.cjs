const test=require('node:test'),assert=require('node:assert/strict')
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path'),http=require('node:http')
const {spawn}=require('node:child_process'),{randomUUID}=require('node:crypto')
const {chromium}=require('playwright')
const {normalizeModel,buildGraph}=require('../analysis/graph.cjs')
const field=(key,value)=>({key,name:key,value,type:'Text'})
const taskId=randomUUID(),id=randomUUID(),origin='chrome-extension://'+'a'.repeat(32)+'/'
const model={name:'关系测试',sources:[id],nodes:[{key:'a',taskId,column:'from',text:'起点',group:'person',regs:[{source:'^ID-',target:''}]},{key:'b',taskId,column:'to',text:'终点',group:'person',regs:[]}],links:[{from:'a',to:'b',text:'认识'}]}
const rows=[[field('from','ID-A'),field('to','B')],[field('from','ID-A'),field('to','B')],[field('from','ID-B'),field('to','A')],[field('from','ID-A'),field('to','A')],[field('from',''),field('to','B')]]
test('graph merges only equal group/value, aggregates edges, ignores missing and self links',()=>{
 const g=buildGraph(model,[{id,taskId,rows,total:rows.length}])
 assert.equal(g.nodes.length,2);assert.equal(g.links.length,2)
 assert.equal(g.links[0].count,2);assert.equal(g.links[1].count,1)
 assert.equal(g.nodes.find(n=>n.text==='A').count,5)
 assert.throws(()=>normalizeModel({...model,links:[{from:'a',to:'missing'}]}),/LINK_REQUIRES_SAME_TASK/)
 const imported=normalizeModel({name:'旧模板',nodeDataArray:JSON.stringify([{key:1,taskId,column:'columnfrom',group:3,text:'起点'},{key:2,taskId,column:'columnto',group:3,text:'终点'},{key:3,isGroup:true}]),linkDataArray:'[{"from":1,"to":2,"text":"认识"}]'})
 assert.equal(imported.nodes[0].column,'from');assert.equal(imported.nodes[0].group,'3');assert.equal(imported.links[0].from,'1')
})
test('cross-source merge is opt-in and links never cross source records',()=>{
 const second=randomUUID(),otherTask=randomUUID()
 const m={...model,sources:[id,second],nodes:[...model.nodes,{key:'c',taskId:otherTask,column:'name',text:'名称',group:'person',regs:[]},{key:'d',taskId:otherTask,column:'item',text:'商品',group:'',regs:[]}],links:[...model.links,{from:'c',to:'d',text:'购买'}]}
 const sources=[{id,taskId,total:4,rows:[[field('from','ID-A'),field('to','B')]]},{id:second,taskId:otherTask,total:9,rows:[[field('name','A'),field('item','Book')],[field('name','A'),field('item','Book')]]}]
 const g=buildGraph(m,sources,{offset:3,limit:2})
 assert.equal(g.nodes.length,4)
 assert.equal(g.nodes.find(n=>n.text==='A').count,3)
 assert.equal(g.links.length,3);assert.equal(g.total,9);assert.equal(g.processed,3)
 assert.equal(g.offset,3)
 assert.throws(()=>normalizeModel({...m,links:[{from:'a',to:'d',text:'错误'}]}),/LINK_REQUIRES_SAME_TASK/)
})
function send(root,msg){return new Promise((resolve,reject)=>{
 const p=spawn(process.execPath,[path.join(__dirname,'../native/host.cjs'),origin],{env:{...process.env,YUNMI_NATIVE_DATA:root}})
 const chunks=[];let err='';const timer=setTimeout(()=>{p.kill();reject(Error('native timeout'))},15000)
 p.stdout.on('data',c=>chunks.push(c));p.stderr.on('data',c=>err+=c);p.on('error',e=>{clearTimeout(timer);reject(e)})
 p.on('close',code=>{clearTimeout(timer);try{assert.equal(code,0,err);const b=Buffer.concat(chunks);assert.equal(b.readUInt32LE(0),b.length-4);resolve(JSON.parse(b.subarray(4)))}catch(e){reject(e)}})
 const b=Buffer.from(JSON.stringify(msg)),len=Buffer.alloc(4);len.writeUInt32LE(b.length);p.stdin.write(Buffer.concat([len,b]))
})}
test('real Chromium analysis UI and native model CRUD, graph generation and export',{timeout:90000},async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'yunmi-analysis-'));let browser,server
 try{
  await fs.writeFile(path.join(root,'origin.json'),JSON.stringify({origin}))
  const result={id,taskId,taskName:'关系数据',createdAt:'2026-01-01T00:00:00Z',rows}
  await fs.writeFile(path.join(root,id+'-result.json'),JSON.stringify(result))
  const saved=await send(root,{type:'analysisSave',model});assert.equal(saved.ok,true,JSON.stringify(saved))
  assert.equal((await send(root,{type:'analysisList'})).total,1)
  assert.equal((await send(root,{type:'analysisSave',id:saved.item.id,revision:'bad',model})).error,'MODEL_CHANGED')
  const g=await send(root,{type:'analysisGraph',model,limit:2});assert.equal(g.graph.links[0].count,2);assert.equal(g.graph.total,5)
  const dir=path.resolve(__dirname,'../extension'),assets={'/':'analysis.html','/analysis.css':'analysis.css','/data.css':'data.css','/analysis-bundle.js':'analysis-bundle.js'}
  server=http.createServer(async(req,res)=>{try{const name=assets[new URL(req.url,'http://localhost').pathname];if(!name){res.writeHead(404).end();return}res.setHeader('content-type',name.endsWith('.js')?'application/javascript':name.endsWith('.css')?'text/css':'text/html; charset=utf-8');res.end(await fs.readFile(path.join(dir,name)))}catch(e){res.writeHead(500).end(String(e))}})
  await new Promise(r=>server.listen(0,'127.0.0.1',r));browser=await chromium.launch({headless:true})
  const page=await browser.newPage({acceptDownloads:true});await page.exposeFunction('fixtureNative',msg=>send(root,msg))
  await page.addInitScript(()=>{const listeners=()=>{const f=[];return {addListener:cb=>f.push(cb),emit:v=>f.forEach(cb=>cb(v))}};window.chrome=window.chrome||{};window.chrome.runtime={connectNative:()=>{const onMessage=listeners(),onDisconnect=listeners();return {onMessage,onDisconnect,disconnect(){},postMessage(m){window.fixtureNative(m).then(r=>onMessage.emit(r),e=>onMessage.emit({ok:false,error:String(e)}))}}}}})
  await page.goto('http://127.0.0.1:'+server.address().port+'/?id='+id)
  await page.waitForFunction(()=>document.querySelector('#status').textContent==='请选择数据来源和字段')
  await page.locator('#field').selectOption(JSON.stringify(['from',1]));await page.locator('#addNode').click()
  await page.locator('#field').selectOption(JSON.stringify(['to',1]));await page.locator('#addNode').click()
  await page.locator('#nodes .node-row').first().getByLabel('合并组').fill('person');await page.locator('#nodes .node-row').first().getByLabel('合并组').press('Tab')
  await page.locator('#nodes .node-row').last().getByLabel('合并组').fill('person');await page.locator('#nodes .node-row').last().getByLabel('合并组').press('Tab')
  await page.locator('#from').selectOption({index:1});await page.locator('#to').selectOption({index:2});await page.locator('#addLink').click()
  await page.locator('#generate').click();await page.waitForFunction(()=>document.querySelector('#status').textContent==='关系图已生成')
  assert.ok(await page.locator('#graph svg g').count()>=2)
  await page.locator('#models').selectOption(saved.item.id);page.once('dialog',d=>d.accept());await page.locator('#load').click()
  await page.waitForFunction(()=>document.querySelector('#status').textContent==='已打开模板')
  await page.locator('#generate').click();await page.waitForFunction(()=>document.querySelector('#status').textContent==='关系图已生成')
  assert.equal(await page.locator('#graph svg g').count(),2);assert.equal(await page.locator('#edges tr').count(),2)
  const [download]=await Promise.all([page.waitForEvent('download'),page.locator('#exportGraph').click()]);const target=path.join(root,'graph.json');await download.saveAs(target);assert.equal(JSON.parse(await fs.readFile(target,'utf8')).links[0].count,2)
  await page.locator('#name').fill('更新模板');await page.locator('#save').click();await page.waitForFunction(()=>document.querySelector('#status').textContent==='已保存分析模板')
  assert.equal((await send(root,{type:'analysisLoad',id:saved.item.id})).item.name,'更新模板')
  page.once('dialog',d=>d.accept());await page.locator('#delete').click();await page.waitForFunction(()=>document.querySelector('#status').textContent==='已删除分析模板')
  assert.equal((await send(root,{type:'analysisList'})).total,0);assert.equal(JSON.parse(await fs.readFile(path.join(root,id+'-result.json'),'utf8')).rows.length,5)
 }finally{await browser?.close();if(server)await new Promise(r=>server.close(r));await fs.rm(root,{recursive:true,force:true})}
})
