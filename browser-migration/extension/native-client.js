/* Shared Native Messaging client: progress is not a terminal response. */
(function(root){
// Shared with the native host. Identical progress frames cannot renew a stalled run.
function watchRun(expire,idleMs=15*60*1000,limitMs=24*60*60*1000) {
    let last, idle
    const limit=setTimeout(()=>expire('单轮运行已达 24 小时上限'),limitMs)
    function renew() {
        clearTimeout(idle)
        idle=setTimeout(()=>expire('采集长时间没有进展'),idleMs)
    }
    renew()
    return {
        progress(frame) {
            if (!frame) return
            const key=JSON.stringify(frame)
            if (key!==last) { last=key; renew() }
        },
        close(){clearTimeout(idle);clearTimeout(limit)}
    }
}

// The extension's editors and its scheduler share one lock per task.
// Never queue a second run that might start later without the user noticing.
function request(message,options={}){
    if(message.type==='saveWorkflow'&&new TextEncoder().encode(JSON.stringify(message)).length>256*1024)
        return Promise.reject(Error('任务配置超过本地服务的 256 KiB 消息上限，请缩短网址或会话列表后重试'))
    const locks=globalThis.chrome?.runtime && globalThis.navigator?.locks
    if(!locks||!message.id||!['run','saveWorkflow','deleteTask','renameTask'].includes(message.type))
        return exchange(message,options)
    return locks.request('yunmi-task-'+message.id,{ifAvailable:true},lock=>{
        if(!lock)throw Error('该任务正在执行或保存，请稍后重试')
        return exchange(message,options)
    })
}
function exchange(message,{signal,onProgress,timeoutMs,runtime=globalThis.chrome?.runtime}){
    return new Promise((resolve,reject)=>{
        if(signal?.aborted){reject(Error('TASK_CANCELLED'));return}
        let port
        try{port=runtime.connectNative('com.yunmi.collector')}catch(e){reject(e);return}
        let done=false,cancellable=false,stopping
        const finish=(error,result)=>{
            if(done)return
            done=true;timer.close();clearTimeout(stopping);signal?.removeEventListener('abort',abort)
            try{port.disconnect()}catch{}
            error?reject(error):resolve(result)
        }
        const cancelled=()=>finish(Error('TASK_CANCELLED'))
        const abort=()=>{
            // Keep the port alive until the native process has flushed its snapshot.
            if (!cancellable) return cancelled()
            stopping=setTimeout(cancelled,5000)
            try { port.postMessage({type:'cancel'}) } catch { cancelled() }
        }
        // Allow the host time to save partial results before the port closes.
        const running=message.type==='run'
        const timer=watchRun(reason=>finish(Error(running?reason:'本地服务响应超时')),
            timeoutMs??(running?16:15)*60000, running?24*3600000+60000:timeoutMs??15*60000)
        signal?.addEventListener('abort',abort,{once:true})
        port.onMessage.addListener(r=>{
            if(done)return
            if(stopping && r?.type!=='progress')return cancelled()
            if(r?.ok!==true){finish(Object.assign(Error(r?.error||'本地服务错误'),{temporary:r?.temporary===true}));return}
            if(r.type==='progress'){
                if(running && r.progress?.cancellable){cancellable=true;return}
                if(running)timer.progress(r.progress)
                try{onProgress?.(r.progress)}catch(e){finish(e)}
                return
            }
            if(message.type==='run'&&(!Number.isSafeInteger(r.count)||r.count<0||typeof r.resultId!=='string'||!r.resultId.trim()||!Array.isArray(r.preview))){
                finish(Error('本地服务返回的采集结果不完整，任务未确认完成'));return
            }
            finish(null,r)
        })
        port.onDisconnect.addListener(()=>stopping?cancelled():finish(Error(runtime.lastError?.message||'本地服务在返回最终结果前断开')))
        try{port.postMessage(message)}catch(e){finish(e)}
    })
}
const api={request,watchRun}
if(typeof module!=='undefined'&&module.exports)module.exports=api
else root.YunmiNative=Object.freeze(api)
})(globalThis)
