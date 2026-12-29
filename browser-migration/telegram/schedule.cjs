// A bounded foreground schedule. A fresh native request is made only after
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
async function repeat(schedule,{run,signal,waiting,sleep=wait}) {
    validateSchedule(schedule)
    let count=0,scanned=0,failures=0,missed=0,partial=0
    for (let round=1;round<=schedule.rounds;round++) {
        if (signal.aborted) throw Error('TASK_CANCELLED')
        let result
        try {
            result=await run(round)
            failures=0
        } catch (error) {
            if (signal.aborted || !error.temporary) throw error
            if (++failures>=3 || round===schedule.rounds)
                throw Error('定时采集已停止，本轮连接失败。已保存 '+count+' 条，未完成会话保留原进度')
            missed++
        }
        if (result) {
            count+=result.count
            scanned+=result.telegramScanned||0
            if (result.warnings?.includes('TELEGRAM_CURSOR_NOT_SAVED'))
                throw Error('本轮结果已保存，但增量进度写入失败，定时采集已停止')
            if (result.warnings?.some(w=>w==='TELEGRAM_UNAVAILABLE'||w==='TELEGRAM_DEFERRED')) {
                if (!result.telegramStats?.some(s=>['done','history','pending'].includes(s.status)))
                    throw Error('没有可确认的成功会话，定时采集已停止')
                partial++
            }
        }
        if (round===schedule.rounds) return {count,scanned,rounds:round,result,missed,partial}
        const delay=schedule.minutes*60000
        waiting({round,count,scanned,next:Date.now()+delay,result,missed,partial})
        await sleep(delay,signal)
    }
}
module.exports={validateTask,validateSchedule,repeat}
