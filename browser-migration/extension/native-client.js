/* Shared Native Messaging client: progress is not a terminal response. */
(function(root){
function request(message,{signal,onProgress,timeoutMs=15*60*1000,runtime=globalThis.chrome?.runtime}={}){
    return new Promise((resolve,reject)=>{
        if(signal?.aborted){reject(Error('TASK_CANCELLED'));return}
        let port
        try{port=runtime.connectNative('com.yunmi.collector')}catch(e){reject(e);return}
        let done=false
        const finish=(error,result)=>{
            if(done)return
            done=true;clearTimeout(timer);signal?.removeEventListener('abort',abort)
            try{port.disconnect()}catch{}
            error?reject(error):resolve(result)
        }
        const abort=()=>finish(Error('TASK_CANCELLED'))
        const timer=setTimeout(()=>finish(Error('本地服务响应超时')),timeoutMs)
        signal?.addEventListener('abort',abort,{once:true})
        port.onMessage.addListener(r=>{
            if(done)return
            if(r?.ok!==true){finish(Error(r?.error||'本地服务错误'));return}
            if(r.type==='progress'){
                try{onProgress?.(r.progress)}catch(e){finish(e)}
                return
            }
            if(message.type==='run'&&(!Number.isSafeInteger(r.count)||r.count<0||typeof r.resultId!=='string'||!r.resultId.trim()||!Array.isArray(r.preview))){
                finish(Error('本地服务返回的采集结果不完整，任务未确认完成'));return
            }
            finish(null,r)
        })
        port.onDisconnect.addListener(()=>finish(Error(runtime.lastError?.message||'本地服务在返回最终结果前断开')))
        try{port.postMessage(message)}catch(e){finish(e)}
    })
}
const api={request}
if(typeof module!=='undefined'&&module.exports)module.exports=api
else root.YunmiNative=Object.freeze(api)
})(globalThis)
