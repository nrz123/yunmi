const test=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs/promises')
const http=require('node:http')
const os=require('node:os')
const path=require('node:path')
const {canResume}=require('../web-progress.cjs')
const {checkPage}=require('../page-state.cjs')
const {ChromeAdapter}=require('../chrome-adapter.cjs')
const {makeTask}=require('../extension/task-builder.js')
const root=require('node:fs').mkdtempSync(path.join(os.tmpdir(),'ym-web-resume-'))
process.env.YUNMI_NATIVE_DATA=root
process.env.YUNMI_NATIVE_CHANNEL=''
process.env.CI='true'
const {dispatch}=require('../native/host.cjs')
test.after(()=>fs.rm(root,{recursive:true,force:true}))
const taskFor=(url,pagination)=>{
    const task=makeTask(url,{useLoop:true,loopXPath:'//article',relXPaths:['/h2']}).step
    const loop=task.steps[0].steps[0]
    if (pagination) loop.pagination=pagination
    task.steps[0].WaitSeconds=0
    return task
}
const articles=(...names)=>names.map(n=>'<article><h2>'+n+'</h2></article>').join('')
async function serve(t,render) {
    const calls=[]
    const server=http.createServer((req,res)=>{
        calls.push(req.url)
        res.setHeader('Content-Type','text/html; charset=utf-8')
        res.end('<!doctype html>'+render(req.url))
    })
    await new Promise(r=>server.listen(0,'127.0.0.1',r))
    t.after(()=>new Promise(r=>server.close(r)))
    return {url:'http://127.0.0.1:'+server.address().port,calls}
}
async function stopAfter(task,n) {
    const {id}=await dispatch({type:'saveWorkflow',task})
    const controller=new AbortController()
    let count=0
    await assert.rejects(dispatch({type:'run',id},{
        signal:controller.signal,onProgress:p=>{
            if(p.nodeName==='ExtractDataAction'&&++count>n)controller.abort()
        }
    }),/TASK_CANCELLED/)
    const {resume}=await dispatch({type:'resumeInfo',id,task})
    assert.equal(resume.count,n)
    return {id,resume}
}
const values=r=>r.preview.map(row=>row[0].value)
const timing={timeout:60000}
test('resume a second URL at a row boundary, reject stale tokens and keep the original result ID',timing,async t=>{
    const {url,calls}=await serve(t,u=>u==='/one'?articles('A','B'):articles('C','D','E'))
    const task=taskFor(url+'/one')
    task.steps[0].List.push({value:url+'/two'})
    const {id,resume}=await stopAfter(task,3)
    assert.equal(resume.source,2)
    assert.equal(resume.offset,1)
    const changed=structuredClone(task)
    changed.steps[0].List.reverse()
    assert.equal((await dispatch({type:'resumeInfo',id,task:changed})).resume,null)
    await assert.rejects(dispatch({type:'run',id,resume:{...resume,token:'stale'}}),/断点已变化/)
    let extra=0
    const result=await dispatch({type:'run',id,resume},{onProgress:p=>{if(p.nodeName==='ExtractDataAction')extra++}})
    assert.equal(extra,2)
    assert.equal(result.resultId,resume.id)
    assert.deepEqual(values(result),['A','B','C','D','E'])
    assert.equal(calls.filter(u=>u==='/one').length,1)
    assert.equal((await dispatch({type:'listResults',taskId:id})).total,1)
    assert.equal((await dispatch({type:'resumeInfo',id,task})).resume,null)
    await assert.rejects(dispatch({type:'run',id,resume}),/断点已变化/)
})
test('an insertion rebuilds only the unfinished URL, retaining the completed source',timing,async t=>{
    let insert=false
    const {url,calls}=await serve(t,u=>u==='/one'?articles('A'):insert?articles('X','B','C'):articles('B','C'))
    const task=taskFor(url+'/one')
    task.steps[0].List.push({value:url+'/two'})
    const stopped=await stopAfter(task,2)
    insert=true
    const result=await dispatch({type:'run',...stopped})
    assert.deepEqual(values(result),['A','X','B','C'])
    assert.equal(result.recovery.listChanged,1)
    assert.equal(calls.filter(u=>u==='/one').length,1)
})
test('reconstruct same-origin history across pages and resume in the middle of the second page',timing,async t=>{
    const {url}=await serve(t,u=>u==='/two'?articles('C','D'):articles('A','B')+'<a href="/two">More</a>')
    const task=taskFor(url+'/',{xpath:'//a',maxPages:3,timeout:4})
    const stopped=await stopAfter(task,3)
    assert.equal(stopped.resume.batch,2)
    let extracts=0
    const result=await dispatch({type:'run',...stopped},{onProgress:p=>{if(p.nodeName==='ExtractDataAction')extracts++}})
    assert.equal(extracts,1)
    assert.deepEqual(values(result),['A','B','C','D'])
})
test('scroll replay skips completed windows and handles overlap',timing,async t=>{
    const {url}=await serve(t,()=>'<style>article{height:500px}</style>'+articles('A','B')+
        '<script>window.onscroll=()=>{if(!window.done){window.done=true;document.body.insertAdjacentHTML("beforeend","'+articles('C','D')+'")}}</script>')
    const task=taskFor(url+'/',{mode:'scroll',distance:'bottom',containerXPath:'',keyAttribute:'',maxPages:2,timeout:4})
    const stopped=await stopAfter(task,3)
    assert.equal(stopped.resume.batch,2)
    const result=await dispatch({type:'run',...stopped})
    assert.deepEqual(values(result),['A','B','C','D'])
})
test('an access wall preserves the last safe checkpoint and does not extract the login form',timing,async t=>{
    let login=false
    const {url}=await serve(t,()=>login?'<title>Sign in</title><input type=password>'+articles('not data'):articles('one','two'))
    const task=taskFor(url+'/')
    const stopped=await stopAfter(task,1)
    login=true
    await assert.rejects(dispatch({type:'run',...stopped}),/需要登录/)
    const {resume}=await dispatch({type:'resumeInfo',id:stopped.id,task})
    assert.equal(resume.count,1)
    login=false
    const result=await dispatch({type:'run',id:stopped.id,resume})
    assert.deepEqual(values(result),['one','two'])
})
test('guard distinguishes an ordinary login link from access walls and temporary failures',timing,async t=>{
    const adapter=new ChromeAdapter()
    await adapter.start({headless:true,channel:''})
    t.after(()=>adapter.close())
    const page=adapter.page
    await page.setContent('<h1>Article</h1><a href="/login">Login</a><p>人机验证</p><input type=password hidden>')
    await checkPage(page)
    await page.setContent('<h1>人机验证</h1>')
    await assert.rejects(checkPage(page),/人工验证/)
    await page.setContent('<title>Access denied</title>')
    await assert.rejects(checkPage(page),/拒绝访问/)
    await page.setContent('<h1>Service unavailable</h1>')
    await assert.rejects(checkPage(page),{code:503})
})
test('stateful and recursive actions cannot enter automatic web resume',()=>{
    for(const nodeName of ['ClickAction','EnterTextAction','CookieAction','EditAction','WaitAction','TelegramAction']){
        const task=taskFor('https://example.com')
        task.steps[0].steps[0].steps.push({nodeName})
        assert.equal(canResume(task),false)
    }
    const task=taskFor('https://example.com')
    task.steps[0].steps[0].steps[0].List[0].out='navigate'
    assert.equal(canResume(task),false)
})

test('picker learns a stable field, rebinds only inside its row and refuses an ambiguous replacement',timing,async t=>{
    const a=new ChromeAdapter()
    await a.start({headless:true,channel:''})
    t.after(()=>a.close())
    const html=['a','b','c'].map(x=>'<article><span data-field="price">'+x+'</span></article>').join('')
    await a.page.route('http://localhost/**',r=>r.fulfill({contentType:'text/html',body:html}))
    await a.open('http://localhost/',{waitSeconds:0})
    const selection=await a.page.evaluate(()=>{
        let selected
        const picker=YunmiDOM.create(data=>selected=data)
        picker.start()
        const cells=document.querySelectorAll('span')
        cells[0].click()
        cells[1].click()
        picker.selectSimilar()
        picker.stop()
        return selected
    })
    const task=makeTask('http://localhost/',selection).step
    const fields=task.steps[0].steps[0].steps[0].List
    assert.equal(fields[0].hint.attribute,'data-field')
    await a.page.evaluate(()=>{
        const rows=document.querySelectorAll('article')
        rows[0].innerHTML='<span>wrong</span><div><span data-field="price">A</span></div>'
        rows[1].innerHTML='<span data-field="price">B</span><span data-field="price">other</span>'
    })
    const paths=await a.xpaths([selection.loopXPath])
    const [first,second,third]=await Promise.all(paths.map(async path=>(await a.extract(fields,path))[0]))
    assert.equal(first.value,'A')
    assert.equal(first.relocated,true)
    assert.equal(second.status,'ambiguous')
    assert.equal(second.value,'')
    assert.equal(third.value,'c')
    const changed={...fields[0],XPath:'/SPAN'}
    assert.equal((await a.extract([changed],paths[0]))[0].value,'wrong')
})

test('looking at preview samples does not invalidate a checkpoint',timing,async t=>{
    const {url}=await serve(t,()=>articles('old','new'))
    const task=taskFor(url+'/')
    const loop=task.steps[0].steps[0]
    const field=loop.steps[0].List[0]
    field.regs=[{source:'one',target:'two',result:'old'}]
    const {id,resume}=await stopAfter(task,1)
    field.SampleText='preview'
    field.regs[0].result='preview'
    loop.TextList=['preview']
    assert.deepEqual((await dispatch({type:'resumeInfo',id,task})).resume,resume)
    await dispatch({type:'saveWorkflow',id,task})
    assert.deepEqual((await dispatch({type:'resumeInfo',id,task})).resume,resume)
    field.regs[0].target='three'
    assert.equal((await dispatch({type:'resumeInfo',id,task})).resume,null)
})
test('a lost next link during replay keeps the verified result instead of completing with fewer rows',timing,async t=>{
    let lost=false
    const {url}=await serve(t,u=>u==='/two'?articles('C','D'):articles('A','B')+(lost?'':'<a href="/two">More</a>'))
    const task=taskFor(url+'/',{xpath:'//a',maxPages:2,timeout:3})
    const stopped=await stopAfter(task,3)
    lost=true
    await assert.rejects(dispatch({type:'run',...stopped}),/断点/)
    const {resume}=await dispatch({type:'resumeInfo',id:stopped.id,task})
    assert.equal(resume.count,3)
    lost=false
    assert.deepEqual(values(await dispatch({type:'run',id:stopped.id,resume})),['A','B','C','D'])
})
test('a new next-page action is allowed after finishing a partly read first page',timing,async t=>{
    const {url,calls}=await serve(t,u=>u==='/two'?articles('C','D'):articles('A','B')+
        '<button onclick="location.href=\'/two\'">More</button>')
    const task=taskFor(url+'/',{xpath:'//button',maxPages:2,timeout:3})
    const stopped=await stopAfter(task,1)
    const result=await dispatch({type:'run',...stopped})
    assert.deepEqual(values(result),['A','B','C','D'])
    assert.equal(calls.filter(u=>u==='/two').length,1)
})
test('scripted next buttons are not replayed to reconstruct previous pages',timing,async t=>{
    const {url,calls}=await serve(t,u=>u==='/two'?articles('C','D'):articles('A','B')+
        '<button onclick="location.href=\'/two\'">More</button>')
    const task=taskFor(url+'/',{xpath:'//button',maxPages:2,timeout:3})
    const stopped=await stopAfter(task,3)
    await assert.rejects(dispatch({type:'run',...stopped}),/脚本或按钮翻页/)
    assert.equal(calls.filter(u=>u==='/two').length,1)
    assert.equal((await dispatch({type:'resumeInfo',id:stopped.id,task})).resume.count,3)
})
