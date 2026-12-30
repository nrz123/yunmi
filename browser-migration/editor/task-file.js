import {download} from './bridge.js'
import {normalize,portable} from './model.js'

export const taskFiles='.kld,.json,application/json'

// Electron wrote the workflow itself to .kld. JSON backups may also contain
// a named wrapper, with the old database's serialized step inside.
export function parseTask(text,filename=''){
    let raw,step
    try {
        raw=JSON.parse(text.replace(/^\uFEFF/,''))
        step=portable(normalize(raw?.step??raw?.task??raw))
    } catch(e) {
        if(e instanceof SyntaxError)throw Error('无法解析任务，请选择有效的 KLD 或 JSON 文件')
        throw e
    }
    if(/\.kld$/i.test(filename))inspect(step.steps,true)
    const name=typeof raw?.name==='string'?raw.name.trim():''
    return {name:name||filename.replace(/\.(kld|json)$/i,'').trim()||'导入任务',step}
}

export async function readTaskFile(file){
    if(file.size>2*1024*1024)throw Error('任务文件超过 2 MB')
    return parseTask(await file.text(),file.name)
}

// Samples can be much larger than the task itself. Only remove the known
// preview fields from legacy files, leaving the selector and rule data intact.
function inspect(nodes,legacy,writing=false){
    let cookies=false
    function visit(nodes){
        for(const n of nodes){
            if(n.nodeName==='CookieAction'&&n.List.some(group=>group.length))cookies=true
            if(legacy){
                if(writing&&(n.nodeName==='TelegramAction'||n.pagination))
                    throw Error('原版不支持 Telegram 或自动翻页、滚动采集，请导出 JSON')
                if(n.nodeName==='LoopAction')delete n.TextList
                if(n.nodeName==='ExtractDataAction')for(const field of n.List){
                    delete field.SampleText
                    for(const rule of field.regs||[])delete rule.result
                }
            }
            if(n.steps)visit(n.steps)
        }
    }
    visit(nodes)
    return cookies
}

export function exportFile({id,name,task},legacy=false){
    const step=portable(normalize(task))
    const cookies=inspect(step.steps,legacy,true)
    if(!legacy)return {cookies,data:{name,step},filename:id?'yunmi-task-'+id+'.json':'yunmi-task.json'}
    delete step.headless
    delete step.mseOrigin
    const base=name.replace(/[\\/:*?"<>|\x00-\x1f]/g,'_').trim().replace(/[. ]+$/,'')
    return {cookies,data:step,filename:(base||'yunmi-task')+'.kld'}
}

export function downloadTask(stored,legacy=false){
    const file=exportFile(stored,legacy)
    if(file.cookies&&!confirm('文件中包含会话列表里的 Cookie，请妥善保管。继续导出？'))return
    download(file.data,file.filename)
}
