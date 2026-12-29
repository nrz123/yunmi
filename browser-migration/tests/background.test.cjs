const test=require('node:test')
const assert=require('node:assert/strict')
const {scheduler,key}=require('../telegram/background.cjs')
const message={name:'Job',schedule:{minutes:1,rounds:2},request:{
    type:'run',id:'task',telegramScheduleRevision:'abc',confirmTelegram:[{chatIds:['12']}]
}}
function fixture(run) {
    const state={},alarms=new Map(),calls=[]
    let time=1000
    const options={
        storage:{get:async()=>structuredClone(state),set:async v=>Object.assign(state,structuredClone(v))},
        alarms:{create:async(k,o)=>alarms.set(k,o.when),clear:async k=>alarms.delete(k)},
        request:async(req,opts)=>{calls.push(req);return run(req,opts)},
        now:()=>time
    }
    return {state,alarms,calls,advance:()=>time+=60000,worker:()=>scheduler(options)}
}
async function settle(worker) {
    await new Promise(resolve=>setImmediate(resolve))
    await worker.idle()
}
test('one session job survives worker sleep, ignores duplicate alarms and discards scope at the end',async()=>{
    const f=fixture(()=>({count:3,preview:[{value:'private content'}]}))
    const worker=f.worker()
    await worker.start(message)
    await settle(worker)
    await assert.rejects(worker.start(message),/已有后台/)
    assert.equal(f.calls.length,1)
    assert.equal(f.alarms.get(key),61000)
    assert.ok(!JSON.stringify(f.state).includes('private content'))
    const restarted=f.worker()
    await restarted.wake()
    assert.equal(f.calls.length,1)
    f.advance()
    await Promise.all([restarted.wake(),restarted.wake(),restarted.wake()])
    await settle(restarted)
    assert.deepEqual(f.calls,[message.request,message.request])
    assert.equal(f.state[key].count,6)
    assert.equal(f.state[key].phase,'done')
    assert.ok(!f.state[key].request)
    assert.equal(f.alarms.size,0)
})
test('stop during native work aborts the request and clears the next alarm',async()=>{
    const f=fixture((_,{signal})=>new Promise((resolve,reject)=>{
        signal.addEventListener('abort',()=>reject(Error('TASK_CANCELLED')))
    }))
    const worker=f.worker()
    await worker.start(message)
    await worker.stop()
    await settle(worker)
    assert.equal(f.state[key].message,'已停止')
    f.advance()
    await worker.wake()
    assert.equal(f.calls.length,1)
})
test('a lost worker cannot replay an unacknowledged round, task changes stop subsequent alarms',async()=>{
    const f=fixture(()=>new Promise(()=>{}))
    await f.worker().start(message)
    await f.worker().wake()
    assert.match(f.state[key].message,/未重放|连接中断/)
    assert.equal(f.calls.length,1)
    const blocked=fixture(()=>{throw Error('任务配置已更改')})
    const worker=blocked.worker()
    await worker.start(message)
    await settle(worker)
    assert.equal(blocked.state[key].message,'任务配置已更改')
    assert.equal(blocked.alarms.size,0)
    await assert.rejects(worker.start({...message,request:{type:'run',id:'task'}}),/范围/)
})
