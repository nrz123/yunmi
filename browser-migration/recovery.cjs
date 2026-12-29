// Only call this around an individual read. Never replay a workflow or a click.
const {setTimeout:sleep}=require('node:timers/promises')

function temporary(error) {
    return [408,500,502,503,504,'ETIMEDOUT','ECONNRESET','EAI_AGAIN','ENETUNREACH'].includes(error.code)
        || error.name==='TimeoutError'
        || /net::ERR_(CONNECTION_(RESET|CLOSED|TIMED_OUT)|NETWORK_CHANGED|TIMED_OUT|INTERNET_DISCONNECTED|NAME_NOT_RESOLVED)\b/.test(error.message)
}

function retryAfter(value) {
    if (!value) return
    const seconds=/^\d+$/.test(value) ? Number(value) : Math.ceil((Date.parse(value)-Date.now())/1000)
    if (Number.isFinite(seconds)) return Math.max(1,seconds)
}

async function retryRead(read,{signal,onRetry,wait=sleep}={}) {
    for (let attempt=1;;attempt++) {
        if (signal?.aborted) throw Error('TASK_CANCELLED')
        try { return await read() }
        catch (error) {
            if (signal?.aborted) throw Error('TASK_CANCELLED')
            const {code,retryAfter:seconds}=error
            if (attempt>=3 || (code===429 ? !(seconds>0) : !temporary(error)) || seconds>60) throw error
            const ms=Math.max(seconds||0,attempt===1?1:3)*1000
            onRetry?.({retry:attempt,seconds:ms/1000})
            await wait(ms,undefined,{signal}).catch(e=>{
                if (signal?.aborted) throw Error('TASK_CANCELLED')
                throw e
            })
        }
    }
}
module.exports={temporary,retryAfter,retryRead}
