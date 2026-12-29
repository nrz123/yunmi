const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const os = require('node:os')
const path = require('node:path')
const {randomUUID} = require('node:crypto')
const {validate,defaults,permissions,unbind} = require('../telegram/schema.cjs')
const {collect,listChats} = require('../telegram/history.cjs')
const {runWorkflow} = require('../native/run-workflow.cjs')
const {storeAssets} = require('../native/host.cjs')
const {withSession,library} = require('../telegram/session.cjs')

const accountId='9001', chatId='-100002'
const action = (opts={}) => ({nodeName:'TelegramAction',key:'a',List:[],...defaults(),accountId,chatId,...opts})
const msg = (id,extra={}) => ({id,chat_id:Number(chatId),date:1735689600+id,can_be_saved:true,
    content:{_:'messageText',text:{text:'Item '+id}},sender_id:{user_id:10},...extra})
function fixture(messages,extra={}) {
    const calls=[]
    return {accountId,calls,async invoke(q){
        calls.push(q)
        if (q._==='getChats' || q._==='searchChatsOnServer') return {chat_ids:[Number(chatId)]}
        if (q._==='getChat') return {id:q.chat_id,title:'示例',type:{_:'chatTypeSupergroup',is_channel:true},...extra}
        if (q._==='getChatMessageByDate') {
            const match=messages.find(m=>m.date<=q.date)
            if (!match) throw Object.assign(Error('not found'),{code:404})
            return match
        }
        if (q._==='getChatHistory') {
            // Deliberately overlap boundaries, and return less than requested.
            return {messages:messages.filter(m=>!q.from_message_id || m.id<=q.from_message_id).slice(0,Math.min(3,q.limit))}
        }
        throw Error('unexpected request '+q._)
    }}
}
const ids = rows => rows.map(row=>row.find(f=>f.key==='telegram.id').value)
async function temporary(t) {
    const dir=await fs.mkdtemp(path.join(os.tmpdir(),'yunmi-td-'))
    t.after(()=>fs.rm(dir,{recursive:true,force:true}))
    return dir
}

test('local TDLib loads without a login and never prompts the native host', {timeout:20000},async t=>{
    const root=await temporary(t)
    await assert.rejects(withSession(root,()=>{}),/telegram:login/)
    try { require('prebuilt-tdlib').getTdjson(); require.resolve('tdl') }
    catch { return t.skip('Optional Telegram libraries not installed') }
    assert.equal(library().execute({_: 'getOption',name:'version'}).value,'1.8.73')
    // No phone number, account or messaging RPC. Stop at TDLib authentication.
    await assert.rejects(withSession(root,()=>assert.fail('unexpected auth'),{
        setup:async()=>({apiId:1,apiHash:'0'.repeat(32)}),timeout:10000
    }),/telegram:login/)
    await assert.rejects(fs.stat(path.join(root,'telegram','in-use.lock')),{code:'ENOENT'})
})

test('local bindings stripped, typed options, protected and mismatched sessions rejected',async()=>{
    const task={steps:[{nodeName:'WaitAction',steps:[action()]}]}
    const node=unbind(task).steps[0].steps[0]
    validate(node,false)
    assert.throws(()=>validate(node),/重新选择/)
    for (const bad of [{limit:1001},{title:3},{since:'2026-02-30'},{fields:['__proto__']},{media:true},
        {apiHash:'secret'},{chatId:'1e3'},{steps:[]},{List:[{token:'unexpected'}]}]) assert.throws(()=>validate(action(bad)))
    const s=fixture([],{has_protected_content:true})
    assert.deepEqual((await listChats(s)).chats,[])
    await assert.rejects(collect(s,action()),/不允许/)
    await assert.rejects(collect(fixture([],{type:{_:'chatTypeSecret'}}),action()),/不允许/)
    await assert.rejects(collect(s,action({accountId:'123'})),/账号已更换/)
    await assert.rejects(collect(s,action(),{signal:AbortSignal.abort()}),/TASK_CANCELLED/)
    assert.ok(s.calls.every(q=>q._!=='getChatHistory'))
})

test('short history pages, UTC, keyword, permissions, previews and stable IDs',async()=>{
    const s=fixture([msg(8,{can_be_saved:false}),msg(7,{self_destruct_type:{}}),msg(6,{auto_delete_in:10}),
        msg(5,{content:{_:'messagePhoto',caption:{text:'itEM photo'},photo:{sizes:[]}}}),
        msg(4),msg(3),msg(2),msg(1)])
    assert.equal((await listChats(s,{archive:true})).chats[0].kind,'频道')
    assert.equal(s.calls[0].chat_list._,'chatListArchive')
    const batch=await collect(s,action({keyword:'ITEM',since:'2025-01-01',until:'2025-01-01'}))
    assert.deepEqual(ids(batch.rows),['5','4','3','2','1'])
    assert.equal(batch.scanned,8)
    assert.equal(batch.rows[0].at(-1).value,'itEM photo')
    assert.deepEqual(ids((await collect(s,action({kind:'photo'}))).rows),['5'])
    assert.equal((await collect(s,action({since:'2025-01-02'}))).rows.length,0)
    const range=fixture([msg(3,{date:1735780000}),msg(2),msg(1)])
    assert.deepEqual(ids((await collect(range,action({until:'2025-01-01',limit:1}))).rows),['2'])
    assert.deepEqual((await collect(range,action({until:'2024-12-31'}))).rows,[])
    assert.deepEqual(ids((await collect(s,action(),{preview:true,cursor:batch.cursor})).rows),ids(batch.rows))
})

test('incremental gaps survive newer arrivals, repeated runs and changing filters',async()=>{
    const data=[msg(4),msg(3),msg(2),msg(1)]
    const s=fixture(data), step=action({limit:2})
    let cursor
    const next=async expected=>{
        const batch=await collect(s,step,{cursor})
        assert.deepEqual(ids(batch.rows),expected)
        cursor=batch.cursor
    }
    await next(['4','3'])
    await next([])
    data.unshift(...[9,8,7,6,5].map(id=>msg(id)))
    await next(['9','8'])
    data.unshift(msg(10))
    await next(['7','6'])
    await next(['5'])
    await next(['10'])
    await next([])
    step.keyword='item 9'
    await next(['9'])
})

test('a previously empty chat still catches up when the first arrivals exceed one batch',async()=>{
    const data=[], session=fixture(data), step=action({limit:2})
    const empty=await collect(session,step)
    data.push(msg(3),msg(2),msg(1))
    const first=await collect(session,step,{cursor:empty.cursor})
    const second=await collect(session,step,{cursor:first.cursor})
    assert.deepEqual(ids(first.rows).concat(ids(second.rows)),['3','2','1'])
})

test('attachment download is opt-in, bounded, saved by hash and restricted to the TDLib cache',async t=>{
    const root=await temporary(t)
    const file={id:20,size:4,local:{can_be_downloaded:true}}
    const s=fixture([msg(42,{content:{_:'messageDocument',document:{file_name:'../../evil.exe',document:file}}})])
    s.files=path.join(root,'cache')
    await fs.mkdir(s.files)
    const local=path.join(s.files,'file')
    await fs.writeFile(local,'abcd')
    const invoke=s.invoke
    let downloads=0
    s.invoke=async q=>{
        if(q._!=='downloadFile')return invoke(q)
        assert.equal(q.file_id,20);assert.equal(q.synchronous,true);downloads++
        return {...file,local:{path:local,is_downloading_completed:true}}
    }
    const options={downloadDir:path.join(root,'out'),assetPrefix:'media'}
    const step=action({media:true,fields:['file','path']})
    await collect(s,step,{preview:true})
    await collect(s,action())
    assert.equal(downloads,0)
    const batch=await collect(s,step,options)
    const field=batch.rows[0][1]
    assert.equal(field.asset,true)
    assert.match(field.value,/^media\/[a-f0-9]{64}\.bin$/)
    assert.equal(await fs.readFile(path.join(options.downloadDir,path.basename(field.value)),'utf8'),'abcd')
    file.size=101*1024*1024
    assert.match((await collect(s,step,options)).rows[0][1].mediaError,/100 MiB/)
    assert.equal(downloads,1)
    file.size=4
    s.files=root+'-other'
    await fs.mkdir(s.files);t.after(()=>fs.rm(s.files,{recursive:true,force:true}))
    assert.match((await collect(s,step,options)).rows[0][1].mediaError,/缓存/)
})

test('run confirmation, pure Telegram without Chrome, persistence before cursor, cancellation and no accidental data URI decoding',async t=>{
    const root=await temporary(t)
    const step=action(), task={steps:[step]}, saved={id:randomUUID(),name:'测试'}
    const writes=new Map(), session=fixture([msg(1,{content:{_:'messageText',text:{text:'data:image/png;base64,AAAA'}}})])
    const context={root,storeAssets,signal:new AbortController().signal,openTelegram:(_,fn)=>fn(session),
        read:async(_,suffix)=>writes.get(suffix)??[],write:async(_,suffix,data)=>writes.set(suffix,data)}
    const confirmed={confirmTelegram:permissions([step])}
    await assert.rejects(runWorkflow(saved,task,{},context),/确认 Telegram/)
    await assert.rejects(runWorkflow(saved,task,confirmed,{...context,write:async()=>{throw Error('disk full')}}),/disk full/)
    assert.equal(writes.size,0)
    const result=await runWorkflow(saved,task,confirmed,context)
    assert.equal(result.assetCount,0)
    assert.deepEqual(ids(result.rows),['1'])
    assert.deepEqual([...writes.keys()],['-result','-telegram'])
    assert.equal((await runWorkflow(saved,task,confirmed,context)).rows.length,0)
    await assert.rejects(runWorkflow(saved,task,confirmed,{...context,signal:AbortSignal.abort()}),/TASK_CANCELLED/)
})

test('mixed workflow keeps browser fields and Telegram messages in separate rows',async()=>{
    const {run}=require('../run-task.cjs')
    const data={nodeName:'ExtractDataAction',List:[{key:'web'}]}
    const rows=await run([data,action(),data],{extract:async()=>[{key:'web',value:'hello'}]},'',[],{
        telegram:async step=>(await collect(fixture([msg(3)]),step)).rows
    })
    assert.deepEqual(rows.map(r=>r[0].key),['web','telegram.chat','web'])
})
