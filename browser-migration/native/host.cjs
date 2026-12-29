// One request per Native Messaging process; the browser port remains open during a run for progress/cancel.
const fs=require('node:fs/promises')
const os=require('node:os')
const path=require('node:path')
const crypto=require('node:crypto')
const {randomUUID}=require('node:crypto')
const {watchRun}=require('../extension/native-client.js')
const {makeTask}=require('../extension/task-builder.js')
const profiles=require('./profiles.cjs')
const telegram=require('../telegram/schema.cjs')
const {withSession}=require('../telegram/session.cjs')
const {listChats,collect}=require('../telegram/history.cjs')
const root=process.env.YUNMI_NATIVE_DATA||path.join(os.homedir(),'.yunmi-native')
const MAX=256*1024
const idOk=id=>typeof id==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(id)
function filename(id,suffix){if(!idOk(id))throw new Error('INVALID_ID');return path.join(root,id+suffix+'.json')}
async function read(id,suffix){return JSON.parse(await fs.readFile(filename(id,suffix),'utf8'))}
async function write(id,suffix,data){
    const target=filename(id,suffix),tmp=target+'.'+randomUUID()+'.tmp'
    try{await fs.writeFile(tmp,JSON.stringify(data),{mode:0o600,flag:'wx'});await fs.rename(tmp,target)}
    finally{await fs.rm(tmp,{force:true})}
}
function validateUrl(value){
    let text=String(value||'').trim()
    const lower=text.toLowerCase();if(!text||(/^[a-z][a-z0-9+.-]*:\/\//i.test(text)&&!/^https?:\/\//i.test(text)))throw Error('INVALID_URL');if(!lower.startsWith('http://')&&!lower.startsWith('https://'))text='https://'+text
    const url=new URL(text)
    if(!['http:','https:'].includes(url.protocol)||url.username||url.password)throw new Error('INVALID_URL')
    return url.href
}
const summary=rows=>{
    let budget=64000
    const preview=[]
    for(const row of rows.slice(0,10)){
        const fields=[]
        for(const field of row.slice(0,32)){
            const item={name:String(field.name||field.key||'').slice(0,80),value:String(field.value??'').slice(0,200),...(field.asset?{asset:true}:{}),...(field.mediaError?{mediaError:String(field.mediaError).slice(0,200)}:{})}
            budget-=Buffer.byteLength(JSON.stringify(item))+2
            if(budget<0)break
            fields.push(item)
        }
        if(!fields.length)break
        preview.push(fields)
        if(budget<0)break
    }
    return {count:rows.length,preview,mediaFailures:rows.reduce((n,row)=>n+row.filter(f=>f.mediaError).length,0)}
}
async function storeAssets(rows,taskId){
    const dir=path.join(os.homedir(),'Downloads','Yunmi',taskId)
    let count=0
    for(const row of rows)for(const field of row){
        if(field.asset)count++
        if(field.source==='telegram')continue
        const match=typeof field.value==='string'&&field.value.match(/^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/=]+)$/)
        if(!match)continue
        const ext=match[1]==='jpeg'?'jpg':match[1]
        const data=Buffer.from(match[2],'base64')
        if(data.length>20*1024*1024)throw new Error('IMAGE_TOO_LARGE')
        const hash=crypto.createHash('sha256').update(data).digest('hex')
        await fs.mkdir(dir,{recursive:true,mode:0o700})
        const name=hash+'.'+ext
        await fs.writeFile(path.join(dir,name),data,{flag:'wx'}).catch(e=>{if(e.code!=='EEXIST')throw e})
        field.value=path.relative(os.homedir(),path.join(dir,name)).split(path.sep).join('/')
        field.asset=true;count++
    }
    return count
}
function checkWriter(result) {
    const pid=result.writingPid
    if (!result.partial || !Number.isSafeInteger(pid) || pid<=0) return
    try { process.kill(pid,0) }
    catch (e) { if (e.code==='ESRCH') return }
    throw Error('采集仍在写入，请结束后再修改')
}
function revisionOf(saved) {
    return crypto.createHash('sha256').update(JSON.stringify(saved.step)).digest('hex')
}
function parseTask(step){return typeof step==='string'?JSON.parse(step):step}
async function dispatch(m,{signal,onProgress}={}){
    if(!m||typeof m!=='object')throw new Error('INVALID_MESSAGE')
    if(['analysisList','analysisLoad','analysisSave','analysisDelete','analysisColumns','analysisGraph'].includes(m.type))return require('./analysis.cjs').analysis(root,m,{signal})
    switch(m.type){
        case 'ping':return {version:require('../package.json').version}
        case 'telegramChats':
        case 'telegramPreview':{
            if(m.type==='telegramPreview')telegram.validate(m.step)
            const bounded=AbortSignal.timeout(60000)
            const requestSignal=signal?AbortSignal.any([signal,bounded]):bounded
            return withSession(root,async session=>{
                if(m.type==='telegramChats')return listChats(session,m)
                const {rows,scanned}=await collect(session,m.step,{signal:requestSignal,preview:true})
                return {scanned,...summary(rows)}
            },{signal:requestSignal}).catch(e=>{
                if(bounded.aborted)throw Error('Telegram 预览或会话列表请求超时')
                throw e
            })
        }
        case 'profileList':return {profiles:await profiles.listProfiles(root)}
        case 'profileCreate':return {profile:await profiles.createProfile(root,m.name)}
        case 'profileOpen':return profiles.openProfile(root,m,{signal,onProgress})
        case 'save':{
            const task=makeTask(m.url,m.selection,m.name)
            const item={id:randomUUID(),...task,createdAt:new Date().toISOString()}
            await write(item.id,'-task',item)
            return {id:item.id,name:item.name,task:item.step}
        }
        case 'saveWorkflow':{
            const task=parseTask(m.task)
            const allowed=new Set(['NavigateAction','CookieAction','EnterTextAction','ClickAction','ExtractDataAction','LoopAction','BranchAction','WaitAction','EditAction','PageAction','QuitAction','TelegramAction'])
            let count=0;const keys=new Set()
            function validate(steps,depth=0,inLoop=false){
                if(!Array.isArray(steps)||depth>32)throw Error('INVALID_WORKFLOW')
                for(const step of steps){
                    if(!step||!allowed.has(step.nodeName)||++count>500||typeof step.key!=='string'||keys.has(step.key))throw Error('INVALID_NODE')
                    keys.add(step.key)
                    if(step.List!=null&&!Array.isArray(step.List))throw Error('INVALID_LIST')
                    if(step.nodeName==='TelegramAction')telegram.validate(step,false)
                    if(step.nodeName==='NavigateAction')for(const item of step.List||[])if(item?.value)validateUrl(item.value)
                    if(step.pagination!==undefined) {
                        if(step.nodeName!=='LoopAction'||inLoop)throw Error('自动翻页仅支持最外层元素列表')
                        require('../pagination.cjs').validatePagination(step.pagination)
                    }
                    if(step.steps!=null)validate(step.steps,depth+1,inLoop||step.nodeName==='LoopAction')
                }
            }
            validate(task?.steps)
            profiles.validateProfileWorkflow(task)
            if(task.profileId)await profiles.getProfile(root,task.profileId)
            if(task?.mseOrigin)require('../mse-capture.cjs').normalizeCaptureOrigin(task.mseOrigin)
            if(task?.proxy){const proxy=new URL(task.proxy);if(!['http:','https:','socks5:'].includes(proxy.protocol))throw Error('UNSUPPORTED_PROXY_PROTOCOL')}
            const id=m.id||randomUUID()
            if(m.id)await read(id,'-task')
            const old=m.id?await read(id,'-task'):null
            const item={id,name:String(m.name||'新建任务').slice(0,100),step:task,createdAt:old?.createdAt||new Date().toISOString(),updatedAt:new Date().toISOString()}
            await write(id,'-task',item)
            return {id,name:item.name,revision:revisionOf(item)}
        }
        case 'list':{
            const files=(await fs.readdir(root)).filter(file=>file.endsWith('-task.json')&&idOk(file.slice(0,-10)))
            const tasks=[]
            for(const file of files){
                const id=file.slice(0,-10)
                try{const task=await read(id,'-task');tasks.push({id,name:String(task.name||'未命名任务').slice(0,100),createdAt:task.createdAt,updatedAt:task.updatedAt||task.createdAt})}
                catch{tasks.push({id,name:'无法读取的任务',error:true})}
            }
            const query=String(m.query||'').trim().toLowerCase().slice(0,200)
            const filtered=tasks.filter(t=>!query||t.name.toLowerCase().includes(query)||t.id.includes(query))
            filtered.sort((a,b)=>String(b.updatedAt||'').localeCompare(String(a.updatedAt||''))||a.id.localeCompare(b.id))
            const offset=Math.max(0,Math.floor(Number(m.offset)||0)),limit=Math.min(100,Math.max(1,Math.floor(Number(m.limit)||100)))
            return {tasks:filtered.slice(offset,offset+limit),total:filtered.length,offset}
        }
        case 'renameTask':{
            const task=await read(m.id,'-task')
            const name=String(m.name||'').trim().slice(0,100)
            if(!name)throw Error('INVALID_NAME')
            task.name=name;task.updatedAt=new Date().toISOString()
            await write(task.id,'-task',task)
            return {id:task.id,name}
        }
        case 'copyTask':{
            const old=await read(m.id,'-task')
            const name=String(m.name||old.name+'（副本）').trim().slice(0,100)
            if(!name)throw Error('INVALID_NAME')
            const id=randomUUID(),now=new Date().toISOString()
            await write(id,'-task',{...old,id,name,createdAt:now,updatedAt:now})
            return {id,name}
        }
        case 'deleteTask':{
            const target=filename(m.id,'-task')
            // Only delete the task definition. Historical results and media remain.
            await fs.unlink(target)
            await fs.rm(filename(m.id,'-telegram'),{force:true})
            return {id:m.id,deleted:true}
        }
        case 'load':{
            const task=await read(m.id,'-task')
            return {id:task.id,name:task.name,task:task.step}
        }
        case 'run':{
            const saved=await read(m.id,'-task')
            if (m.telegramScheduleRevision!==undefined) {
                if (m.telegramScheduleRevision!==revisionOf(saved))
                    throw Error('任务配置已更改，定时采集已停止，请重新确认')
                require('../telegram/schedule.cjs').validateTask(parseTask(saved.step))
            }
            const controller=new AbortController()
            const runSignal=signal?AbortSignal.any([signal,controller.signal]):controller.signal
            const timer=watchRun(reason=>controller.abort(Error(reason)))
            try{
                const result=await require("./run-workflow.cjs").runWorkflow(saved,parseTask(saved.step),m,{
                    root,signal:runSignal,read,write,storeAssets,
                    onProgress:p=>{timer.progress(p);onProgress?.(p)}
                })
                const {id:resultId,assetCount,downloadDir,warnings,telegramScanned,rows}=result
                // Bound the preview independently from the full, local result.
                return {resultId,assetCount,downloadDir,warnings,telegramScanned,recovery:result.recovery,
                    telegramStats:result.telegramStats?.slice(0,50),...summary(rows)}
            }catch(error){
                throw controller.signal.reason||error
            }finally{timer.close()}
        }
        case 'listResults':{
            if(m.taskId!=null&&!idOk(m.taskId))throw Error('INVALID_ID')
            const entries=(await fs.readdir(root)).filter(f=>f.endsWith('-result.json')&&idOk(f.slice(0,-12)))
            const ordered=[]
            // Limit open files and retain only metadata, not entire result rows.
            for(let i=0;i<entries.length;i+=16){
                const batch=await Promise.all(entries.slice(i,i+16).map(async f=>{
                    const id=f.slice(0,-12)
                    const stat=await fs.stat(path.join(root,f)).catch(()=>null)
                    return {id,mtime:stat?.mtimeMs??0}
                }))
                ordered.push(...batch)
            }
            ordered.sort((a,b)=>b.mtime-a.mtime||a.id.localeCompare(b.id))
            const offset=Math.max(0,Math.floor(Number(m.offset)||0))
            const limit=Math.min(50,Math.max(1,Math.floor(Number(m.limit)||30)))
            const names=new Map()
            async function metadata(id,r){
                if(!Array.isArray(r.rows))throw Error('INVALID_ROWS')
                if(!r.taskName&&!names.has(r.taskId)){
                    const task=await read(r.taskId,'-task').catch(()=>null)
                    names.set(r.taskId,task?.name||'历史任务')
                }
                return {id,taskId:r.taskId,taskName:String(r.taskName||names.get(r.taskId)||'历史任务').slice(0,100),createdAt:r.createdAt,count:r.rows.length,...(r.partial?{partial:true}:{})}
            }
            const results=[]
            let total=0
            // Without a task filter, only read the requested page. With a
            // filter, scan once, parse each result at most once, retain page
            // metadata only, and keep the count exact.
            const candidates=m.taskId?ordered:ordered.slice(offset,offset+limit)
            for(const {id} of candidates){
                try{
                    const r=await read(id,'-result')
                    if(m.taskId&&r.taskId!==m.taskId)continue
                    const index=total++
                    if(!m.taskId||(index>=offset&&index<offset+limit)){
                        try{results.push(await metadata(id,r))}
                        catch{results.push({id,error:'结果文件无法读取'})}
                    }
                }catch{
                    if(!m.taskId)results.push({id,error:'结果文件无法读取'})
                }
            }
            return {results,total:m.taskId?total:ordered.length,offset}
        }
        case 'deleteResult':{
            const target=filename(m.id,'-result'),lock=target+'.lock'
            // Share the mutation lock with row editing, and reject stale views.
            const handle=await fs.open(lock,'wx',0o600).catch(e=>{if(e.code==='EEXIST')throw Error('RESULT_BUSY');throw e})
            try{
                const raw=await fs.readFile(target).catch(e=>{if(e.code==='ENOENT')throw Error('RESULT_NOT_FOUND');throw e})
                const revision=crypto.createHash('sha256').update(raw).digest('hex')
                if(m.revision!==revision)throw Error('RESULT_CHANGED')
                checkWriter(JSON.parse(raw))
                // Never delete the task or the shared per-task media directory.
                await fs.unlink(target)
                return {resultId:m.id,deleted:true}
            }finally{await handle.close();await fs.rm(lock,{force:true})}
        }
        case 'editResult':{
            const target=filename(m.id,'-result')
            // Exclusive local lock prevents two manager windows from overwriting one another.
            const lock=target+'.lock'
            const handle=await fs.open(lock,'wx',0o600).catch(e=>{if(e.code==='EEXIST')throw Error('RESULT_BUSY');throw e})
            try{
                const raw=await fs.readFile(target)
                const revision=crypto.createHash('sha256').update(raw).digest('hex')
                if(m.revision!==revision)throw Error('RESULT_CHANGED')
                const result=JSON.parse(raw.toString('utf8'))
                checkWriter(result)
                if(!Array.isArray(result.rows))throw Error('INVALID_ROWS')
                if(m.operation==='edit'){
                    if(!Number.isSafeInteger(m.row)||m.row<0||m.row>=result.rows.length||!Number.isSafeInteger(m.field)||m.field<0||m.field>=result.rows[m.row].length||typeof m.value!=='string'||m.value.length>100000)throw Error('INVALID_EDIT')
                    const field=result.rows[m.row][m.field]
                    field.value=m.value
                    delete field.asset;delete field.mediaError;delete field.mediaType;delete field.mediaBytes;delete field.mediaMethod;field.status='edited'
                }else if(m.operation==='deleteRows'){
                    if(!Array.isArray(m.indices)||!m.indices.length||m.indices.length>10000||m.indices.some(i=>!Number.isSafeInteger(i)||i<0||i>=result.rows.length))throw Error('INVALID_ROWS')
                    const indices=new Set(m.indices)
                    result.rows=result.rows.filter((_,i)=>!indices.has(i))
                }else throw Error('INVALID_OPERATION')
                result.updatedAt=new Date().toISOString()
                result.assetCount=result.rows.reduce((n,row)=>n+row.filter(f=>f.asset).length,0)
                const body=JSON.stringify(result)
                if(Buffer.byteLength(body)>20*1024*1024)throw Error('RESULT_TOO_LARGE')
                await write(m.id,'-result',result)
                return {revision:crypto.createHash('sha256').update(body).digest('hex'),count:result.rows.length,updatedAt:result.updatedAt}
            }finally{await handle.close();await fs.rm(lock,{force:true})}
        }
        case 'previewMedia':{
            const result=await read(m.id,'-result')
            if(!idOk(result.taskId))throw Error('INVALID_ID')
            return require('./media-preview.cjs').previewMedia(os.homedir(),result,m,{signal,onProgress})
        }
        case 'openMediaFolder':{
            const result=await read(m.id,'-result')
            if(!idOk(result.taskId))throw Error('INVALID_ID')
            const folder=path.join(os.homedir(),'Downloads','Yunmi',result.taskId)
            if(!(await fs.stat(folder).catch(()=>null))?.isDirectory())throw Error('MEDIA_FOLDER_NOT_FOUND')
            // Explicit user action; no shell expansion or arbitrary path input.
            const {spawn}=require('node:child_process')
            const executable=process.platform==='win32'?'explorer.exe':process.platform==='darwin'?'open':'xdg-open'
            await new Promise((resolve,reject)=>{
                const child=spawn(executable,[folder],{shell:false,stdio:'ignore',detached:true})
                child.once('error',reject);child.once('spawn',()=>{child.unref();resolve()})
            })
            return {opened:true}
        }
        case 'result':{
            const result=await read(m.id,'-result')
            return {resultId:result.id,assetCount:result.assetCount||0,downloadDir:result.downloadDir||'',warnings:result.warnings||[],...summary(result.rows)}
        }
        case 'resultChunk':{
            const target=filename(m.id,'-result')
            const offset=Math.max(0,Math.floor(Number(m.offset)||0))
            const size=Math.min(180*1024,Math.max(1024,Math.floor(Number(m.chunkSize)||180*1024)))
            const handle=await fs.open(target,'r')
            try{
                const stat=await handle.stat({bigint:true})
                const revision=[stat.ino,stat.size,stat.mtimeNs,stat.ctimeNs].join(':')
                if(m.revision!=null&&m.revision!==revision)throw Error('RESULT_CHANGED')
                const totalBytes=Number(stat.size)
                if(!Number.isSafeInteger(offset)||offset>totalBytes)throw Error('INVALID_OFFSET')
                const buffer=Buffer.alloc(size)
                const {bytesRead}=await handle.read(buffer,0,size,offset)
                const after=await handle.stat({bigint:true})
                if([after.ino,after.size,after.mtimeNs,after.ctimeNs].join(':')!==revision)throw Error('RESULT_CHANGED')
                return {resultId:m.id,revision,offset,nextOffset:offset+bytesRead,totalBytes,done:offset+bytesRead>=totalBytes,chunk:buffer.subarray(0,bytesRead).toString('base64')}
            }finally{await handle.close()}
        }
        case 'resultPage':{
            const result=await read(m.id,'-result')
            const offset=Math.max(0,Math.floor(Number(m.offset)||0))
            const limit=Math.min(50,Math.max(1,Math.floor(Number(m.limit)||25)))
            return {resultId:result.id,total:result.rows.length,offset,rows:result.rows.slice(offset,offset+limit)}
        }
        default:throw new Error('UNKNOWN_COMMAND')
    }
}
function readMessage(){
    return new Promise((resolve,reject)=>{
        let buffer=Buffer.alloc(0)
        const onData=chunk=>{
            buffer=Buffer.concat([buffer,chunk])
            if(buffer.length>MAX+4){cleanup();reject(new Error('MESSAGE_TOO_LARGE'));return}
            if(buffer.length<4)return
            const length=buffer.readUInt32LE(0)
            if(length===0||length>MAX){cleanup();reject(new Error('INVALID_LENGTH'));return}
            if(buffer.length>=length+4){
                if(buffer.length!==length+4){cleanup();reject(new Error('MULTIPLE_MESSAGES_NOT_SUPPORTED'));return}
                cleanup()
                try{resolve(JSON.parse(buffer.subarray(4).toString('utf8')))}catch(e){reject(e)}
            }
        }
        const onError=error=>{cleanup();reject(error)}
        const onEnd=()=>onError(Error('INCOMPLETE_MESSAGE'))
        const cleanup=()=>{process.stdin.off('data',onData);process.stdin.off('error',onError);process.stdin.off('end',onEnd)}
        process.stdin.on('data',onData)
        process.stdin.on('error',onError)
        process.stdin.once('end',onEnd)
        process.stdin.resume()
    })
}
function send(data){
    const body=Buffer.from(JSON.stringify(data))
    if(body.length>MAX)throw new Error('RESPONSE_TOO_LARGE')
    const length=Buffer.alloc(4);length.writeUInt32LE(body.length)
    return new Promise((resolve,reject)=>process.stdout.write(Buffer.concat([length,body]),error=>error?reject(error):resolve()))
}
async function main(){
    await fs.mkdir(root,{recursive:true,mode:0o700})
    const config=JSON.parse(await fs.readFile(path.join(root,'origin.json'),'utf8'))
    if(!/^chrome-extension:\/\/[a-p]{32}\/$/.test(config.origin)||process.argv[2]!==config.origin){await send({ok:false,error:'ORIGIN_NOT_ALLOWED'});return}
    let message
    try{message=await readMessage()}catch(e){await send({ok:false,error:String(e.message||e).slice(0,500)});return}
    const controller=new AbortController()
    process.stdin.once('end',()=>controller.abort())
    process.stdin.once('close',()=>controller.abort())
    if (message?.type==='run') {
        // Only cancellation is accepted as a second frame on this private port.
        readMessage().then(m=>{if(m?.type==='cancel')controller.abort(Error('TASK_CANCELLED'))}).catch(()=>{})
        await send({ok:true,type:'progress',progress:{cancellable:true}})
    }
    try{
        const result=await dispatch(message,{signal:controller.signal,onProgress:progress=>send({ok:true,type:'progress',progress}).catch(()=>{})})
        await send({ok:true,...result})
    }catch(error){
        if(!controller.signal.aborted||controller.signal.reason?.message==='TASK_CANCELLED')await send({ok:false,temporary:error.temporary===true,error:String(error.message||error).slice(0,500)}).catch(()=>{})
    }
}
if(require.main===module)main().then(()=>process.exit(0),error=>{process.stderr.write(String(error.message||error)+'\n');process.exit(1)})
module.exports={dispatch,readMessage,send,storeAssets}
