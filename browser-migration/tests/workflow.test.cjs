const test=require('node:test')
const assert=require('node:assert/strict')
const http=require('node:http')
const {ChromeAdapter}=require('../chrome-adapter.cjs')
const {run}=require('../run-task.cjs')
const ext=(key,xpath,type='Text',extra={})=>({nodeName:'ExtractDataAction',List:[{key,type,XPath:xpath,...extra}]})
test('legacy action coverage, actual Chromium',async()=>{
 const server=http.createServer((req,res)=>{
  res.setHeader('Content-Type','text/html; charset=utf-8')
  if(req.url==='/popup'){res.end('<h1>popup page</h1>');return}
  res.end('<title>fixture</title><input id="input"><button id="button" onclick="document.querySelector(\'#status\').textContent=\'clicked\'">click</button><p id="status">initial</p><p id="cookie">'+(req.headers.cookie||'')+'</p><a id="next" href="/second">next</a><a id="popup" target="_blank" href="/popup">popup</a><article><h2>A</h2></article><article><h2>B</h2></article>')
 })
 await new Promise(r=>server.listen(0,'127.0.0.1',r))
 const a=new ChromeAdapter()
 try{
  await a.start({headless:true,channel:''})
  const url='http://127.0.0.1:'+server.address().port
  const results=await run([
   {nodeName:'CookieAction',Clear:true,List:[[{url,name:'fixture',value:'yes'}]],steps:[
    {nodeName:'NavigateAction',List:[{value:url}],steps:[
     {nodeName:'EnterTextAction',XPath:'//input',List:[{value:'hello'}],steps:[]},
     {nodeName:'EditAction',XPath:'//p[@id="status"]',List:[{name:'textContent',value:'edited'}]},
     ext('edit','//p[@id="status"]'),
     {nodeName:'ClickAction',XPath:'//button',WaitSeconds:0},
     {nodeName:'BranchAction',XPath:'//p[@id="status"]',steps:[ext('click','//p[@id="status"]')]},
     {nodeName:'BranchAction',Else:true,XPath:'//p[@id="status"]',steps:[ext('incorrect','//p[@id="status"]')]},
     {nodeName:'WaitAction',LoopTime:2,WaitSeconds:0,steps:[{...ext('append','//p[@id="status"]'),IsAppend:true}]},
     ext('cookie','//p[@id="cookie"]'),
     {nodeName:'PageAction',Type:'Scroll'},
     {nodeName:'PageAction',Type:'Reload'},
     {nodeName:'LoopAction',List:[{value:'//article'}],steps:[ext('letter','/h2','Text',{regs:[{source:'A',target:'X'}]}),{nodeName:'QuitAction',Type:'Break'}]},
     {nodeName:'ClickAction',XPath:'//a[@id="next"]',WaitSeconds:1},
     {nodeName:'PageAction',Type:'Back'},
     ext('url','','URL'),
     {nodeName:'QuitAction',Type:'End'},
     ext('unreachable','//h2')
    ]}
   ]}
  ],a)
  const fields=Object.fromEntries(results.flat().map(f=>[f.key,f.value]))
  assert.equal(fields.edit,'edited')
  assert.equal(fields.click,'clicked')
  assert.equal(fields.append,'clicked\nclicked')
  assert.equal(fields.cookie,'fixture=yes')
  assert.equal(fields.letter,'X')
  assert.equal(fields.url,url+'/')
  assert.equal(fields.incorrect,undefined)
  assert.equal(fields.unreachable,undefined)
  const checkData=await run([{nodeName:'BranchAction',CheckData:true,steps:[ext('duplicate','//h2')]}],a)
  assert.deepEqual(checkData,[])
  const oldPage=a.page,oldUrl=oldPage.url()
  const newPageRows=await run([{nodeName:'NavigateAction',NewPage:true,List:[{value:url}],steps:[ext('newPage','//h2')]}],a)
  assert.equal(newPageRows.flat().find(f=>f.key==='newPage').value,'A')
  assert.equal(a.page,oldPage)
  assert.equal(a.page.url(),oldUrl)
  const scopedPopup=await run([{nodeName:'NavigateAction',NewPage:true,List:[{value:url}],steps:[{nodeName:'ClickAction',XPath:'//a[@id="popup"]',WaitSeconds:1},ext('scopedPopup','//h1')]}],a)
  assert.equal(scopedPopup.flat().find(f=>f.key==='scopedPopup').value,'popup page')
  assert.equal(a.page,oldPage)
  assert.equal(a.context.pages().length,1)
  const popupRows=await run([{nodeName:'ClickAction',XPath:'//a[@id="popup"]',WaitSeconds:1},ext('popupTitle','//h1')],a)
  assert.equal(popupRows.flat().find(f=>f.key==='popupTitle').value,'popup page')
  const recursion=await run([{nodeName:'NavigateAction',key:'nav',MaxRec:1,List:[{value:url}],steps:[{nodeName:'ExtractDataAction',List:[{key:'recursive',type:'URL',out:'nav'}]}]}],a)
  assert.equal(recursion.length,2)
  assert.equal(recursion[0][0].value,recursion[1][0].value)
  const result=await run([{nodeName:'LoopAction',List:[{value:'//article'}],steps:[{nodeName:'QuitAction',Type:'Continue'},ext('bad','/h2')]}],a)
  assert.deepEqual(result,[])
 }finally{await a.close();await new Promise(r=>server.close(r))}
})
