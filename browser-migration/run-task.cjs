// Electron-independent legacy interpreter. Explicit errors for unsupported variants.
const fs=require('node:fs')
const {ChromeAdapter}=require('./chrome-adapter.cjs')
class Workflow {
    constructor(adapter,options={}){
        this.adapter=adapter
        this.options=options
        this.rows=[]
        this.buffer=[]
        this.nodes=new Map()
        this.queues=new Map()
        this.signal=options.signal
        this.maxIterations=options.maxIterations??10000
        this.iterations=0
    }
    check(){
        if(this.signal?.aborted)throw new Error('TASK_CANCELLED')
        if(++this.iterations>this.maxIterations)throw new Error('ITERATION_LIMIT')
    }
    index(steps){
        for(const s of steps||[]){
            if(s.key){if(this.nodes.has(s.key))throw new Error('DUPLICATE_STEP_KEY');this.nodes.set(s.key,s);this.queues.set(s.key,[])}
            this.index(s.steps)
        }
    }
    flush(){if(this.buffer.length){this.rows.push(this.buffer);this.buffer=[]}}
    async execute(steps,scope=''){
        this.index(steps)
        const state={scope,depth:0,judge:false}
        const result=await this.sequence(steps,state)
        if(result&&result!=='End')throw new Error('LOOP_CONTROL_OUTSIDE_LOOP')
        this.flush()
        return this.rows
    }
    async sequence(steps,state){
        for(const step of steps||[]){
            this.check()
            const result=await this.action(step,state)
            if(result)return result
        }
    }
    async nested(step,state){return this.sequence(step.steps,{...state})}
    async each(step,state,handler){
        const queue=this.queues.get(step.key)||[]
        const list=step.List||[]
        let i=0
        while(i<list.length||queue.length){
            this.check()
            const item=i<list.length?list[i++]:queue.shift()
            if(item?.RecInvalids?.includes(state.depth))continue
            const control=await handler(item)
            if(control==='End')return control
            if(control==='Break')break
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
        const a=this.adapter
        const xpath=()=>state.scope+(step.XPath||'')
        switch(step.nodeName){
            case 'NavigateAction':
                if(step.NewPage)throw new Error('UNSUPPORTED_NEW_PAGE')
                return this.each(step,state,async item=>{
                    await a.open(item.value)
                    state.scope=''
                    return this.nested(step,{...state,depth:item.recursion||0})
                })
            case 'CookieAction':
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
                const list=(step.List||[]).filter(i=>!i.RecInvalids?.includes(state.depth)).map(i=>state.scope+i.value)
                for(const target of await a.xpaths(list)){
                    this.check()
                    const result=await this.nested(step,{...state,scope:target})
                    if(result==='End')return result
                    if(result==='Break')break
                }
                break
            }
            case 'WaitAction':{
                const count=Number(step.LoopTime||1)
                if(!Number.isInteger(count)||count<1||count>this.maxIterations)throw new Error('INVALID_LOOP_COUNT')
                for(let i=0;i<count;i++){
                    this.check()
                    const result=await this.nested(step,state)
                    if(result==='End')return result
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
                await a.edit(step.List||[],xpath());break
            case 'PageAction':
                if(step.Type==='Scroll')await a.scroll()
                else if(step.Type==='Back'){await a.back();state.scope=''}
                else if(step.Type==='Reload'){await a.reload();state.scope=''}
                else throw new Error('UNSUPPORTED_PAGE_ACTION')
                break
            case 'BranchAction':
                if(step.Else&&state.judge){state.judge=false;break}
                if(step.CheckData){
                    if(!this.options.checkData)throw new Error('CHECK_DATA_PROVIDER_REQUIRED')
                    state.judge=Boolean(await this.options.checkData(this.buffer))
                }else state.judge=await a.exists(xpath())
                if(state.judge)return this.nested(step,state)
                break
            case 'QuitAction':
                if(!['Continue','Break','End'].includes(step.Type))throw new Error('INVALID_QUIT_TYPE')
                return step.Type
            case 'ExtractDataAction':{
                const records=await a.extract(step.List||[],state.scope)
                for(const field of records){
                    for(const reg of field.regs||[])field.value=field.value.replace(new RegExp(reg.source||'','img'),reg.target||'')
                    if(field.out){
                        const target=this.nodes.get(field.out)
                        if(!target||!['NavigateAction','EnterTextAction'].includes(target.nodeName))throw new Error('INVALID_RECURSION_TARGET')
                        if(state.depth<Number(target.MaxRec||0))this.queues.get(field.out).push({value:field.value,recursion:state.depth+1})
                    }
                }
                if(!records.length)break
                if(step.IsAppend){
                    for(const record of records){
                        const old=this.buffer.find(f=>f.key===record.key)
                        if(old)old.value+='\n'+record.value
                        else this.buffer.push(record)
                    }
                }else{
                    const index=this.buffer.findIndex(f=>f.key===records[0].key)
                    if(index>=0){this.rows.push(this.buffer);this.buffer=this.buffer.slice(0,index)}
                    this.buffer.push(...records)
                }
                break
            }
            default:throw new Error('Unsupported workflow node: '+step.nodeName)
        }
    }
}
async function run(steps,adapter,scope='',rows=[],options={}){
    const engine=new Workflow(adapter,options)
    rows.push(...await engine.execute(steps,scope))
    return rows
}
async function main(){
    const input=JSON.parse(fs.readFileSync(process.argv[2],'utf8'))
    const task=typeof input.step==='string'?JSON.parse(input.step):input.step||input
    if(!Array.isArray(task.steps))throw new Error('Task steps required')
    if(task.proxy||task.userAgent)throw new Error('Legacy proxy or custom UA not supported in preview')
    const adapter=new ChromeAdapter()
    const controller=new AbortController()
    process.once('SIGINT',()=>controller.abort())
    try{
        await adapter.start({headless:process.env.YUNMI_HEADLESS==='1',channel:process.env.YUNMI_CHANNEL??'chrome'})
        console.log(JSON.stringify(await run(task.steps,adapter,'',[],{signal:controller.signal}),null,2))
    } finally {await adapter.close()}
}
if(require.main===module)main().catch(e=>{console.error(e);process.exitCode=1})
module.exports={run,Workflow}
