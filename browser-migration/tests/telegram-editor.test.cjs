const test=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs/promises')
const path=require('node:path')
const os=require('node:os')
const {chromium}=require('playwright')
const {runWorkflow}=require('../native/run-workflow.cjs')
const {listChats,collect}=require('../telegram/history.cjs')

test('editor chooses a Telegram source, previews, runs twice and exports without the local binding',{timeout:60000},async t=>{
    const root=await fs.mkdtemp(path.join(os.tmpdir(),'yunmi-tg-editor-'))
    process.env.YUNMI_NATIVE_DATA=root
    const {dispatch,storeAssets}=require('../native/host.cjs')
    const browser=await chromium.launch()
    t.after(async()=>{await browser.close();await fs.rm(root,{recursive:true,force:true})})
    const session={accountId:'12',invoke:async q=>{
        if(q._==='getChats')return {chat_ids:[-123]}
        if(q._==='getChat')return {id:-123,title:'示例群',type:{_:'chatTypeBasicGroup'}}
        if(q._==='getChatHistory')return {messages:[{id:7,chat_id:-123,sender_id:{user_id:17},date:1735689600,
            can_be_saved:true,content:{_:'messageText',text:{text:'hello 消息'}}}]}
        throw Error('unexpected request '+q._)
    }}
    const page=await browser.newPage({viewport:{width:460,height:850}})
    page.setDefaultTimeout(12000)
    const calls=[],errors=[]
    page.on('pageerror',e=>errors.push(e.message))
    page.on('dialog',d=>d.accept())
    const read=async(id,suffix)=>JSON.parse(await fs.readFile(path.join(root,id+suffix+'.json'),'utf8'))
    const write=async(id,suffix,value)=>fs.writeFile(path.join(root,id+suffix+'.json'),JSON.stringify(value))
    await page.exposeFunction('testNative',async m=>{
        calls.push(m.type)
        if(m.type==='telegramChats')return listChats(session,m)
        if(m.type==='telegramPreview'){
            const {rows,scanned}=await collect(session,m.step,{preview:true})
            return {preview:rows,count:rows.length,scanned}
        }
        if(m.type==='run'){
            const saved=await read(m.id,'-task')
            const result=await runWorkflow(saved,saved.step,m,{root,read,write,storeAssets,
                signal:new AbortController().signal,openTelegram:(_,fn)=>fn(session)})
            return {resultId:result.id,preview:result.rows,count:result.rows.length}
        }
        return dispatch(m)
    })
    await page.addInitScript(version=>{
        window.chrome=window.chrome||{}
        window.chrome.tabs={query:async()=>[]}
        window.chrome.runtime={getManifest:()=>({version}),connectNative(){
            let reply
            return {disconnect(){},onMessage:{addListener(fn){reply=fn}},onDisconnect:{addListener(){}},
                postMessage(m){window.testNative(m).then(r=>reply({ok:true,...r}),e=>reply({ok:false,error:e.message}))}}
        }}
    },require('../extension/manifest.json').version)
    await page.route('http://localhost/**',async route=>{
        const name=new URL(route.request().url()).pathname.slice(1)
        if(!['editor.html','editor-bundle.js','editor-bundle.css'].includes(name))return route.abort()
        return route.fulfill({path:path.resolve(__dirname,'../extension',name),contentType:name.endsWith('html')?'text/html; charset=utf-8':name.endsWith('css')?'text/css':'application/javascript'})
    })
    await page.goto('http://localhost/editor.html')
    const click=name=>page.getByRole('button',{name,exact:true}).click()
    await click('新建 Telegram 任务')
    assert.equal(await page.locator('.canvas .step').count(),1)
    assert.deepEqual(calls,[])
    assert.equal(await page.locator('.navigation').isVisible(),false)
    assert.ok((await page.getByRole('button',{name:'刷新会话',exact:true}).boundingBox()).y<750)
    await click('刷新会话')
    await page.getByLabel('选择 Telegram 会话').selectOption('-123')
    await page.getByLabel('Telegram 关键词').fill('hello')
    await page.getByText('分批回采历史，再追踪新增').click()
    await click('预览消息')
    await page.locator('.telegram-sample').getByText('hello 消息').waitFor()
    assert.equal((await dispatch({type:'listResults'})).total,0)
    for(const n of [1,0]){
        await click('运行任务')
        await page.waitForFunction(n=>document.querySelector('[role=status]').textContent.startsWith('已完成 '+n+' 条'),n)
    }
    const results=await dispatch({type:'listResults'})
    assert.equal(results.total,2)
    assert.equal(results.results[0].taskId,results.results[1].taskId)
    const rows=(await dispatch({type:'resultPage',id:results.results.find(r=>r.count===1).id})).rows
    assert.equal(rows[0].at(-1).value,'hello 消息')
    const [download]=await Promise.all([page.waitForEvent('download'),page.getByText(/^导\s*出$/).first().click()])
    const json=JSON.parse(await fs.readFile(await download.path(),'utf8'))
    assert.equal(json.step.steps[0].chatId,'')
    assert.equal(json.step.steps[0].accountId,'')
    assert.equal(json.step.steps[0].keyword,'hello')
    assert.equal(json.step.steps[0].backfill,true)
    await page.locator('.palette button').filter({hasText:'打开网页'}).click()
    assert.equal(await page.locator('.navigation').isVisible(),true)
    await page.locator('.palette button').filter({hasText:'元素列表'}).click()
    await page.getByText('采集列表后自动翻页').click()
    await page.getByLabel('下一页 XPath').fill('//a[@rel="next"]')
    const [mixed]=await Promise.all([page.waitForEvent('download'),page.getByText(/^导\s*出$/).first().click()])
    const workflow=JSON.parse(await fs.readFile(await mixed.path(),'utf8'))
    assert.deepEqual(workflow.step.steps[1].steps[0].pagination,{xpath:'//a[@rel="next"]',maxPages:5,timeout:10})
    assert.deepEqual(errors,[])
})
