const {randomUUID}=require('node:crypto')

// One file per run. Atomic replacement keeps the last good snapshot readable
// even if the process disappears while writing the next one.
function runResults(saved,downloadDir,{write,storeAssets,onProgress}) {
    const id=randomUUID()
    const recovery={}
    let persisted=0,last=Date.now()
    function report(event) {
        const key=event.issue
        recovery[key]=(recovery[key]||0)+1
        onProgress?.(event)
    }
    async function save(rows,details) {
        const assetCount=await storeAssets(rows,saved.id)
        if (Buffer.byteLength(JSON.stringify(rows))>20*1024*1024) throw Error('RESULT_TOO_LARGE')
        const result={id,taskId:saved.id,taskName:saved.name,createdAt:new Date().toISOString(),
            rows,assetCount,downloadDir,recovery:{...recovery},...details}
        await write(id,'-result',result)
        persisted=rows.length
        last=Date.now()
        return result
    }
    async function checkpoint(rows) {
        if (rows.length<=persisted) return
        if (rows.length-persisted<Math.max(50,persisted/4) && Date.now()-last<30000) return
        await save(rows,{partial:true,writingPid:process.pid})
        onProgress?.({savedRows:persisted})
    }
    async function interrupt(rows) {
        if (rows.length && rows.length>=persisted) await save(rows,{partial:true})
    }
    return {save,checkpoint,interrupt,report}
}

module.exports={runResults}
