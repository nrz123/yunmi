// Interpreter for the original Yunmi task JSON. No Electron APIs are used.
const fs=require('node:fs')
const {createHash}=require('node:crypto')
const {retryRead,temporary}=require('./recovery.cjs')
const {pages}=require('./pagination.cjs')
const {checkPage}=require('./page-state.cjs')
const {ChromeAdapter}=require('./chrome-adapter.cjs')
class Workflow {
    constructor(adapter,options={}){
        this.adapter=adapter;this.options=options;this.buffer=[]
        this.web=options.web
        this.rows=this.web?.snapshot?.rows.slice()||[]
        this.nodes=new Map();this.queues=new Map();this.signal=options.signal
        this.seenRows=new Map();this.queued=new Map()
        this.maxIterations=options.maxIterations??100000
        this.iterations=0;this.lastOutput=0;this.rowCount=0
    }
    check(){
        if(this.signal?.aborted)throw new Error('TASK_CANCELLED')
        if (this.rows.length!==this.rowCount) {
            this.rowCount=this.rows.length
            this.lastOutput=this.iterations
        }
        if (++this.iterations>this.maxIterations || this.iterations-this.lastOutput>10000)
            throw new Error('ITERATION_LIMIT')
    }
    index(steps){
        for(const step of steps||[]){
            if(step.key){
                if(this.nodes.has(step.key))throw new Error('DUPLICATE_STEP_KEY')
                this.nodes.set(step.key,step);this.queues.set(step.key,[])
            }
            this.index(step.steps)
        }
    }
    progress(step){this.options.onProgress?.({key:step.key||'',nodeName:step.nodeName||'Unknown',completed:this.iterations})}
    report(issue,detail={}) {
        this.options.onRecovery?.({issue,...detail})
    }
    enqueue(key,value,depth) {
        const target=this.nodes.get(key)
        if (!target || !['NavigateAction','EnterTextAction'].includes(target.nodeName)) throw Error('INVALID_RECURSION_TARGET')
        if (!(depth<Number(target.MaxRec||0))) return
        if (target.nodeName==='NavigateAction') {
            if (!value.trim()) return
            if (!this.queued.has(key)) this.queued.set(key,new Set())
            const seen=this.queued.get(key)
            if (seen.has(value)) return this.report('repeatLink')
            seen.add(value)
        }
        const queue=this.queues.get(key)
        if (queue.length>=Math.min(10000,this.maxIterations)) throw Error('ITERATION_LIMIT')
        queue.push({value,recursion:depth+1})
    }
    flush(){
        if(this.buffer.length){this.rows.push(this.buffer.map(field=>({...field})));this.buffer=[]}
    }
    duplicate(step) {
        // Check the in-progress row at this particular branch. A missing
        // field should not turn a temporary loading error into a match.
        if (!this.buffer.some(f=>String(f.value??'').trim()) ||
            this.buffer.some(f=>f.status && f.status!=='ok')) return false
        const entries=this.buffer.map(f=>[f.key??f.name,String(f.value??'')])
        const digest=createHash('sha256').update(JSON.stringify(entries)).digest('hex')
        if (!this.seenRows.has(step)) this.seenRows.set(step,new Set())
        const seen=this.seenRows.get(step)
        if (seen.has(digest)) return true
        seen.add(digest)
        return false
    }
    async execute(steps,scope=''){
        this.index(steps)
        if (this.web?.snapshot) this.options.onProgress?.({resuming:true,savedRows:this.rows.length})
        this.finalStep=steps.at(-1)
        const result=await this.sequence(steps,{scope,depth:0,judge:false})
        if(result==='Break'||result==='Continue'||result==='End'){}
        else if(result)throw new Error('INVALID_CONTROL_FLOW')
        this.flush()
        return this.rows
    }
    async sequence(steps,state){
        for(const step of steps||[]){
            this.check();this.progress(step)
            if (this.signal?.aborted) throw Error('TASK_CANCELLED')
            const before=this.rows.length
            const result=await this.action(step,state)
            if (!this.web && this.rows.length>before) await this.options.checkpoint?.(this.rows)
            if(result)return result
        }
    }
    async nested(step,state){return this.sequence(step.steps,{...state})}
    async each(step,state,handler){
        const queue=this.queues.get(step.key)||[]
        const list=(step.List||[]).filter(item=>!item?.RecInvalids?.includes(state.depth) &&
            (step.nodeName!=='NavigateAction'||String(item?.value??'').trim()))
        let i=0
        while(i<list.length||queue.length){
            this.check()
            const item=i<list.length?list[i++]:queue.shift()
            const control=await handler(item,i<list.length||queue.length>0)
            if(control==='End')return 'End'
            if(control==='Break')return 'Break'
        }
    }
    async delay(seconds=0){
        const ms=Number(seconds)*1000
        if(!Number.isFinite(ms)||ms<0||ms>600000)throw new Error('INVALID_WAIT')
        if(!ms)return
        await new Promise((resolve,reject)=>{
            let timer
            const abort=()=>{clearTimeout(timer);this.signal?.removeEventListener('abort',abort);reject(new Error('TASK_CANCELLED'))}
            if(this.signal?.aborted)return abort()
            timer=setTimeout(()=>{this.signal?.removeEventListener('abort',abort);resolve()},ms)
            this.signal?.addEventListener('abort',abort,{once:true})
        })
    }
    async action(step,state){
        const a=this.adapter,xpath=()=>state.scope+(step.XPath||'')
        switch(step.nodeName){
            case 'TelegramAction': {
                if (!this.options.telegram) throw Error('请通过云觅完整编辑器确认 Telegram 会话后运行')
                this.flush()
                const append=async rows=>{
                    for (const row of rows) {
                        this.check()
                        this.rows.push(row)
                    }
                    await this.options.checkpoint?.(this.rows)
                }
                const rows=await this.options.telegram(step,append)
                if (rows) await append(rows)
                break
            }
            case 'NavigateAction': {
                let failures=0,index=0,opened=false
                // Separate cookie/profile passes may legitimately revisit the same link.
                this.queued.delete(step.key)
                return this.each(step,state,async (item,more)=>{
                    index++
                    if (this.web && !this.web.enter()) return
                    const open=async()=>{
                        try {
                            await retryRead(()=>a.open(item.value,{waitSeconds:step.WaitSeconds??3,checkStatus:true,checkAccess:!!this.web}),{
                                signal:this.signal,wait:this.options.wait,
                                onRetry:detail=>this.report('retryWeb',{index,...detail})
                            })
                        } catch (error) {
                            // Do not run child actions on a failed page, or fall through
                            // to a sibling action on an unknown tab after the last URL.
                            if (this.web?.replayThrough || (!temporary(error) && ![404,410,'NO_DOCUMENT'].includes(error.code))) throw error
                            if (!more && !step.NewPage && !(opened && step===this.finalStep)) throw error
                            if (++failures>=3) throw Error('连续 3 个网址无法读取，已停止本轮')
                            this.report('skipUrl',{index})
                            return false
                        }
                        failures=0
                        opened=true
                        return true
                    }
                    const navigate=async()=>{
                        const read=()=>this.nested(step,{...state,scope:'',depth:item.recursion||0})
                        const ready=await open()
                        if (!this.web) return ready?read():undefined
                        const collect=async()=>{
                            if (ready) await read()
                            this.flush()
                            this.web.finish(this.rows.length)
                            await this.options.checkpoint?.(this.rows)
                        }
                        try { await collect() }
                        catch(error) {
                            if (error.code!=='LIST_CHANGED') throw error
                            this.web.rebuild(this.rows)
                            this.report('listChanged',{index})
                            await open()
                            await collect()
                        }
                    }
                    return step.NewPage?a.withNewPage(navigate):navigate()
                })
            }
            case 'CookieAction':
                if(this.options.persistentSession&&!step.List?.length){
                    if(step.Clear)throw Error('专用会话不允许清空 Cookie')
                    return this.nested(step,state)
                }
                return this.each(step,state,async cookies=>{
                    await a.setCookies(cookies,Boolean(step.Clear))
                    return this.nested(step,state)
                })
            case 'EnterTextAction':
                return this.each(step,state,async item=>{
                    await a.fill(xpath(),item.value)
                    if(step.Enter)await a.press(xpath(),'Enter')
                    return this.nested(step,{...state,depth:item.recursion||0})
                })
            case 'LoopAction':{
                const list=(step.List||[]).filter(item=>!item.RecInvalids?.includes(state.depth)).map(item=>state.scope+(item.value||''))
                if (step.pagination && state.scope) throw Error('自动翻页仅支持最外层元素列表')
                const report=(page,meta)=>this.options.onProgress?.({key:step.key,nodeName:step.nodeName,page,completed:this.iterations,...meta})
                for await (const targets of pages(a,list,step.pagination,this.signal,report,issue=>this.report(issue),this.web)) {
                    for (const target of targets) {
                        this.check()
                        const result=await this.nested(step,{...state,scope:target})
                        if (this.web) {
                            this.flush()
                            this.web.row()
                            await this.options.checkpoint?.(this.rows)
                        }
                        if (result==='End') return 'End'
                        if (result==='Break') return
                    }
                }
                break
            }
            case 'WaitAction':{
                const count=Number(step.LoopTime??1)
                if(!Number.isInteger(count)||count<1||count>Math.min(this.maxIterations,10000))throw new Error('INVALID_LOOP_COUNT')
                for(let i=0;i<count;i++){
                    this.check()
                    const result=await this.nested(step,state)
                    if(result==='End')return 'End'
                    if(result==='Break')break
                    await this.delay(step.WaitSeconds||0)
                }
                break
            }
            case 'ClickAction':
                state.judge=await a.click(xpath(),{button:step.Right?'right':'left',waitSeconds:step.WaitSeconds??3})
                if(state.judge)state.scope=''
                break
            case 'EditAction':
                if(await a.edit(step.List||[],xpath())===false)throw Error('EDIT_TARGET_MISSING');break
            case 'PageAction':
                if(step.Type==='Scroll')await a.scroll()
                else if(step.Type==='Back'){await a.back();state.scope=''}
                else if(step.Type==='Reload'){await a.reload();state.scope=''}
                else throw new Error('UNSUPPORTED_PAGE_ACTION: '+step.Type)
                await a.waitForStable?.(step.WaitSeconds??1)
                break
            case 'BranchAction':{
                if(step.Else&&state.judge){state.judge=false;break}
                if(step.CheckData)state.judge=this.options.checkData ?
                    Boolean(await this.options.checkData(this.buffer)) : this.duplicate(step)
                else state.judge=await a.exists(xpath())
                if(state.judge)return this.nested(step,state)
                break
            }
            case 'QuitAction':
                if(!['Continue','Break','End'].includes(step.Type))throw new Error('INVALID_QUIT_TYPE')
                return step.Type
            case 'ExtractDataAction':{
                const before=this.web && a.page?.url()
                const records=await a.extract(step.List||[],state.scope)
                if (this.web && a.page && (before!==a.page.url() || records.some(f=>f.status==='not_found')))
                    await checkPage(a.page)
                const media=new Map()
                for(const field of records){
                    if (field.relocated) this.report('relocated')
                    if (field.status==='ambiguous') this.report('ambiguous')
                    if(field.type==='VIDEO'){
                        const url=field.value
                        if(field.status!=='ok'||!/^(https?:|blob:)/i.test(url||'')){
                            field.mediaError=field.error||String(field.status==='ok'?'INVALID_MEDIA_URL':field.status).toUpperCase()
                        }else{
                            if(!media.has(url)){
                                this.options.onProgress?.({media:'download'})
                                try{media.set(url,{...await a.downloadMedia(url),asset:true})}
                                catch(error){
                                    if(this.signal?.aborted)throw Error('TASK_CANCELLED')
                                    media.set(url,{mediaError:String(error.message||error).split('\n')[0].slice(0,300)})
                                }
                            }
                            Object.assign(field,media.get(url))
                        }
                        if(field.mediaError){field.status='media_error';field.value=''}
                    }
                    let value=String(field.value??'')
                    for(const reg of field.asset||field.mediaError?[]:field.regs||[]){try{value=value.replace(new RegExp(reg.source||'','img'),reg.target||'')}catch{}}
                    field.value=value
                    if(field.out&&field.status!=='media_error'&&!field.asset&&(!field.status||field.status==='ok')){
                        this.enqueue(field.out,value,state.depth)
                    }
                }
                if(!records.length)break
                if(step.IsAppend){
                    for(const record of records){
                        const old=this.buffer.find(field=>field.key===record.key)
                        if(old)old.value+='\n'+record.value
                        else this.buffer.push(record)
                    }
                }else{
                    const index=this.buffer.findIndex(field=>field.key===records[0].key)
                    if(index>=0){
                        this.rows.push(this.buffer.map(field=>({...field})))
                        this.buffer=this.buffer.slice(0,index)
                    }
                    this.buffer.push(...records)
                }
                break
            }
            default:throw new Error('UNSUPPORTED_WORKFLOW_NODE: '+step.nodeName)
        }
    }
}
async function run(steps,adapter,scope='',rows=[],options={}){
    const engine=new Workflow(adapter,options)
    for (const row of await engine.execute(steps,scope)) rows.push(row)
    return rows
}
async function main(){
    const input=JSON.parse(fs.readFileSync(process.argv[2],'utf8'))
    const task=typeof input.step==='string'?JSON.parse(input.step):input.step||input
    if(!Array.isArray(task.steps))throw new Error('Task steps required')
    const adapter=new ChromeAdapter(),controller=new AbortController()
    process.once('SIGINT',()=>controller.abort())
    try{
        await adapter.start({headless:process.env.YUNMI_HEADLESS==='1',channel:process.env.YUNMI_CHANNEL??'chrome',proxy:task.proxy,mseOrigin:task.mseOrigin})
        console.log(JSON.stringify(await run(task.steps,adapter,'',[],{signal:controller.signal}),null,2))
    }finally{await adapter.close()}
}
if(require.main===module)main().catch(e=>{console.error(e);process.exitCode=1})
module.exports={run,Workflow}
