let tabId, pageUrl, documentId, selection, savedId, latestResultId, busy=false, selecting=false
const boundTab=Number(new URLSearchParams(location.search).get('tab'))||null
let targetTab,runController
const picker=YunmiPickerSession.createSession({onLost:()=>{selecting=false;status.textContent='网页选择连接已结束，请重新点击开始选择';updateSimilar()}})
window.addEventListener('pagehide',()=>picker.stop())
const output=document.querySelector('#output')
const status=document.querySelector('#status')
const tasks=document.querySelector('#tasks')
const similar=document.querySelector('#similar')
const runButton=document.querySelector('#run')
function updateSimilar(){
    document.querySelector('#start').hidden=selecting
    document.querySelector('#stop').hidden=!selecting
    similar.hidden=!selecting||!selection?.similarityCount
    similar.textContent='一键选中相似元素（'+selection?.similarityCount+'）'
}
const show=x=>{output.value=JSON.stringify(x,null,2)}
async function target(){
    return boundTab?chrome.tabs.get(boundTab):(await chrome.tabs.query({active:true,lastFocusedWindow:true}))[0]
}
async function refreshTarget(){
    try{targetTab=await target()}catch{targetTab=null}
}
refreshTarget()
chrome.tabs.onActivated.addListener(()=>{if(!boundTab)refreshTarget()})
chrome.windows.onFocusChanged.addListener(()=>{if(!boundTab)refreshTarget()})
chrome.tabs.onUpdated.addListener((id,change)=>{
    if(id===targetTab?.id)refreshTarget()
    if(id===tabId&&(change.status==='loading'||change.url)){
        picker.stop();selecting=false;selection=null;documentId=null;output.value=''
        status.textContent='网页已变化，请重新点击开始选择';updateSimilar()
    }
})
async function command(type) {
    try {
        if(type==='YUNMI_START'){
            status.textContent='正在启用网页元素选择…'
            // Cache the active tab before the click so the permission prompt is
            // invoked directly from the user's gesture, without an intervening await.
            const tab=targetTab
            if(!tab?.id)throw new Error('没有获取到当前活动标签页。请先切换到目标网页，再重新打开云觅侧栏')
            if(!/^https?:/i.test(tab.url||''))throw new Error('当前活动标签页不是普通 HTTP(S) 网页。检测到：'+(tab.url||tab.pendingUrl||tab.title||'地址不可读取')+'。请切换到 https:// 或 http:// 开头的网页')
            const url=new URL(tab.url)
            const granted=await chrome.permissions.request({origins:[url.protocol+'//'+url.hostname+'/*']})
            if(!granted)throw new Error('未授权当前网站，无法选择元素')
            const current=await chrome.tabs.get(tab.id)
            if(!current.url||new URL(current.url).origin!==url.origin)throw new Error('网页已切换，请重新开始选择')
            picker.stop()
            tabId=tab.id;pageUrl=current.url;selection=null;savedId=null;output.value='';selecting=false
            await picker.start(tabId)
            documentId=null
        }
        if(tabId==null)throw new Error('请先开始选择')
        if(type==='YUNMI_STOP')picker.stop()
        else if(type!=='YUNMI_START'){
            const response=await chrome.tabs.sendMessage(tabId,{type},{frameId:0})
            if(!response?.ok)throw new Error(response?.error||'页面选择器未就绪')
        }
        if(type==='YUNMI_START')selecting=true
        if(type==='YUNMI_STOP')selecting=false
        status.textContent=type==='YUNMI_START'?'选择已启用：请移动鼠标到目标网页并点击元素':'操作完成'
        if(type==='YUNMI_CLEAR'){selection=null;savedId=null;output.value=''}
        updateSimilar()
    }catch(e){status.textContent='选择操作失败：'+(e.message||String(e));console.error('[Yunmi picker]',e,{tabId:targetTab?.id,url:targetTab?.url,pendingUrl:targetTab?.pendingUrl,title:targetTab?.title})}
}
const native=(message,options)=>YunmiNative.request(message,options)
async function action(fn){
    if(busy)return
    busy=true;tasks.disabled=true
    for(const button of document.querySelectorAll('button'))button.disabled=true
    try{await fn()}catch(e){status.textContent=e.message}
    finally{busy=false;tasks.disabled=false;for(const button of document.querySelectorAll('button'))button.disabled=false;updateSimilar()}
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
similar.onclick=()=>command('YUNMI_SELECT_SIMILAR')
document.querySelector('#preview').onclick=()=>action(async()=>{show(draft());output.closest('details').open=true;status.textContent='任务预览'})
document.querySelector('#ping').onclick=()=>action(async()=>{const r=await native({type:'ping'});status.textContent='已连接 '+r.version;await list()})
document.querySelector('#save').onclick=()=>action(async()=>{
    draft()
    const r=await native({type:'save',url:pageUrl,selection,name:document.querySelector('#name').value})
    savedId=r.id;show(r.task);status.textContent='任务已保存';await list()
})
tasks.onchange=()=>{savedId=tasks.value||null;if(savedId)action(async()=>{const r=await native({type:'load',id:savedId});show(r.task);status.textContent='任务已加载'})}
runButton.onclick=()=>runController?runController.abort():action(async()=>{
    if(!savedId)throw new Error('请先保存或选择任务')
    if(!confirm('确认运行已保存任务？仅用于有权采集的网页。'))return
    status.textContent='正在运行…'
    runController=new AbortController()
    runButton.disabled=false
    runButton.textContent='停止运行'
    runButton.classList.add('running')
    try {
        const r=await native({type:'run',id:savedId},{signal:runController.signal,onProgress:p=>{
            if(p.retry)status.textContent=p.seconds+' 秒后重试（'+p.retry+'/2）'
            else if(p.savedRows)status.textContent='已暂存 '+p.savedRows+' 条'
            else if(p.completed)status.textContent='采集中 · 第 '+p.completed+' 步'
        }})
        latestResultId=r.resultId
        show(r)
        const issues=Object.values(r.recovery||{}).reduce((a,b)=>a+b,0)
        status.textContent='采集完成：'+r.count+' 条'+(issues?' · 异常处理 '+issues+' 次，详情见结果':'')
    } catch(error) {
        if(!runController.signal.aborted)throw error
        status.textContent='已停止运行，可在数据管理中查看已保存的记录'
    } finally {
        runController=null
        runButton.textContent='运行任务'
        runButton.classList.remove('running')
    }
})
document.querySelector('#copy').onclick=async()=>{try{await navigator.clipboard.writeText(output.value);status.textContent='已复制'}catch(e){status.textContent=e.message}}
chrome.runtime.onMessage.addListener((message,sender)=>{
    if(!busy&&selecting&&sender.id===chrome.runtime.id&&sender.tab?.id===tabId&&sender.frameId===0&&message.type==='YUNMI_SELECTION'&&(documentId?sender.documentId===documentId:sender.url===pageUrl)){
        selection=message.data;savedId=null;tasks.value='';show(selection);status.textContent='已选择元素，可以生成采集任务';updateSimilar()
    }
})

document.querySelector('#editor').onclick=async()=>{try{const tab=await target();if(!tab?.id)throw Error('请先打开目标网页');location.assign(chrome.runtime.getURL('editor.html')+'?tab='+tab.id)}catch(e){status.textContent=e.message}}

document.querySelector('#editorWindow').onclick=async()=>{try{const tab=await target();if(!tab?.id)throw Error('请先打开目标网页');await chrome.windows.create({url:chrome.runtime.getURL('editor.html')+'?tab='+tab.id,type:'popup',width:1000,height:850})}catch(e){status.textContent=e.message}}

document.querySelector('#data').onclick=()=>chrome.tabs.create({url:chrome.runtime.getURL('data.html')+(latestResultId?'?id='+encodeURIComponent(latestResultId):'')}).catch(e=>status.textContent=e.message)
