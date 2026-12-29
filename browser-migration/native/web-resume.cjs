const {createHash}=require('node:crypto')
const {canResume,webProgress}=require('../web-progress.cjs')

const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex')
// Preview samples belong to the editor, never to the execution plan.
function planHash(task) {
    return createHash('sha256').update(JSON.stringify(task,(key,value)=>
        ['SampleText','TextList','result'].includes(key)?undefined:value)).digest('hex')
}
const revisionOf=saved=>hash(saved.step)

function checkWriter(result) {
    const pid=result.writingPid
    if (!result.partial || !Number.isSafeInteger(pid) || pid<=0) return
    try { process.kill(pid,0) }
    catch (e) { if (e.code==='ESRCH') return }
    throw Error('采集仍在写入，请结束后再操作')
}

async function findResume(saved,task,read) {
    if (!task || !canResume(task)) return null
    const plan=planHash(saved.step)
    if (planHash(task)!==plan) return null
    let result
    try {
        const ref=await read(saved.id,'-web')
        if (!ref?.id) return null
        result=await read(ref.id,'-result')
        if (result.id!==ref.id) return null
    } catch(e) {
        if (e.code==='ENOENT') return null
        throw e
    }
    const c=result.webResume
    if (!result.partial || result.updatedAt || result.taskId!==saved.id || !c) return null
    // Older snapshots used the full task, including preview text.
    if (c.revision!==plan && c.revision!==revisionOf(saved)) return null
    const size=task.steps.reduce((sum,step)=>sum+step.List.filter(item=>item?.value?.trim()&&!item.RecInvalids?.includes(0)).length,0)
    if (!Array.isArray(result.rows) || ![c.source,c.base,c.prior??0,c.offset??0,c.batch??0].every(n=>Number.isSafeInteger(n)&&n>=0)
        || c.source>=size || c.base+(c.prior||0)+(c.offset||0)!==result.rows.length || (c.batch && !/^[a-f\d]{64}$/.test(c.chain))) return null
    checkWriter(result)
    return {result,info:{id:result.id,token:hash(result),count:result.rows.length,
        source:c.source+1,total:size,batch:c.batch||0,offset:c.offset||0}}
}

async function prepareProgress(saved,task,request,{read,write,lock}) {
    const ref=request.resume
    const revision=planHash(saved.step)
    if (!ref) return canResume(task)?webProgress(revision):null
    // Serialize the claim with edit/delete commands. The PID protects the
    // subsequent long run and becomes reclaimable after an abrupt exit.
    return lock(ref.id,async()=>{
        const match=await findResume(saved,task,read)
        if (!match || ref.id!==match.info.id || ref.token!==match.info.token)
            throw Error('任务或断点已变化，请重新打开任务')
        await write(ref.id,'-result',{...match.result,writingPid:process.pid})
        return webProgress(revision,match.result)
    })
}

module.exports={findResume,prepareProgress,checkWriter,revisionOf}
