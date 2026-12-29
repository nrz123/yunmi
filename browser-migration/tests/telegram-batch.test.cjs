const {test}=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs/promises')
const os=require('node:os')
const path=require('node:path')
const {defaults,validate,permissions,unbind}=require('../telegram/schema.cjs')
const {collectBatch}=require('../telegram/batch.cjs')
const {validateTask,validateSchedule,repeat}=require('../telegram/schedule.cjs')
const {runWorkflow}=require('../native/run-workflow.cjs')
const action=(patch={})=>({...defaults(),key:'tg',nodeName:'TelegramAction',accountId:'51',
    chatId:'-100',title:'组一',extraChats:[{chatId:'-200',title:'组二'}],limit:2,backfill:true,...patch})
const values=rows=>rows.map(row=>row.find(f=>f.key==='telegram.text').value)
function fixture() {
    const data={'-100':[5,4,3,2,1],'-200':[2,1]},blocked=new Map(),calls=[]
    const session={accountId:'51',async invoke(q){
        calls.push(q)
        if (blocked.has(q.chat_id)) throw Object.assign(Error('restricted'),{code:blocked.get(q.chat_id)})
        if (q._==='getChat') return {id:q.chat_id,type:{_:'chatTypeBasicGroup'},title:'会话'+q.chat_id}
        assert.equal(q._,'getChatHistory')
        return {messages:data[q.chat_id].filter(id=>!q.from_message_id || id<=q.from_message_id)
            .slice(0,2).map(id=>({chat_id:q.chat_id,id,date:1750000000+id,can_be_saved:true,
                content:{_:'messageText',text:{text:q.chat_id+'/'+id}}}))}
    }}
    return {session,blocked,data,calls}
}

test('each chat keeps its own history and high-water mark through ordering, upgrades and new arrivals',async()=>{
    const {session,data,calls}=fixture()
    const legacy=action()
    delete legacy.extraChats
    let cursor=(await collectBatch(session,legacy)).cursor
    assert.equal(cursor.older,4)
    const progress=[]
    const first=await collectBatch(session,action(),{cursor,progress:p=>progress.push(p)})
    assert.deepEqual(values(first.rows),['-100/3','-100/2','-200/2','-200/1'])
    assert.deepEqual(first.stats.map(s=>s.status),['history','done'])
    assert.deepEqual([...new Set(progress.map(p=>p.chatIndex))],[1,2])
    data['-200'].unshift(4,3)
    data['-100'].unshift(6)
    const reversed=action({chatId:'-200',title:'组二',extraChats:[{chatId:'-100',title:'组一'}]})
    const second=await collectBatch(session,reversed,{cursor:first.cursor})
    assert.deepEqual(values(second.rows),['-200/4','-200/3','-100/1'])
    const last=await collectBatch(session,legacy,{cursor:second.cursor})
    assert.deepEqual(values(last.rows),['-100/6'])
    assert.equal(last.cursor.last,6)
    assert.ok(!calls.some(c=>c._==='downloadFile'))
})

test('batch isolation for unavailable chats, network failures and cancellation',async()=>{
    const {session,data,blocked}=fixture(),step=action()
    const first=await collectBatch(session,step)
    blocked.set(-100,403)
    data['-200'].unshift(3)
    const partial=await collectBatch(session,step,{cursor:first.cursor})
    assert.deepEqual(values(partial.rows),['-200/3'])
    assert.equal(partial.stats[0].status,'unavailable')
    assert.deepEqual(partial.cursor.byChat['-100'],first.cursor.byChat['-100'])
    blocked.set(-200,404)
    await assert.rejects(collectBatch(session,step),/均不可用/)
    blocked.set(-200,429)
    await assert.rejects(collectBatch(session,step),{code:429})
    blocked.clear()
    const next=await collectBatch(session,step,{cursor:partial.cursor})
    assert.deepEqual(values(next.rows),['-100/3','-100/2'])
    const controller=new AbortController()
    await assert.rejects(collectBatch(session,step,{signal:controller.signal,
        progress:p=>{if(p.chatIndex===2)controller.abort()}}),/TASK_CANCELLED/)
})

test('validate IDs, exported bindings, changed scope and refusal before opening TDLib',async()=>{
    for(const extraChats of [null,[{chatId:'-100',title:'重复'}],[{chatId:'2',title:'x',secret:'invalid'}],
        Array.from({length:20},(_,i)=>({chatId:String(i+1),title:'x'}))])
        assert.throws(()=>validate(action({extraChats})))
    assert.throws(()=>validate(action({fields:['text']})),/会话 ID/)
    assert.throws(()=>validate(action({limit:1000,extraChats:Array.from({length:5},(_,i)=>({chatId:String(i+1),title:'x'}))})),/5000/)
    const task={steps:[action()]}
    const confirmTelegram=permissions(task.steps)
    for(const patch of [{extraChats:[]},{keyword:'other'},{fields:['chatId','text']}]){
        const changed={steps:[action(patch)]}
        await assert.rejects(runWorkflow({id:'task'},changed,{confirmTelegram},{openTelegram:()=>assert.fail()}),/确认 Telegram/)
    }
    const portable=unbind(task)
    validate(portable.steps[0],false)
    assert.deepEqual(portable.steps[0].extraChats,[])
    assert.ok(!JSON.stringify(portable).includes('组二'))
})

test('bounded schedules serialize rounds, reject mixed tasks and stop on warnings and cancellation',async()=>{
    validateTask({steps:[action()]})
    for(const steps of [[],[action({incremental:false})],[action(),{nodeName:'NavigateAction'}],[{nodeName:'WaitAction',steps:[action()]}]])
        assert.throws(()=>validateTask({steps}),/仅支持/)
    for (const minutes of [null,0,0.1,1441]) assert.throws(()=>validateSchedule({minutes,rounds:3}))
    for (const rounds of [1,2.5,49]) assert.throws(()=>validateSchedule({minutes:1,rounds}))
    const signal=new AbortController().signal
    const events=[],schedule={minutes:2,rounds:3}
    const summary=await repeat(schedule,{signal,
        run:async n=>{events.push(n);return {count:n,telegramScanned:10}},
        waiting:({round})=>events.push('wait'+round),sleep:async ms=>events.push(ms)})
    assert.deepEqual(events,[1,'wait1',120000,2,'wait2',120000,3])
    assert.equal(summary.count,6)
    assert.equal(summary.scanned,30)
    const c=new AbortController()
    await assert.rejects(repeat(schedule,{signal:c.signal,waiting:()=>setImmediate(()=>c.abort()),run:async()=>({count:1})}),/TASK_CANCELLED/)
    for(const reason of ['TELEGRAM_CURSOR_NOT_SAVED','TELEGRAM_UNAVAILABLE']){
        await assert.rejects(repeat(schedule,{signal,run:async()=>({count:0,warnings:[reason]})}),/已停止/)
    }
})

test('native host pins scheduled runs to the exact saved Telegram-only task',async t=>{
    const root=await fs.mkdtemp(path.join(os.tmpdir(),'yunmi-schedule-'))
    t.after(()=>fs.rm(root,{recursive:true,force:true}))
    process.env.YUNMI_NATIVE_DATA=root
    const {dispatch}=require('../native/host.cjs')
    const task={steps:[action()]}
    const {id,revision}=await dispatch({type:'saveWorkflow',task})
    assert.ok(revision)
    const web=await dispatch({type:'saveWorkflow',id,task:{steps:[{nodeName:'PageAction',Type:'Back',key:'web'}]}})
    await assert.rejects(dispatch({type:'run',id,telegramScheduleRevision:revision}),/配置已更改/)
    await assert.rejects(dispatch({type:'run',id,telegramScheduleRevision:web.revision}),/仅支持/)
})
