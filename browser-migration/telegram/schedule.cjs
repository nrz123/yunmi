// A bounded Telegram schedule. A fresh native request is made only after
// the preceding result and its checkpoints have been written.
function validateTask(task) {
    if (!Array.isArray(task?.steps) || !task.steps.length ||
        task.steps.some(s=>s.nodeName!=='TelegramAction' || s.incremental!==true || s.steps!=null))
        throw Error('定时采集仅支持全部由增量 Telegram 消息节点组成的任务')
}
function validateSchedule({minutes,rounds}) {
    if (!Number.isInteger(minutes) || minutes<1 || minutes>1440 ||
        !Number.isInteger(rounds) || rounds<2 || rounds>48)
        throw Error('间隔应为 1 至 1440 分钟，运行次数应为 2 至 48 次')
}
function wait(ms,signal) {
    return new Promise((resolve,reject)=>{
        const abort=()=>{clearTimeout(timer);reject(Error('TASK_CANCELLED'))}
        const timer=setTimeout(()=>{
            signal.removeEventListener('abort',abort)
            resolve()
        },ms)
        if (signal.aborted) abort()
        else signal.addEventListener('abort',abort,{once:true})
    })
}
// Both the editor and service worker use the same retry and commit rules.
function initial() {return {round:0,count:0,scanned:0,failures:0,missed:0,partial:0}}
async function advance(state,rounds,run,signal) {
    if (signal.aborted) throw Error('TASK_CANCELLED')
    state.round++
    let result
    try {
        result=await run(state.round)
        state.failures=0
    } catch (error) {
        if (signal.aborted || !error.temporary) throw error
        state.missed++
        if (++state.failures>=3 || state.round===rounds)
            throw Error('定时采集已停止，本轮连接失败。已保存 '+state.count+' 条，未完成会话保留原进度')
        return
    }
    state.count+=result.count
    state.scanned+=result.telegramScanned||0
    if (result.warnings?.includes('TELEGRAM_CURSOR_NOT_SAVED'))
        throw Error('本轮结果已保存，但增量进度写入失败，定时采集已停止')
    if (result.warnings?.some(w=>w==='TELEGRAM_UNAVAILABLE'||w==='TELEGRAM_DEFERRED')) {
        if (!result.telegramStats?.some(s=>['done','history','pending'].includes(s.status)))
            throw Error('没有可确认的成功会话，定时采集已停止')
        state.partial++
    }
    return result
}
async function repeat(schedule,{run,signal,waiting,sleep=wait}) {
    validateSchedule(schedule)
    const state=initial()
    const delay=schedule.minutes*60000
    while (state.round<schedule.rounds) {
        const result=await advance(state,schedule.rounds,run,signal)
        if (state.round===schedule.rounds) return {...state,rounds:state.round,result}
        waiting({...state,next:Date.now()+delay,result})
        await sleep(delay,signal)
    }
}
module.exports={validateTask,validateSchedule,repeat,initial,advance}
