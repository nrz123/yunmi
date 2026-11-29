// Minimal read-only legacy task runner. Unsupported control semantics fail explicitly.
const fs=require('node:fs')
const {ChromeAdapter}=require('./chrome-adapter.cjs')
async function run(steps,adapter,scope='',rows=[]) {
    for(const step of steps||[]) {
        switch(step.nodeName) {
            case 'NavigateAction':
                for(const item of step.List||[]){
                    if(item.RecInvalids?.length)throw new Error('Recursive slice not supported')
                    await adapter.open(item.value)
                    await run(step.steps,adapter,'',rows)
                }
                break
            case 'LoopAction':{
                const list=(step.List||[]).map(item=>scope+item.value)
                if(step.List?.some(item=>item.RecInvalids?.length))throw new Error('Recursive slice not supported')
                for(const xpath of await adapter.xpaths(list))await run(step.steps,adapter,xpath,rows)
                break
            }
            case 'ExtractDataAction':
                if(step.IsAppend||step.List?.some(f=>f.out||f.regs?.length))throw new Error('Append, recursion and regex transforms not yet supported')
                rows.push(await adapter.extract(step.List||[],scope));break
            default:throw new Error('Unsupported workflow node: '+step.nodeName)
        }
    }
    return rows
}
async function main(){
    const input=JSON.parse(fs.readFileSync(process.argv[2],'utf8'))
    const task=typeof input.step==='string'?JSON.parse(input.step):input.step||input
    if(!Array.isArray(task.steps))throw new Error('Task steps required')
    if(task.proxy||task.userAgent)throw new Error('Legacy proxy or custom UA not supported in preview')
    const adapter=new ChromeAdapter()
    try{
        await adapter.start({headless:process.env.YUNMI_HEADLESS==='1',channel:process.env.YUNMI_CHANNEL??'chrome'})
        console.log(JSON.stringify(await run(task.steps,adapter),null,2))
    } finally {await adapter.close()}
}
if(require.main===module)main().catch(e=>{console.error(e);process.exitCode=1})
module.exports={run}
