const test=require('node:test')
const assert=require('node:assert/strict')
const {watchRun}=require('../extension/native-client.js')
const {retryRead}=require('../recovery.cjs')
const {run}=require('../run-task.cjs')
const {ChromeAdapter}=require('../chrome-adapter.cjs')
const {runResults}=require('../native/run-results.cjs')
const {combinedHistory}=require('../data/history.cjs')
const {translate}=require('../telegram/session.cjs')
const {collectBatch}=require('../telegram/batch.cjs')
const {repeat}=require('../telegram/schedule.cjs')
const {defaults}=require('../telegram/schema.cjs')

const wait=async()=>{}
const error=(code,retryAfter)=>Object.assign(Error('test'),{code,retryAfter})
const ext={nodeName:'ExtractDataAction',List:[{key:'name',type:'Text',XPath:'//h1'}]}
const navigate=(urls,steps=[ext])=>({nodeName:'NavigateAction',key:'nav',List:urls.map(value=>({value})),steps,WaitSeconds:0})

test('progress extends the idle deadline, replayed frames and hard limits cannot',t=>{
    t.mock.timers.enable({apis:['setTimeout']})
    const expired=[]
    const clock=watchRun(reason=>expired.push(reason))
    const minute=60000
    for(let i=1;i<=120;i++) {
        t.mock.timers.tick(10*minute)
        clock.progress({completed:i})
    }
    assert.deepEqual(expired,[])
    t.mock.timers.tick(14*minute)
    clock.progress({completed:120})
    t.mock.timers.tick(minute)
    assert.match(expired[0],/没有进展/)
    clock.close()
    const longest=watchRun(reason=>expired.push(reason))
    for(let i=1;i<=144;i++){
        t.mock.timers.tick(10*minute)
        longest.progress({completed:i})
    }
    assert.match(expired[1],/24 小时/)
    longest.close()
})

test('bounded retries honor server delay and abort during backoff',async()=>{
    const delays=[]
    let attempts=0
    const result=await retryRead(async()=>{
        if (++attempts===1) throw error(429,7)
        if (attempts===2) throw error(503)
        return 'ok'
    },{wait:async ms=>delays.push(ms)})
    assert.equal(result,'ok')
    assert.deepEqual(delays,[7000,3000])
    for (const cause of [error(401),error(403),error(429),error(429,90),error(503,75)]) {
        attempts=0
        await assert.rejects(retryRead(async()=>{attempts++;throw cause},{wait}),cause)
        assert.equal(attempts,1)
    }
    const c=new AbortController()
    await assert.rejects(retryRead(async()=>{throw error(500)},{signal:c.signal,onRetry:()=>c.abort()}),/TASK_CANCELLED/)
})

test('expired links and temporary 503 recover without replaying clicks or parsing an error page',{timeout:30000},async t=>{
    const a=new ChromeAdapter()
    await a.start({headless:true,channel:''})
    t.after(()=>a.close())
    const calls=[],events=[]
    await a.page.route('http://localhost/**',r=>{
        const name=new URL(r.request().url()).pathname.slice(1)
        const status=name==='gone'?404:name==='busy'&&!calls.includes(name)?503:200
        calls.push(name)
        return r.fulfill({status,contentType:'text/html',body:'<h1>'+name+'</h1><button onclick="sessionStorage.hits=(sessionStorage.hits||String())+location.pathname">hit</button>' })
    })
    const step=navigate(['one','gone','busy','gone'].map(x=>'http://localhost/'+x),[ext,{nodeName:'ClickAction',XPath:'//button',WaitSeconds:0}])
    const rows=await run([step],a,'',[],{wait,onRecovery:e=>events.push(e.issue)})
    assert.deepEqual(rows.map(r=>r[0].value),['one','busy'])
    assert.deepEqual(calls,['one','gone','busy','busy','gone'])
    assert.equal(await a.page.evaluate(()=>sessionStorage.hits),'/one/busy')
    assert.deepEqual(events,['skipUrl','retryWeb','skipUrl'])
    let clicked=0
    await assert.rejects(run([step],{open:async()=>{},click:async()=>{clicked++;throw error(503)},extract:async()=>[]},'',[],{wait}))
    assert.equal(clicked,1)
})

test('cyclic recursive links are bounded and repeated static pages are never clicked twice',{timeout:20000},async t=>{
    let opened=0
    const step=navigate(['a'])
    step.MaxRec=99999
    const rows=await run([step],{open:async()=>opened++,extract:async()=>[{key:'link',value:'a',out:'nav'}]})
    assert.equal(opened,2)
    assert.equal(rows.length,2)
    const a=new ChromeAdapter()
    await a.start({headless:true,channel:''})
    t.after(()=>a.close())
    await a.page.route('http://localhost/**',r=>r.fulfill({contentType:'text/html',body:'<article>1</article><button onclick="window.n++">Next</button><script>window.n=0</script>'}))
    await a.open('http://localhost/',{waitSeconds:0})
    const events=[]
    const result=await run([{nodeName:'LoopAction',List:[{value:'//article'}],pagination:{xpath:'//button',maxPages:100,timeout:1},
        steps:[{nodeName:'ExtractDataAction',List:[{key:'x',type:'Text',XPath:''}]}]}],a,'',[],{onRecovery:e=>events.push(e.issue)})
    assert.equal(await a.page.evaluate(()=>window.n),1)
    assert.equal(result.length,1)
    assert.deepEqual(events,['stalledList'])
})

test('atomic snapshots reuse the result ID, are excluded from merges and retain last good rows on error',async()=>{
    const written=[]
    const rows=Array.from({length:50},(_,i)=>[{value:i}])
    const writer=runResults({id:'task'},'dir',{write:async(id,s,r)=>written.push(structuredClone(r)),storeAssets:async()=>0})
    await writer.checkpoint(rows)
    await writer.checkpoint(rows)
    assert.equal(written.length,1)
    assert.equal(written[0].partial,true)
    await assert.rejects(combinedHistory(async()=>({total:1,results:[{id:written[0].id,taskId:'task',partial:true}]}),'task'),/未完成/)
    rows.push([{value:51}])
    const result=await writer.save(rows,{warnings:[]})
    assert.equal(written[0].rows.length,50)
    assert.equal(result.id,written[0].id)
    assert.equal(result.rows.length,51)
    assert.equal(result.partial,undefined)
})

const action={...defaults(),nodeName:'TelegramAction',key:'tg',accountId:'1',chatId:'-1',title:'A',
    extraChats:[{chatId:'-2',title:'B'}],limit:3}
const messages=chat_id=>[5,4].map(id=>({chat_id,id,can_be_saved:true,date:1735689600,
    content:{_:'messageText',text:{text:String(id)}}}))
function telegram(history) {
    return {accountId:'1',invoke:async q=>q._==='getChat'?{id:q.chat_id,title:'test',type:{_:'chatTypeBasicGroup'}}:history(q)}
}
test('a hung Telegram chat is isolated after two retries, its previous cursor survives and other chats continue',async()=>{
    const old={fingerprint:'old',last:3}
    let calls=0
    const session=telegram(q=>{
        if (q.chat_id===-1) {calls++;return new Promise(()=>{})}
        return {messages:q.from_message_id?[]:messages(-2)}
    })
    const batch=await collectBatch(session,action,{wait,readTimeout:15,cursor:{byChat:{'-1':old}}})
    assert.equal(calls,3)
    assert.deepEqual(batch.cursor.byChat['-1'],old)
    assert.equal(batch.cursor.byChat['-2'].last,5)
    assert.deepEqual(batch.stats.map(item=>item.status),['deferred','done'])
    assert.equal(batch.rows.length,2)
})
test('a server replay cannot close an unfinished Telegram gap',async()=>{
    const session=telegram(q=>({messages:messages(q.chat_id)}))
    await assert.rejects(collectBatch(session,{...action,extraChats:[]},{wait}),/历史页/)
})
test('a new schedule slot recovers from disconnection, never overlaps and stops after three failed slots',async()=>{
    let calls=0
    const signal=new AbortController().signal
    const offline=()=>{calls++;throw Object.assign(Error('offline'),{temporary:true})}
    const options={signal,waiting:()=>{},sleep:wait,run:n=>n===1?offline():{count:5}}
    const result=await repeat({minutes:1,rounds:3},options)
    assert.equal(result.missed,1)
    assert.equal(result.count,10)
    calls=0
    await assert.rejects(repeat({minutes:1,rounds:48},{...options,run:offline}),/已停止/)
    assert.equal(calls,3)
    const partial=await repeat({minutes:1,rounds:2},{...options,run:()=>({
        count:1,telegramStats:[{status:'done'},{status:'deferred'}],warnings:['TELEGRAM_DEFERRED']
    })})
    assert.equal(partial.partial,2)
})

test('productive lists can exceed the old step cap, a runaway no-output loop cannot',async()=>{
    const items=Array.from({length:6500},(_,i)=>String(i))
    const list={nodeName:'LoopAction',List:[{value:'//article'}],steps:[ext]}
    const adapter={xpaths:async()=>items,extract:async(f,scope)=>[{key:'title',value:scope}]}
    const rows=await run([list],adapter)
    assert.equal(rows.length,6500)
    assert.equal(rows.at(-1)[0].value,'6499')
    await assert.rejects(run([list],{...adapter,extract:async()=>[]}),/ITERATION_LIMIT/)
})

test('three bad URLs stop further requests, last failure never forwards stale page to a click',async()=>{
    let reads=0,clicks=0
    const adapter={open:async value=>{reads++;if(value!=='ok')throw error(404)},
        click:async()=>clicks++,extract:async()=>[]}
    await assert.rejects(run([navigate(['a','b','c','d'])],adapter),/连续 3/)
    assert.equal(reads,3)
    const click={nodeName:'ClickAction',XPath:'//button',WaitSeconds:0}
    await assert.rejects(run([navigate(['ok','bad','']),click],adapter),{code:404})
    assert.equal(clicks,0)
})

test('Telegram temporary status survives both client and session translation, rate limits stay explicit',()=>{
    const translated=code=>translate(translate(error(code)))
    assert.equal(translated(503).temporary,true)
    assert.ok(!translated(401).temporary)
    const limit=translate(translate(Object.assign(Error('Too Many Requests: retry after 70'),{code:429})))
    assert.equal(limit.retryAfter,70)
    assert.ok(!limit.temporary)
})
