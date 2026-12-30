const test=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs/promises')
const os=require('node:os')
const path=require('node:path')
const http=require('node:http')
const {chromium}=require('playwright')
const {buildSync}=require('esbuild')

const mod={}
const bundle=buildSync({entryPoints:[require.resolve('../editor/task-file.js')],bundle:true,platform:'node',write:false})
new Function('module',bundle.outputFiles[0].text)(mod)
const {parseTask,exportFile}=mod.exports

function workflow(url){
    const field={key:'4'.repeat(32),type:'Text',name:'标题',XPath:'/h2',SampleText:'example',
        regs:[{source:'^item-',target:'',result:'example'}]}
    const extract={key:'3'.repeat(32),nodeName:'ExtractDataAction',List:[field]}
    const loop={key:'2'.repeat(32),nodeName:'LoopAction',TextList:['example'],List:[{value:'//article'}],steps:[extract]}
    return {steps:[{key:'1'.repeat(32),nodeName:'NavigateAction',List:[{value:url}],WaitSeconds:0,steps:[loop]}]}
}

test('KLD preserves field references, rules and cookie groups without carrying local bindings',()=>{
    const task=workflow('https://example.com')
    const loop=task.steps[0].steps[0]
    loop.steps[0].List[0].out=task.steps[0].key
    task.steps.push({nodeName:'CookieAction',key:'5'.repeat(32),List:[[{name:'test',value:'fixture'}]]})
    task.profileId='local'
    const {name,step}=parseTask(JSON.stringify({name:'a/b',step:JSON.stringify(task)}))
    const {data,filename,cookies}=exportFile({name,task:step},true)
    assert.equal(filename,'a_b.kld')
    assert.ok(cookies)
    assert.equal(data.profileId,undefined)
    assert.deepEqual(data.steps[1].List,task.steps[1].List)
    const field=data.steps[0].steps[0].steps[0].List[0]
    assert.equal(field.out,task.steps[0].key)
    assert.deepEqual(field.regs,[{source:'^item-',target:''}])
    assert.equal(field.SampleText,undefined)
    assert.equal(data.steps[0].steps[0].TextList,undefined)
    assert.equal(loop.TextList.length,1)
    loop.pagination={xpath:'//button',maxPages:5,timeout:10}
    assert.throws(()=>exportFile({name,task},true),/JSON/)
    assert.deepEqual(exportFile({name,task}).data.step.steps[0].steps[0].pagination,loop.pagination)
    assert.throws(()=>parseTask('{bad'),/无法解析任务/)
    assert.throws(()=>parseTask('{"steps":[{"nodeName":"Unknown"}]}'),/无效流程节点/)
})

test('task manager runs KLD in Chromium, preserves the draft and stops an independent task across list reopen',{timeout:90000},async t=>{
    const root=await fs.mkdtemp(path.join(os.tmpdir(),'yunmi-manager-'))
    process.env.YUNMI_NATIVE_DATA=root
    process.env.YUNMI_NATIVE_CHANNEL=''
    process.env.CI='true'
    const {dispatch}=require('../native/host.cjs')
    const server=http.createServer((req,res)=>{
        res.setHeader('content-type','text/html; charset=utf-8')
        res.end('<article><h2>item-甲</h2></article><article><h2>item-乙</h2></article>')
    })
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
    const browser=await chromium.launch()
    const ctx=await browser.newContext({viewport:{width:460,height:850}})
    const controllers=new Map(),errors=[],calls=[]
    t.after(async()=>{
        controllers.forEach(c=>c.abort())
        server.close()
        await browser.close()
        await fs.rm(root,{recursive:true,force:true})
    })
    const task=workflow('http://127.0.0.1:'+server.address().port)
    const delay={steps:[{key:'delay',nodeName:'WaitAction',LoopTime:1,WaitSeconds:45,steps:[]}]}
    const wait=await dispatch({type:'saveWorkflow',name:'等待任务',task:delay})
    const {revision}=await dispatch({type:'load',id:wait.id})
    delay.steps[0].WaitSeconds=60
    await dispatch({type:'saveWorkflow',id:wait.id,name:'等待任务',task:delay})
    await assert.rejects(dispatch({type:'run',id:wait.id,taskRevision:revision}),/任务配置已更改/)
    await ctx.route('http://localhost/**',route=>{
        const file=new URL(route.request().url()).pathname.slice(1)
        if(!['editor.html','editor-bundle.js','editor-bundle.css'].includes(file))return route.abort()
        return route.fulfill({path:path.resolve(__dirname,'../extension',file)})
    })
    async function editor(){
        const page=await ctx.newPage()
        page.setDefaultTimeout(15000)
        page.on('pageerror',e=>errors.push(e.message))
        page.on('dialog',d=>d.accept())
        await page.exposeFunction('testNative',async m=>{
            calls.push(m.type)
            if(m.type==='cancel')return controllers.get(m.id)?.abort()
            if(m.type!=='run')return dispatch(m)
            const c=new AbortController()
            controllers.set(m.id,c)
            try{
                return await dispatch(m,{signal:c.signal,onProgress:p=>{
                    page.evaluate(([id,p])=>window.report[id]?.(p),[m.id,p]).catch(()=>{})
                }})
            }finally{controllers.delete(m.id)}
        })
        await page.addInitScript(version=>{
            window.report={}
            window.chrome=window.chrome||{}
            chrome.tabs={query:async()=>[],create:async({url})=>{window.opened=url}}
            chrome.runtime={getManifest:()=>({version}),getURL:file=>'http://localhost/'+file,connectNative(){
                let reply,id
                return {onMessage:{addListener(fn){reply=fn}},onDisconnect:{addListener(){}},
                    disconnect(){if(id)delete window.report[id]},
                    postMessage(m){
                        if(m.type==='cancel')return window.testNative({...m,id})
                        if(m.type==='run'){
                            id=m.id
                            window.report[id]=progress=>reply({ok:true,type:'progress',progress})
                            window.report[id]({cancellable:true})
                        }
                        window.testNative(m).then(r=>reply({ok:true,...r}),e=>reply({ok:false,error:e.message}))
                    }}
            }}
        },require('../extension/manifest.json').version)
        await page.goto('http://localhost/editor.html')
        await page.getByLabel('任务名',{exact:true}).fill('尚未保存的编辑')
        await page.getByRole('button',{name:'任务',exact:true}).click()
        await page.getByRole('menuitem',{name:'任务管理'}).click()
        return page
    }
    const page=await editor()
    const manager=page.getByRole('dialog',{name:'本地任务管理'})
    const row=(name,p=page)=>p.getByRole('row').filter({hasText:name})
    const click=(loc,name)=>loc.getByRole('button',{name,exact:true}).click()
    const close=async()=>{
        await manager.locator('.ant-modal-close').click()
        await manager.waitFor({state:'hidden'})
        assert.equal(await page.getByLabel('任务名',{exact:true}).inputValue(),'尚未保存的编辑')
    }
    const input=manager.locator('input[type=file]')
    assert.match(await input.getAttribute('accept'),/\.kld/)
    await input.setInputFiles({name:'导入测试.kld',mimeType:'application/octet-stream',buffer:Buffer.from('\uFEFF'+JSON.stringify(task))})
    const web=row('导入测试'),slow=row('等待任务')
    await web.waitFor()
    await click(slow,'运行')
    await slow.getByText(/延时等待/).waitFor()
    await close()
    const other=await editor()
    await click(row('等待任务',other),'运行')
    await row('等待任务',other).getByRole('alert').filter({hasText:'正在执行或保存'}).waitFor()
    await other.close()
    await click(page,'查看运行')
    await web.waitFor()
    const search=manager.getByPlaceholder('搜索任务名称或编号')
    await search.fill('没有匹配项')
    await search.press('Enter')
    await web.waitFor({state:'hidden'})
    assert.ok(await slow.getByRole('button',{name:'停止'}).isVisible())
    await manager.locator('.ant-input-clear-icon').click()
    await web.waitFor()
    await click(web,'运行')
    await web.getByText(/已完成 2 条记录/).waitFor()
    assert.equal(calls.filter(s=>s==='saveWorkflow').length,1)
    assert.equal(calls.filter(s=>s==='run').length,2)
    const {tasks}=await dispatch({type:'list',query:'导入测试'})
    const {results}=await dispatch({type:'listResults',taskId:tasks[0].id})
    const {rows}=await dispatch({type:'resultPage',id:results[0].id})
    assert.deepEqual(rows.map(r=>r[0].value),['甲','乙'])
    await click(web,'采集数据')
    const link=new URL(await page.evaluate(()=>window.opened))
    assert.equal(link.searchParams.get('task'),tasks[0].id)
    assert.equal(link.searchParams.get('id'),results[0].id)
    await click(web,'更多')
    const [download]=await Promise.all([page.waitForEvent('download'),page.getByRole('menuitem',{name:'导出原版 KLD'}).click()])
    assert.equal(download.suggestedFilename(),'导入测试.kld')
    const data=JSON.parse(await fs.readFile(await download.path(),'utf8'))
    assert.deepEqual(data,exportFile({name:'导入测试',task},true).data)
    await click(slow,'停止')
    await slow.getByText('已停止').waitFor()
    assert.equal(controllers.size,0)
    assert.ok(calls.includes('cancel'))
    await close()
    assert.deepEqual(errors,[])
})
