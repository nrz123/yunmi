const {validateSchedule,initial,advance}=require('./schedule.cjs')
const key='yunmiSchedule'

// One bounded job per browser session. Serialize state changes only: stop
// must be able to abort a native request while the request is in flight.
function scheduler({storage,alarms,request,now=Date.now}) {
    let current,queue=Promise.resolve()
    function serialize(fn) {
        const next=queue.then(fn)
        queue=next.catch(()=>{})
        return next
    }
    const load=async()=> (await storage.get(key))[key]
    const store=job=>storage.set({[key]:job})
    async function finish(job,message) {
        delete job.request
        delete job.next
        await store({...job,phase:'done',message})
        await alarms.clear(key)
    }
    async function launch(job) {
        if (current) throw Error('上一轮还在运行')
        job.phase='running'
        delete job.next
        await store(job)
        const controller=new AbortController()
        current=controller
        const {signal}=controller
        const run=()=>request(job.request,{signal})
        const settle=error=>serialize(async()=>{
            current=null
            if (signal.aborted) return finish(job,'已停止')
            if (error) return finish(job,error.message)
            if (job.round>=job.rounds) return finish(job,'已完成')
            job.phase='waiting'
            job.next=now()+job.minutes*60000
            await store(job)
            await alarms.create(key,{when:job.next})
        })
        advance(job,job.rounds,run,signal).then(()=>settle(),settle)
            .catch(()=>serialize(()=>finish(job,'无法安排下一轮，已停止')))
    }
    return {
        start:({schedule,request:action,name})=>serialize(async()=>{
            validateSchedule(schedule)
            if (action?.type!=='run' || !action.id || !action.telegramScheduleRevision || !action.confirmTelegram?.length)
                throw Error('请确认 Telegram 定时任务和采集范围')
            const last=await load()
            if (current || last?.request) throw Error('已有后台定时任务，请先停止')
            const {id,telegramScheduleRevision,confirmTelegram}=action
            await alarms.clear(key)
            await launch({...initial(),name,minutes:schedule.minutes,rounds:schedule.rounds,
                request:{type:'run',id,telegramScheduleRevision,confirmTelegram}})
        }),
        stop:()=>serialize(async()=>{
            const job=await load()
            if (current) current.abort()
            else if (job?.request) await finish(job,'已停止')
        }),
        wake:()=>serialize(async()=>{
            if (current) return
            const job=await load()
            if (!job?.request) return alarms.clear(key)
            // An interrupted native run may already have committed. Never
            // assume it is safe to replay it after the worker disappears.
            if (job.phase!=='waiting') return finish(job,'上轮连接中断，请核对结果后重新启动')
            if (job.next>now()) return alarms.create(key,{when:job.next})
            await launch(job)
        }),
        idle:()=>queue
    }
}
module.exports={key,scheduler}
