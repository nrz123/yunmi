const {readResultBytes} = require('./result-reader.cjs')

// Keep the per-run files independent. A combined view never becomes a
// write target, and every exported row can be traced to its original run.
async function combinedHistory(native, taskId, onProgress) {
    const runs = new Map()
    let offset = 0, total
    do {
        const page = await native({type:'listResults',taskId,offset,limit:50})
        if (total == null) total = page.total
        if (total > 100) throw Error('超过 100 个批次，请分别查看')
        if (page.total !== total || page.results.some(r=>r.error || r.taskId !== taskId) ||
            (!page.results.length && offset < total)) throw Error('RESULT_CHANGED')
        for (const run of page.results) runs.set(run.id,run)
        offset += page.results.length
    } while (offset < total)
    if (!runs.size || runs.size !== total) throw Error('RESULT_CHANGED')

    const batches = [...runs.values()].filter(b=>!b.partial).sort((a,b)=>String(a.createdAt).localeCompare(String(b.createdAt)))
    if (!batches.length) throw Error('仅有未完成的快照，请单独查看')
    const rows = []
    let size = 0
    for (const batch of batches) {
        onProgress?.(batch,rows.length)
        const bytes = await readResultBytes(native,batch.id)
        size += bytes.length
        if (size > 48*1024*1024) throw Error('合并内容超过 48 MiB，请分别查看')
        const result = JSON.parse(new TextDecoder().decode(bytes))
        if (result.taskId !== taskId || result.id !== batch.id || result.rows?.length !== batch.count)
            throw Error('RESULT_CHANGED')
        const source = [
            {key:'yunmi.batchTime',name:'采集时间',value:result.createdAt},
            {key:'yunmi.batchId',name:'采集批次',value:result.id}
        ]
        for (const row of result.rows) rows.push([...source,...row])
    }
    return {taskId,taskName:batches.at(-1).taskName,batches:batches.map(b=>b.id),rows}
}
// Combined rows always start with two synthetic batch columns. Keep the
// latest copy and its provenance, without changing the original batches.
function distinctHistoryRows(rows) {
    const seen = new Set(), result = []
    for (let i=rows.length-1;i>=0;i--) {
        const row=rows[i]
        const fields=row.slice(2)
        const valid=fields.some(f=>String(f.value??'').trim()) && fields.every(f=>!f.status || f.status==='ok')
        if (valid) {
            const key=JSON.stringify(fields.map(f=>[f.source??'web',f.key??f.name,f.type,!!f.asset,String(f.value??'')]))
            if (seen.has(key)) continue
            seen.add(key)
        }
        result.push(row)
    }
    return result.reverse()
}
module.exports = {combinedHistory,distinctHistoryRows}
