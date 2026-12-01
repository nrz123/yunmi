let tabId, pageUrl, selection, savedId, busy=false
const output=document.querySelector('#output')
const status=document.querySelector('#status')
const tasks=document.querySelector('#tasks')
const show=x=>{output.value=JSON.stringify(x,null,2)}
async function command(type) {
    try {
        if(type==='YUNMI_START'){
            const [tab]=await chrome.tabs.query({active:true,currentWindow:true})
            if(!tab?.id||!/^https?:/.test(tab.url||''))throw new Error('请打开普通网页并点击扩展图标授予访问权限')
            tabId=tab.id;pageUrl=tab.url;selection=null;savedId=null;output.value=''
            await chrome.scripting.executeScript({target:{tabId},files:['dom-core.js','content.js']})
        }
        if(tabId==null)throw new Error('请先开始选择')
        const response=await chrome.tabs.sendMessage(tabId,{type})
        if(!response?.ok)throw new Error('页面选择器未就绪')
        status.textContent=type==='YUNMI_START'?'选择已启用':'操作完成'
        if(type==='YUNMI_CLEAR'){selection=null;savedId=null;output.value=''}
    }catch(e){status.textContent=e.message}
}
function native(message){
    return new Promise((resolve,reject)=>{
        const port=chrome.runtime.connectNative('com.yunmi.collector')
        let settled=false
        const finish=(error,result)=>{
            if(settled)return
            settled=true;clearTimeout(timer);try{port.disconnect()}catch{}
            error?reject(error):resolve(result)
        }
        const timer=setTimeout(()=>finish(new Error('本地服务响应超时')),120000)
        port.onMessage.addListener(result=>result?.ok?finish(null,result):finish(new Error(result?.error||'本地服务错误')))
        port.onDisconnect.addListener(()=>finish(new Error(chrome.runtime.lastError?.message||'本地服务断开')))
        port.postMessage(message)
    })
}
async function action(fn){
    if(busy)return
    busy=true
    for(const button of document.querySelectorAll('button'))button.disabled=true
    try{await fn()}catch(e){status.textContent=e.message}
    finally{busy=false;for(const button of document.querySelectorAll('button'))button.disabled=false}
}
function draft(){return YunmiTasks.makeTask(pageUrl,selection,document.querySelector('#name').value)}
async function list(){
    const result=await native({type:'list'})
    tasks.replaceChildren(new Option('选择已保存任务',''))
    for(const task of result.tasks)tasks.add(new Option(task.name,task.id))
    if(savedId)tasks.value=savedId
}
document.querySelector('#start').onclick=()=>command('YUNMI_START')
document.querySelector('#stop').onclick=()=>command('YUNMI_STOP')
document.querySelector('#clear').onclick=()=>command('YUNMI_CLEAR')
document.querySelector('#preview').onclick=()=>action(async()=>{show(draft());status.textContent='任务预览'})
document.querySelector('#ping').onclick=()=>action(async()=>{const r=await native({type:'ping'});status.textContent='已连接 '+r.version;await list()})
document.querySelector('#save').onclick=()=>action(async()=>{
    draft()
    const r=await native({type:'save',url:pageUrl,selection,name:document.querySelector('#name').value})
    savedId=r.id;show(r.task);status.textContent='任务已保存';await list()
})
tasks.onchange=()=>{savedId=tasks.value||null;if(savedId)action(async()=>{const r=await native({type:'load',id:savedId});show(r.task);status.textContent='任务已加载'})}
document.querySelector('#run').onclick=()=>action(async()=>{
    if(!savedId)throw new Error('请先保存或选择任务')
    if(!confirm('确认运行已保存任务？仅用于有权采集的网页。'))return
    status.textContent='正在独立 Chrome 中运行...'
    const r=await native({type:'run',id:savedId});show(r);status.textContent='采集完成：'+r.count+' 条，本地结果编号 '+r.resultId
})
document.querySelector('#copy').onclick=async()=>{try{await navigator.clipboard.writeText(output.value);status.textContent='已复制'}catch(e){status.textContent=e.message}}
chrome.runtime.onMessage.addListener((message,sender)=>{
    if(!busy&&sender.id===chrome.runtime.id&&sender.tab?.id===tabId&&message.type==='YUNMI_SELECTION'&&sender.url===pageUrl){
        selection=message.data;savedId=null;tasks.value='';show(selection)
    }
})

document.querySelector('#editor').onclick=async()=>{try{const [tab]=await chrome.tabs.query({active:true,currentWindow:true});if(!tab?.id)throw Error('请先打开目标网页');location.assign(chrome.runtime.getURL('editor.html')+'?tab='+tab.id)}catch(e){status.textContent=e.message}}

document.querySelector('#editorWindow').onclick=async()=>{try{const [tab]=await chrome.tabs.query({active:true,currentWindow:true});if(!tab?.id)throw Error('请先打开目标网页');await chrome.windows.create({url:chrome.runtime.getURL('editor.html')+'?tab='+tab.id,type:'popup',width:1000,height:850})}catch(e){status.textContent=e.message}}
