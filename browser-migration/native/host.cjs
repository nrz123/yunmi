// Local Chrome Native Messaging host: one bounded request per process.
const fs=require('node:fs/promises')
const os=require('node:os')
const path=require('node:path')
const {randomUUID}=require('node:crypto')
const {makeTask}=require('../extension/task-builder.js')
const {ChromeAdapter}=require('../chrome-adapter.cjs')
const {run}=require('../run-task.cjs')
const root=process.env.YUNMI_NATIVE_DATA||path.join(os.homedir(),'.yunmi-native')
const MAX=256*1024
const idOk=id=>typeof id==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(id)
function filename(id,suffix){if(!idOk(id))throw new Error('INVALID_ID');return path.join(root,id+suffix+'.json')}
async function read(id,suffix){return JSON.parse(await fs.readFile(filename(id,suffix),'utf8'))}
async function write(id,suffix,data){
    const target=filename(id,suffix)
    const tmp=target+'.'+randomUUID()+'.tmp'
    try{await fs.writeFile(tmp,JSON.stringify(data),{mode:0o600,flag:'wx'});await fs.rename(tmp,target)}
    finally{await fs.rm(tmp,{force:true})}
}
const summary=rows=>({count:rows.length,preview:rows.slice(0,10).map(row=>row.slice(0,32).map(f=>({name:f.name||f.key,value:String(f.value??'').slice(0,200)})))})
async function dispatch(m){
    if(!m||typeof m!=='object')throw new Error('INVALID_MESSAGE')
    switch(m.type){
        case 'ping':return {version:'0.2.0'}
        case 'save':{
            const task=makeTask(m.url,m.selection,m.name)
            const item={id:randomUUID(),...task,createdAt:new Date().toISOString()}
            await write(item.id,'-task',item)
            return {id:item.id,name:item.name,task:item.step}
        }
        case 'saveWorkflow':{
            const task=typeof m.task==='string'?JSON.parse(m.task):m.task
            const allowed=new Set(['NavigateAction','CookieAction','EnterTextAction','ClickAction','ExtractDataAction','LoopAction','BranchAction','WaitAction','EditAction','PageAction','QuitAction'])
            let count=0;const keys=new Set()
            function validate(steps,depth=0){
                if(!Array.isArray(steps)||depth>32)throw Error('INVALID_WORKFLOW')
                for(const s of steps){
                    if(!s||!allowed.has(s.nodeName)||++count>500||typeof s.key!=='string'||keys.has(s.key))throw Error('INVALID_NODE')
                    keys.add(s.key)
                    if(s.List!=null&&!Array.isArray(s.List))throw Error('INVALID_LIST')
                    if(s.nodeName==='NavigateAction')for(const v of s.List||[]){const u=new URL(v.value);if(!['http:','https:'].includes(u.protocol)||u.username||u.password)throw Error('INVALID_URL')}
                    if(s.steps!=null)validate(s.steps,depth+1)
                }
            }
            validate(task?.steps)
            const id=m.id||randomUUID()
            if(m.id)await read(id,'-task')
            const item={id,name:String(m.name||'新建任务').slice(0,100),step:task,createdAt:new Date().toISOString()}
            await write(id,'-task',item)
            return {id,name:item.name}
        }
        case 'list':{
            const files=(await fs.readdir(root)).filter(f=>f.endsWith('-task.json')).sort().slice(0,100)
            const tasks=[]
            for(const f of files){const id=f.slice(0,-10);if(idOk(id)){const t=await read(id,'-task');tasks.push({id,name:t.name,createdAt:t.createdAt})}}
            return {tasks}
        }
        case 'load':{
            const t=await read(m.id,'-task');return {id:t.id,name:t.name,task:t.step}
        }
        case 'run':{
            const t=await read(m.id,'-task')
            if(t.step.proxy||t.step.userAgent)throw Error('LEGACY_PROXY_OR_USER_AGENT_UNSUPPORTED')
            const adapter=new ChromeAdapter()
            const abort=new AbortController()
            const timeout=setTimeout(()=>{abort.abort();adapter.close().catch(()=>{})},90000)
            try{
                await adapter.start({headless:true,channel:process.env.YUNMI_NATIVE_CHANNEL??'chrome'})
                if(abort.signal.aborted)throw new Error('TASK_TIMEOUT')
                const rows=await run(t.step.steps,adapter,'',[],{signal:abort.signal,maxIterations:2000})
                if(abort.signal.aborted)throw new Error('TASK_TIMEOUT')
                if(Buffer.byteLength(JSON.stringify(rows))>20*1024*1024)throw new Error('RESULT_TOO_LARGE')
                const result={id:randomUUID(),taskId:t.id,createdAt:new Date().toISOString(),rows}
                await write(result.id,'-result',result)
                return {resultId:result.id,...summary(rows)}
            }finally{clearTimeout(timeout);await adapter.close()}
        }
        case 'result':{const r=await read(m.id,'-result');return {resultId:r.id,...summary(r.rows)}}
        default:throw new Error('UNKNOWN_COMMAND')
    }
}
async function readMessage(){
    let buffer=Buffer.alloc(0)
    for await(const chunk of process.stdin){
        buffer=Buffer.concat([buffer,chunk])
        if(buffer.length>MAX+4)throw new Error('MESSAGE_TOO_LARGE')
        if(buffer.length<4)continue
        const n=buffer.readUInt32LE(0)
        if(n===0||n>MAX)throw new Error('INVALID_LENGTH')
        if(buffer.length>=n+4){
            if(buffer.length!==n+4)throw new Error('MULTIPLE_MESSAGES_NOT_SUPPORTED')
            return JSON.parse(buffer.subarray(4).toString('utf8'))
        }
    }
    throw new Error('INCOMPLETE_MESSAGE')
}
function send(data){
    let body=Buffer.from(JSON.stringify(data))
    if(body.length>MAX)body=Buffer.from(JSON.stringify({ok:false,error:'RESPONSE_TOO_LARGE'}))
    const len=Buffer.alloc(4);len.writeUInt32LE(body.length)
    return new Promise((resolve,reject)=>process.stdout.write(Buffer.concat([len,body]),e=>e?reject(e):resolve()))
}
async function main(){
    try{
        await fs.mkdir(root,{recursive:true,mode:0o700})
        const config=JSON.parse(await fs.readFile(path.join(root,'origin.json'),'utf8'))
        if(!/^chrome-extension:\/\/[a-p]{32}\/$/.test(config.origin)||process.argv[2]!==config.origin)throw new Error('ORIGIN_NOT_ALLOWED')
        const message=await readMessage()
        await send({ok:true,...await dispatch(message)})
    }catch(e){await send({ok:false,error:String(e.message||e).slice(0,500)})}
}
main().then(()=>process.exit(0),e=>{console.error(e.message);process.exit(1)})
