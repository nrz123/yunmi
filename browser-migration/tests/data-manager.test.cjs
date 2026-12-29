const test=require('node:test'),assert=require('node:assert/strict')
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path'),http=require('node:http')
const {spawn}=require('node:child_process'),{randomUUID,createHash}=require('node:crypto')
const {chromium}=require('playwright')
const ExcelJS=require('exceljs')
const {columns,cell,filterRows,csv}=require('../data/table-model.cjs')
const origin='chrome-extension://'+'a'.repeat(32)+'/'
function send(root,msg){
 return new Promise((resolve,reject)=>{
  const p=spawn(process.execPath,[path.join(__dirname,'../native/host.cjs'),origin],{env:{...process.env,YUNMI_NATIVE_DATA:root}})
  const chunks=[];let err=''
  const timer=setTimeout(()=>{p.kill();reject(Error('native timeout'))},15000)
  p.stdout.on('data',c=>chunks.push(c));p.stderr.on('data',c=>err+=c)
  p.on('error',e=>{clearTimeout(timer);reject(e)})
  p.on('close',code=>{clearTimeout(timer);try{
   assert.equal(code,0,err);const b=Buffer.concat(chunks);assert.equal(b.readUInt32LE(0),b.length-4)
   resolve(JSON.parse(b.subarray(4)))
  }catch(e){reject(e)}})
  const body=Buffer.from(JSON.stringify(msg)),len=Buffer.alloc(4);len.writeUInt32LE(body.length);p.stdin.write(Buffer.concat([len,body]))
 })
}
const field=(key,name,value)=>({key,name,type:'Text',value,XPath:'/h2'})
test('table schema handles missing, reordered, duplicate fields and CSV formula safety',()=>{
 const rows=[[field('a','名称','Alpha'),field('b','价格','=1+1')],[field('b','价格','2'),field('a','名称','Beta'),field('a','名称','duplicate')]]
 const cols=columns(rows)
 assert.equal(cols.length,3);assert.equal(cell(rows[1],cols[0]),'Beta')
 assert.equal(cell(rows[0],cols[2]),'');assert.deepEqual(filterRows(rows,cols,'beta').map(r=>r.index),[1])
 assert.ok(csv(rows,cols).includes("\"'=1+1\""));assert.ok(csv(rows,cols).startsWith('\uFEFF'))
})
test('real browser data manager reads historical result, filters, edits, deletes and exports files',{timeout:90000},async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'yunmi-data-'))
 let browser,server
 const id=randomUUID(),taskId=randomUUID(),file=path.join(root,id+'-result.json')
 const result={id,taskId,createdAt:'2026-01-01T00:00:00Z',rows:Array.from({length:27},(_,i)=>[field('title','名称',i===0?'Alpha':i===1?'Beta':'Item '+(i+1)),field('price','价格',i===1?'=1+1':String(i))])}
 try{
  await fs.writeFile(path.join(root,'origin.json'),JSON.stringify({origin}))
  await fs.writeFile(path.join(root,taskId+'-task.json'),JSON.stringify({id:taskId,name:'历史任务测试',step:{steps:[]}}))
  const raw=JSON.stringify(result);await fs.writeFile(file,raw)
  const rev=createHash('sha256').update(raw).digest('hex')
  assert.equal((await send(root,{type:'listResults'})).results[0].taskName,'历史任务测试')
  assert.equal((await send(root,{type:'editResult',id,revision:'bad',operation:'deleteRows',indices:[0]})).error,'RESULT_CHANGED')
  assert.equal((await send(root,{type:'editResult',id:'../bad',revision:rev,operation:'deleteRows',indices:[0]})).error,'INVALID_ID')
  assert.equal((await send(root,{type:'editResult',id,revision:rev,operation:'edit',row:999,field:0,value:'bad'})).error,'INVALID_EDIT')
  const dir=path.resolve(__dirname,'../extension')
  const assets={'/':'data.html','/data.css':'data.css','/data-bundle.js':'data-bundle.js'}
  server=http.createServer(async(req,res)=>{try{
   const name=assets[new URL(req.url,'http://localhost').pathname]
   if(!name){res.writeHead(404).end();return}
   res.setHeader('content-type',name.endsWith('.js')?'application/javascript':name.endsWith('.css')?'text/css':'text/html; charset=utf-8')
   res.end(await fs.readFile(path.join(dir,name)))
  }catch(e){res.writeHead(500).end(String(e))}})
  await new Promise(r=>server.listen(0,'127.0.0.1',r))
  browser=await chromium.launch({headless:true})
  const page=await browser.newPage({acceptDownloads:true})
  // Real native stdio host behind a test-only runtime adapter, not an installed Chrome registry.
  await page.exposeFunction('fixtureNative',msg=>send(root,msg))
  await page.addInitScript(()=>{
   const listeners=()=>{const f=[];return {addListener:cb=>f.push(cb),emit:v=>f.forEach(cb=>cb(v))}}
   window.chrome=window.chrome||{}
   window.chrome.runtime={connectNative:()=>{
    const onMessage=listeners(),onDisconnect=listeners()
    return {onMessage,onDisconnect,disconnect(){},postMessage(m){window.fixtureNative(m).then(r=>onMessage.emit(r),e=>onMessage.emit({ok:false,error:String(e)}))}}
   }}
  })
  await page.goto('http://127.0.0.1:'+server.address().port+'/?id='+id)
  await page.waitForFunction(()=>document.querySelector('#status').textContent==='已读取 27 条完整数据')
  assert.equal(await page.locator('#tbody tr').count(),25)
  await page.locator('#next').click();assert.equal(await page.locator('#tbody tr').count(),2)
  await page.locator('#search').fill('Beta');assert.equal(await page.locator('#tbody tr').count(),1)
  await page.getByLabel('编辑第 2 行 名称').click()
  await page.locator('#editValue').fill('Beta edited')
  await page.locator('#editSave').click()
  await page.waitForFunction(()=>document.querySelector('#status').textContent.startsWith('已保存修改'))
  let stored=JSON.parse(await fs.readFile(file,'utf8'))
  assert.equal(stored.rows[1][0].value,'Beta edited');assert.equal(stored.rows[1][0].XPath,'/h2')
  await page.locator('#search').fill('Beta')
  await page.locator('#scope').selectOption('filtered')
  for(const [button,ext] of [['#csv','csv'],['#xlsx','xlsx'],['#json','json']]){
   const [download]=await Promise.all([page.waitForEvent('download'),page.locator(button).click()])
   const target=path.join(root,'export.'+ext);await download.saveAs(target)
   if(ext==='csv'){const s=await fs.readFile(target,'utf8');assert.ok(s.includes('Beta edited'));assert.ok(s.includes("\"'=1+1\""));assert.ok(!s.includes('Alpha'))}
   if(ext==='json'){const r=JSON.parse(await fs.readFile(target,'utf8'));assert.equal(r.rows.length,1);assert.equal(r.rows[0][0].value,'Beta edited')}
   if(ext==='xlsx'){const w=new ExcelJS.Workbook();await w.xlsx.readFile(target);const s=w.getWorksheet(1);assert.equal(s.rowCount,2);assert.equal(s.getCell('A2').value,'Beta edited');assert.equal(s.getCell('B2').value,'=1+1')}
   await page.waitForFunction(()=>!document.querySelector('#csv').disabled)
  }
  await page.getByLabel('选择第 2 行').check()
  page.on('dialog',d=>d.accept())
  await page.locator('#delete').click()
  await page.waitForFunction(()=>document.querySelector('#status').textContent==='已保存修改，当前 26 条数据')
  stored=JSON.parse(await fs.readFile(file,'utf8'));assert.equal(stored.rows.length,26);assert.equal(stored.rows[1][0].value,'Item 3')
  assert.equal((await send(root,{type:'editResult',id,revision:rev,operation:'deleteRows',indices:[0]})).error,'RESULT_CHANGED')
  // Whole-result deletion is distinct from deleting selected rows.
  const otherId=randomUUID(),otherFile=path.join(root,otherId+'-result.json')
  await fs.writeFile(otherFile,JSON.stringify({...result,id:otherId,rows:[]}))
  assert.equal((await send(root,{type:'deleteResult',id,revision:rev})).error,'RESULT_CHANGED')
  assert.equal((await send(root,{type:'deleteResult',id:'../bad',revision:rev})).error,'INVALID_ID')
  const lock=file+'.lock';await fs.writeFile(lock,'')
  try{assert.equal((await send(root,{type:'deleteResult',id,revision:rev})).error,'RESULT_BUSY')}
  finally{await fs.unlink(lock)}
  await page.locator('#combine').click()
  await page.waitForFunction(()=>document.querySelector('#status').textContent.startsWith('已合并 2 个批次'))
  assert.ok(await page.locator('#deleteResult').isDisabled())
  assert.equal(await page.locator('.cell-edit').count(),0)
  await page.locator('#search').fill('Alpha')
  assert.equal(await page.locator('#tbody tr').count(),1)
  await page.locator("#scope").selectOption("all")
  const [merged]=await Promise.all([page.waitForEvent('download'),page.locator('#json').click()])
  const mergedData=JSON.parse(await fs.readFile(await merged.path(),'utf8'))
  assert.equal(mergedData.rows.length,26)
  assert.equal(mergedData.rows[0][1].value,id)
  assert.equal(mergedData.batches.length,2)
  await page.locator('#combine').click()
  await page.waitForFunction(()=>document.querySelector('#status').textContent==='已读取 26 条完整数据')
  // Cancel does not modify the result. Confirm deletes the entire batch even
  // with a filter active and leaves the other batch and task untouched.
  page.removeAllListeners('dialog')
  page.once('dialog',d=>d.dismiss())
  await page.locator('#deleteResult').click()
  await page.waitForFunction(()=>!document.querySelector('#deleteResult').disabled)
  assert.equal(JSON.parse(await fs.readFile(file,'utf8')).rows.length,26)
  await page.locator('#search').fill('Alpha')
  page.once('dialog',d=>{assert.ok(d.message().includes('26'));return d.accept()})
  await page.locator('#deleteResult').click()
  await page.waitForFunction(()=>document.querySelector('#status').textContent.startsWith('已删除整次采集结果'))
  await assert.rejects(fs.access(file),{code:'ENOENT'})
  assert.equal(await page.locator('#tbody tr').count(),0)
  assert.equal(await page.locator('#deleteResult').isDisabled(),true)
  assert.ok(!new URL(page.url()).searchParams.has('id'))
  assert.equal((await send(root,{type:'listResults',taskId})).total,1)
  assert.equal((await send(root,{type:'deleteResult',id,revision:rev})).error,'RESULT_NOT_FOUND')
  assert.ok((await send(root,{type:'load',id:taskId})).ok)
  await page.locator('#history').selectOption(otherId)
  await page.waitForFunction(()=>document.querySelector('#status').textContent==='已读取 0 条完整数据')
  assert.equal(new URL(page.url()).searchParams.get('id'),otherId)
  await page.reload()
  await page.waitForFunction(()=>document.querySelector('#status').textContent==='已读取 0 条完整数据')
  await page.locator('#history').selectOption('')
  assert.equal(await page.locator('#deleteResult').isDisabled(),true)
  assert.equal(new URL(page.url()).searchParams.has('id'),false)
  await page.locator('#history').selectOption(otherId)
  await page.waitForFunction(()=>document.querySelector('#status').textContent==='已读取 0 条完整数据')
  page.once('dialog',d=>d.accept())
  await page.locator('#deleteResult').click()
  await page.waitForFunction(()=>document.querySelector('#status').textContent.includes('暂无历史采集结果'))
  await assert.rejects(fs.access(otherFile),{code:'ENOENT'})
  assert.equal((await send(root,{type:'listResults'})).total,0)
 }finally{await browser?.close();if(server)await new Promise(r=>server.close(r));await fs.rm(root,{recursive:true,force:true})}
})
