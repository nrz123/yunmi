const test=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs/promises')
const path=require('node:path')
const os=require('node:os')
const {chromium}=require('playwright')
const {runWorkflow}=require('../native/run-workflow.cjs')
const {listChats,collect}=require('../telegram/history.cjs')

test('editor chooses a Telegram source, previews, runs twice and exports without the local binding',{timeout:90000},async t=>{
    const root=await fs.mkdtemp(path.join(os.tmpdir(),'yunmi-tg-editor-'))
    process.env.YUNMI_NATIVE_DATA=root
    const {dispatch,storeAssets}=require('../native/host.cjs')
    const browser=await chromium.launch()
    t.after(async()=>{await browser.close();await fs.rm(root,{recursive:true,force:true})})
    const session={accountId:'12',invoke:async q=>{
        if(q._==='getChats')return {chat_ids:[-123]}
        if(q._==='searchChatsOnServer')return {chat_ids:[-456]}
        if(q._==='getChat')return {id:q.chat_id,title:q.chat_id===-123?'示例群':'测试频道',type:{_:'chatTypeBasicGroup'}}
        if(q._==='getChatHistory')return {messages:[{id:7,chat_id:q.chat_id,sender_id:{user_id:17},date:1735689600,
            can_be_saved:true,content:{_:'messageText',text:{text:'hello 消息'}}}]}
        throw Error('unexpected request '+q._)
    }}
    const page=await browser.newPage({viewport:{width:460,height:850}})
    page.setDefaultTimeout(12000)
    const calls=[],errors=[],runs=[]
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
            runs.push(m)
            if(!m.confirmTelegram?.length)
                return {resultId:m.resume?.id||'new',preview:[],count:m.resume?4:5}
            const saved=await read(m.id,'-task')
            const result=await runWorkflow(saved,saved.step,m,{root,read,write,storeAssets,
                signal:new AbortController().signal,openTelegram:(_,fn)=>fn(session)})
            return {resultId:result.id,preview:result.rows,count:result.rows.length,telegramStats:result.telegramStats}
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
    const choose=async (menu,label)=>{
        await click(menu)
        await page.getByRole('menuitem',{name:label,exact:true}).click()
    }
    const exportTask=()=>choose('任务','导出任务')
    assert.ok(await page.locator('header button:visible').count()<=5)
    await choose('任务','新建 Telegram 任务')
    assert.equal(await page.locator('.canvas .step').count(),1)
    assert.deepEqual(calls,[])
    assert.equal(await page.locator('.navigation').isVisible(),false)
    assert.ok((await page.getByRole('button',{name:'刷新会话',exact:true}).boundingBox()).y<750)
    await click('刷新会话')
    await page.getByRole('checkbox',{name:'群组 · 示例群 (-123)'}).check()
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
    await page.getByLabel('搜索 Telegram 会话').fill('测试')
    await click('搜索会话')
    await page.getByText('群组 · 测试频道 (-456)',{exact:true}).last().click()
    await page.getByText('已绑定 2 个会话').waitFor()
    await click('设为预览')
    await click('预览消息')
    await page.locator('.telegram-sample').getByText('hello 消息').waitFor()
    await choose('运行方式','定时采集')
    await page.getByLabel('定时采集次数').fill('2')
    await click('确认范围')
    await page.getByText(/定时采集已完成 1 .* 2 轮，累计 1 条/).waitFor()
    assert.equal(runs.length,3)
    assert.ok(runs[2].telegramScheduleRevision)
    assert.deepEqual(runs[2].confirmTelegram[0].chatIds,['-456','-123'])
    assert.equal(await page.locator('.telegram-report li').count(),2)
    await click('停止运行')
    await page.getByText(/已停止运行/).waitFor()
    assert.equal((await dispatch({type:'listResults'})).total,3)
    const saves=calls.filter(type=>type==='saveWorkflow').length
    await choose('任务','任务管理')
    const manager=page.getByRole('dialog',{name:'本地任务管理'})
    await manager.getByRole('button',{name:'运行',exact:true}).click()
    await manager.getByRole('status').filter({hasText:'已完成 0 条记录'}).waitFor()
    assert.equal(runs.at(-1).id,results.results[0].taskId)
    assert.equal(runs.at(-1).taskRevision,runs[2].telegramScheduleRevision)
    assert.deepEqual(runs.at(-1).confirmTelegram[0].chatIds,['-456','-123'])
    assert.equal(calls.filter(type=>type==='saveWorkflow').length,saves)
    await manager.getByRole('button',{name:'更多'}).click()
    await page.getByRole('menuitem',{name:'导出原版 KLD'}).click()
    await page.getByText(/原版不支持 Telegram/).waitFor()
    await manager.locator('.ant-modal-close').click()
    await manager.waitFor({state:'hidden'})
    const [download]=await Promise.all([page.waitForEvent('download'),exportTask()])
    const json=JSON.parse(await fs.readFile(await download.path(),'utf8'))
    assert.equal(json.step.steps[0].chatId,'')
    assert.equal(json.step.steps[0].accountId,'')
    assert.deepEqual(json.step.steps[0].extraChats,[])
    assert.ok(!JSON.stringify(json).includes('测试频道'))
    assert.equal(json.step.steps[0].keyword,'hello')
    assert.equal(json.step.steps[0].backfill,true)
    await page.locator('.palette button').filter({hasText:'打开网页'}).click()
    assert.equal(await page.locator('.navigation').isVisible(),true)
    await page.locator('.palette button').filter({hasText:'元素列表'}).click()
    await page.getByText('采集列表后自动翻页').click()
    await page.getByLabel('下一页 XPath').fill('//a[@rel="next"]')
    const [mixed]=await Promise.all([page.waitForEvent('download'),exportTask()])
    const workflow=JSON.parse(await fs.readFile(await mixed.path(),'utf8'))
    assert.deepEqual(workflow.step.steps[1].steps[0].pagination,{xpath:'//a[@rel="next"]',maxPages:5,timeout:10})
    await page.getByLabel('列表加载方式').selectOption('scroll')
    await page.getByLabel('滚动方式').selectOption('screen')
    await page.getByLabel('行唯一标识属性').fill('data-id')
    await page.getByLabel('滚动区域 XPath').fill('//main')
    const [scroll]=await Promise.all([page.waitForEvent('download'),exportTask()])
    const scrolling=JSON.parse(await fs.readFile(await scroll.path(),'utf8'))
    assert.deepEqual(scrolling.step.steps[1].steps[0].pagination,{
        mode:'scroll',maxPages:10,timeout:5,distance:'screen',containerXPath:'//main',keyAttribute:'data-id'
    })
    assert.equal(await page.getByRole('button',{name:'运行方式'}).count(),0)
    // Load a saved web task after switching sources. Only explicit Continue
    // may reuse the checked snapshot. A fresh run never sends a resume token.
    const task=require('../extension/task-builder.js').makeTask('https://example.com/1',{absXPaths:['//h1']}).step
    task.steps[0].List.push({value:'https://example.com/2'})
    const {id,revision}=await dispatch({type:'saveWorkflow',name:'断点测试',task})
    const partial=require('node:crypto').randomUUID()
    await write(id,'-web',{id:partial})
    await write(partial,'-result',{id:partial,taskId:id,partial:true,rows:[[{value:'done'}]],webResume:{revision,source:1,base:1}})
    await choose('任务','任务管理')
    const resumeRow=manager.getByRole('row').filter({hasText:'断点测试'})
    const beforeResume=runs.length
    await resumeRow.getByRole('button',{name:'运行',exact:true}).click()
    const resumeDialog=page.getByRole('dialog').filter({hasText:'发现未完成的采集'})
    await resumeDialog.getByText(/取\s*消/).click()
    await resumeDialog.waitFor({state:'hidden'})
    assert.equal(runs.length,beforeResume)
    await resumeRow.getByRole('button',{name:'运行',exact:true}).click()
    await click('继续采集')
    await resumeRow.getByRole('status').filter({hasText:'已完成 4 条记录'}).waitFor()
    assert.equal(runs.at(-1).resume.id,partial)
    assert.equal(runs.at(-1).taskRevision,revision)
    await click('断点测试')
    await page.getByRole('status').filter({hasText:'已打开任务「断点测试」'}).waitFor()
    await manager.waitFor({state:'hidden'})
    await click('运行任务')
    await page.getByText(/将从第 2 \/ 2 个网址继续/).waitFor()
    await click('继续采集')
    await page.getByRole('status').filter({hasText:'已完成 4 条记录'}).waitFor()
    assert.equal(runs.at(-1).resume.id,partial)
    await click('运行任务')
    await click('从头运行')
    await page.getByRole('status').filter({hasText:'已完成 5 条记录'}).waitFor()
    assert.equal(runs.at(-1).resume,undefined)
    assert.equal(runs.at(-1).confirmMseOrigin,undefined)
    task.steps[0].steps[0].List[0].type='VIDEO'
    const videoTask=await dispatch({type:'saveWorkflow',name:'分段视频测试',task})
    await choose('任务','任务管理')
    await click('分段视频测试')
    await page.getByRole('status').filter({hasText:'已打开任务「分段视频测试」'}).waitFor()
    await manager.waitFor({state:'hidden'})
    const dialog=page.waitForEvent('dialog')
    await click('运行任务')
    assert.match((await dialog).message(),/https:\/\/example.com 自动播放/)
    await page.getByRole('status').filter({hasText:'已完成 5 条记录'}).waitFor()
    assert.equal(runs.at(-1).id,videoTask.id)
    assert.equal(runs.at(-1).confirmMseOrigin,'https://example.com')
    await choose('任务','新建网页任务')
    await page.evaluate(()=>{
        const event={addListener(){},removeListener(){}}
        const tab={id:99,url:'https://example.com/start'}
        Object.assign(chrome.tabs,{create:async()=>tab,get:async()=>tab,onUpdated:event,onRemoved:event})
    })
    await page.getByLabel('网页地址').fill('https://example.com/start')
    await click('打开')
    await page.getByRole('status').filter({hasText:'已绑定目标网页'}).waitFor()
    assert.equal(await page.getByLabel('网址列表 · 每行一个').inputValue(),'https://example.com/start')
    assert.deepEqual(errors,[])
})
