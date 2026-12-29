const test=require('node:test')
const assert=require('node:assert/strict')
const {buildSync}=require('esbuild')
const {ChromeAdapter}=require('../chrome-adapter.cjs')
const {run}=require('../run-task.cjs')
const {listChats}=require('../telegram/history.cjs')
const {collectBatch}=require('../telegram/batch.cjs')
const {defaults}=require('../telegram/schema.cjs')

// Exercise the same bundled model that runs inside the extension.
const model={}
const code=buildSync({entryPoints:[require.resolve('../editor/model.js')],bundle:true,platform:'node',write:false})
new Function('module',code.outputFiles[0].text)(model)
const {add,remove,newNode,normalize}=model.exports

test('the final node can be removed and replaced using automatic insertion',()=>{
    const first=newNode('NavigateAction'),root={steps:[first]}
    const selected=remove(root,first.key)
    const next=newNode('TelegramAction')
    add(root,selected,next)
    assert.deepEqual(root.steps,[next])
})
test('malformed task imports fail before changing the editor',()=>{
    for(const step of [
        {nodeName:'NavigateAction',List:[null]},
        {nodeName:'LoopAction',List:'//article'},
        {nodeName:'CookieAction',List:[{}]},
        {nodeName:'ExtractDataAction',List:[{key:'x',regs:'invalid'}]},
        {nodeName:'constructor'},
        {nodeName:'LoopAction',steps:false}
    ]) assert.throws(()=>normalize({steps:[step]}))
    assert.equal(normalize({steps:[{nodeName:'NavigateAction'}]}).steps[0].List.length,0)
})
test('no-content navigation never extracts or clicks the previous document again',{timeout:30000},async t=>{
    const a=new ChromeAdapter()
    await a.start({channel:'',headless:true})
    t.after(()=>a.close())
    await a.context.route('http://localhost/**',r=>{
        const name=new URL(r.request().url()).pathname.slice(1)
        return name==='none'?r.fulfill({status:204}):r.fulfill({contentType:'text/html',
            body:'<h1>'+name+'</h1><button onclick="sessionStorage.calls=(sessionStorage.calls||String())+location.pathname">hit</button>'})
    })
    const nav={nodeName:'NavigateAction',WaitSeconds:0,List:['first','none','last'].map(n=>({value:'http://localhost/'+n})),
        steps:[{nodeName:'ClickAction',XPath:'//button',WaitSeconds:0},
            {nodeName:'ExtractDataAction',List:[{key:'title',type:'Text',XPath:'//h1'}]}]}
    const rows=await run([nav],a)
    assert.deepEqual(rows.map(r=>r[0].value),['first','last'])
    assert.equal(await a.page.evaluate(()=>sessionStorage.calls),'/first/last')
})
test('back from a popup returns to the originating list',{timeout:30000},async t=>{
    const a=new ChromeAdapter()
    await a.start({channel:'',headless:true})
    t.after(()=>a.close())
    await a.context.route('http://localhost/**',r=>r.fulfill({contentType:'text/html',
        body:r.request().url().endsWith('/detail')?'<h1>detail</h1>':'<a href="/detail" target="_blank">open</a>'}))
    await a.open('http://localhost/',{waitSeconds:0})
    const parent=a.page
    assert.equal(await a.click('//a',{waitSeconds:1}),true)
    assert.equal(await a.page.locator('h1').innerText(),'detail')
    await a.back()
    assert.ok(a.page===parent)
    assert.equal(a.context.pages().length,1)
})
test('a removed chat cannot prevent the other choices from loading',async()=>{
    const session={accountId:'10',invoke:async q=>{
        if(q._==='getChats')return {chat_ids:[-1,-2,-2]}
        if(q.chat_id===-1)throw Object.assign(Error('gone'),{code:404})
        return {id:q.chat_id,title:'active',type:{_:'chatTypeBasicGroup'}}
    }}
    const result=await listChats(session)
    assert.deepEqual(result.chats.map(c=>c.id),['-2'])
})
test('temporary failure remains retryable when another chat is unavailable',async()=>{
    const step={...defaults(),nodeName:'TelegramAction',chatId:'-1',accountId:'10',extraChats:[{chatId:'-2',title:'gone'}]}
    const session={accountId:'10',invoke:async q=>{throw Object.assign(Error('unavailable'),{code:q.chat_id===-1?503:404})}}
    await assert.rejects(collectBatch(session,step,{wait:async()=>{}}),{temporary:true})
})
test('adding another field to an existing loop keeps it relative to each list row', {timeout:30000},async t=>{
    const a=new ChromeAdapter()
    await a.start({channel:'',headless:true})
    t.after(()=>a.close())
    await a.context.route('http://localhost/**',r=>r.fulfill({contentType:'text/html',body:
        '<header>outside</header>'+[1,2,3].map(i=>'<article><h2>Title '+i+'</h2><span data-field="price" id="p'+i+'">'+i+'0</span></article>').join('')}))
    await a.open('http://localhost/',{waitSeconds:0})
    const selection=await a.page.evaluate(()=>{
        let selected
        const picker=YunmiDOM.create(data=>selected=data)
        picker.start()
        document.querySelector('#p2').click()
        const value=picker.inRows(['//article'],selected)
        picker.stop()
        return value
    })
    const {node}=model.exports.operation(selection,'extract',null,()=> '价格',true)
    assert.equal(node.nodeName,'ExtractDataAction')
    assert.equal(node.List[0].hint.attribute,'data-field')
    const loop={nodeName:'LoopAction',List:[{value:'//article'}],steps:[
        {nodeName:'ExtractDataAction',List:[{type:'Text',key:'name',XPath:'/h2'}]},node]}
    const rows=await run([loop],a)
    assert.deepEqual(rows.map(row=>row.map(f=>f.value)),[['Title 1','10'],['Title 2','20'],['Title 3','30']])
    await assert.rejects(a.page.evaluate(()=>YunmiDOM.create().inRows(['//article'],{absXPaths:['//header']})),/列表/)
})
