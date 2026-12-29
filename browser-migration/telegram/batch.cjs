const {temporary,retryRead}=require('../recovery.cjs')
const {collect} = require('./history.cjs')
const {validate,targets} = require('./schema.cjs')

// Bound each TDLib read independently, including the time before any message arrives.
function reader(session,{signal,onRetry,wait,readTimeout=60000}) {
    const invoke=async request=>{
        const download=request._==='downloadFile'
        const read=async()=>{
            let timer,abort
            const stopped=new Promise((_,reject)=>{
                abort=()=>reject(Error('TASK_CANCELLED'))
                signal?.addEventListener('abort',abort,{once:true})
                timer=setTimeout(()=>reject(Object.assign(Error('Telegram 读取超时'),{code:'ETIMEDOUT'})),
                    download?180000:readTimeout)
            })
            try { return await Promise.race([session.invoke(request),stopped]) }
            finally { clearTimeout(timer);signal?.removeEventListener('abort',abort) }
        }
        return download?read():retryRead(read,{signal,onRetry,wait})
    }
    return {...session,invoke}
}

// One TDLib session, sequential requests. Checkpoints belong to the node
// and chat ID, never the row index in a search result or the selection order.
async function collectBatch(session,step,{cursor,progress,...options}={}) {
    validate(step)
    const chats=targets(step)
    const source=reader(session,options)
    const byChat={}, rows=[], stats=[]
    let scanned=0,success=0,failures=0
    for (const [index,chat] of chats.entries()) {
        if (options.signal?.aborted) throw Error('TASK_CANCELLED')
        const {chatId,title}=chat
        // A pre-0.6 single-chat cursor already carries its account, chat and
        // filters in its fingerprint. Only collect() can accept a match.
        const previous=cursor?.byChat ? cursor.byChat[chatId] : cursor
        const report=({scanned:checked,matched})=>progress?.({
            chatIndex:index+1,chatCount:chats.length,scanned:scanned+checked,matched:rows.length+matched
        })
        report({scanned:0,matched:0})
        let batch
        try {
            if (failures>=3) throw Object.assign(Error('连续读取失败'),{temporary:true})
            batch=await collect(source,{...step,chatId,title,extraChats:[]},{
                ...options,cursor:previous,progress:report
            })
        } catch (error) {
            if (options.signal?.aborted) throw Error('TASK_CANCELLED')
            const deferred=error.temporary || temporary(error)
            if (!deferred && ![403,404].includes(error.code)) throw error
            if (chats.length===1) throw Object.assign(error,{temporary:deferred})
            failures=deferred?failures+1:0
            if (previous && (cursor?.byChat || JSON.parse(previous.fingerprint)[1]===chatId))
                byChat[chatId]=previous
            stats.push({chatId,title,scanned:0,matched:0,status:deferred?'deferred':'unavailable'})
            continue
        }
        failures=0
        success++
        await options.onChat?.(batch.rows)
        byChat[chatId]=batch.cursor
        scanned+=batch.scanned
        rows.push(...batch.rows)
        const status=batch.cursor.older?'history':batch.cursor.before?'pending':'done'
        stats.push({chatId,title,scanned:batch.scanned,matched:batch.rows.length,status})
    }
    if (options.signal?.aborted) throw Error('TASK_CANCELLED')
    if (!success && stats.some(s=>s.status==='deferred')) throw Object.assign(Error('Telegram 暂时无法读取，已保留上次进度'),{temporary:true})
    if (!success) throw Error('所选 Telegram 会话均不可用或不允许保存内容')
    return {rows,stats,scanned,cursor:chats.length===1 ? byChat[step.chatId] : {byChat}}
}
module.exports={collectBatch}
