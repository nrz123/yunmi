const {collect} = require('./history.cjs')
const {validate,targets} = require('./schema.cjs')

// One TDLib session, sequential requests. Checkpoints belong to the node
// and chat ID, never the row index in a search result or the selection order.
async function collectBatch(session,step,{cursor,progress,...options}={}) {
    validate(step)
    const chats=targets(step)
    const byChat={}, rows=[], stats=[]
    let scanned=0, success=0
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
            batch=await collect(session,{...step,chatId,title,extraChats:[]},{
                ...options,cursor:previous,progress:report
            })
        } catch (error) {
            if (options.signal?.aborted) throw Error('TASK_CANCELLED')
            if (chats.length===1 || ![403,404].includes(error.code)) throw error
            // Only skip inaccessible chats. Auth loss, throttling and transient
            // failures abort the run without persisting any new checkpoints.
            if (previous && (cursor?.byChat || JSON.parse(previous.fingerprint)[1]===chatId))
                byChat[chatId]=previous
            stats.push({chatId,title,scanned:0,matched:0,status:'unavailable'})
            continue
        }
        success++
        byChat[chatId]=batch.cursor
        scanned+=batch.scanned
        rows.push(...batch.rows)
        const status=batch.cursor.older?'history':batch.cursor.before?'pending':'done'
        stats.push({chatId,title,scanned:batch.scanned,matched:batch.rows.length,status})
    }
    if (options.signal?.aborted) throw Error('TASK_CANCELLED')
    if (!success) throw Error('所选 Telegram 会话均不可用或不允许保存内容')
    return {rows,stats,scanned,cursor:chats.length===1 ? byChat[step.chatId] : {byChat}}
}
module.exports={collectBatch}
