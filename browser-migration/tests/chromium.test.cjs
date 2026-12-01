const test=require('node:test')
const assert=require('node:assert/strict')
const http=require('node:http')
const {ChromeAdapter}=require('../chrome-adapter.cjs')
const {run}=require('../run-task.cjs')
test('shared DOM and legacy task in real Chromium, including async data and reload',async()=>{
    const server=http.createServer((req,res)=>{
        res.setHeader('Content-Type','text/html; charset=utf-8')
        res.end(`<title>Yunmi fixture</title><main id="root"></main><script>setTimeout(()=>{document.querySelector("main").innerHTML='<article><h2>Alpha</h2></article><article><h2>Beta</h2></article><input id="field"><button id="btn">click</button>'},600)</script>`)
    })
    await new Promise(r=>server.listen(0,'127.0.0.1',r))
    const adapter=new ChromeAdapter()
    try {
        await adapter.start({headless:true,channel:''})
        const url='http://127.0.0.1:'+server.address().port
        await adapter.open(url)
        await adapter.waitForElement('(//article/h2)[1]')
        assert.equal((await adapter.extract([{type:'Text',XPath:'(//h2)[1]'}]))[0].value,'Alpha')
        assert.equal((await adapter.xpaths(['//article'])).length,2)
        await adapter.fill('//input','hello')
        assert.equal(await adapter.page.locator('input').inputValue(),'hello')
        const fill=await adapter.page.evaluate(()=>{let events=[];const input=document.querySelector('input');for(const type of ['input','change','keydown'])input.addEventListener(type,e=>events.push(type+(e.key||'')));const picker=YunmiDOM.create();picker.start();picker.fill('//input','preview text',true);picker.stop();return {value:input.value,events}})
        assert.equal(fill.value,'preview text')
        assert.deepEqual(fill.events,['input','change','keydownEnter'])
        await adapter.click('//button')
        const selection=await adapter.page.evaluate(()=>{
            let result
            const picker=YunmiDOM.create(value=>result=value)
            picker.start()
            document.querySelector('h2').dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true}))
            picker.stop()
            return result
        })
        assert.equal(selection.absXPaths.length,1)
        assert.equal(await adapter.page.evaluate(xpath=>YunmiDOM.create().getNodes(xpath)[0].textContent,selection.absXPaths[0]),'Alpha')
        await adapter.reload()
        await adapter.waitForElement('(//article)[1]')
        const data=await run([{nodeName:'NavigateAction',List:[{value:url}],steps:[{nodeName:'LoopAction',List:[{value:'//article'}],steps:[{nodeName:'ExtractDataAction',List:[{key:'letter',type:'Text',XPath:'/h2'}]}]}]}],adapter)
        assert.deepEqual(data.map(r=>r[0].value),['Alpha','Beta'])
        await assert.rejects(run([{nodeName:'UnknownAction'}],adapter),/UNSUPPORTED/)
        assert.equal(await adapter.page.evaluate(()=>typeof YunmiDOM.create),'function')
    } finally {await adapter.close();await new Promise(r=>server.close(r))}
})
