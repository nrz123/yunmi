let tabId
const output=document.querySelector('#output')
const status=document.querySelector('#status')
async function command(type) {
    try {
        if(type==='YUNMI_START') {
            const [tab]=await chrome.tabs.query({active:true,currentWindow:true})
            tabId=tab.id
            await chrome.scripting.executeScript({target:{tabId},files:['dom-core.js','content.js']})
        }
        if(tabId==null)throw new Error('请先开始选择')
        await chrome.tabs.sendMessage(tabId,{type})
        status.textContent=type==='YUNMI_START'?'选择已启用':'操作完成'
        if(type!=='YUNMI_START')output.value=''
    } catch(e) {status.textContent=e.message}
}
document.querySelector('#start').onclick=()=>command('YUNMI_START')
document.querySelector('#stop').onclick=()=>command('YUNMI_STOP')
document.querySelector('#clear').onclick=()=>command('YUNMI_CLEAR')
document.querySelector('#copy').onclick=async()=>{try{await navigator.clipboard.writeText(output.value);status.textContent='已复制'}catch(e){status.textContent=e.message}}
chrome.runtime.onMessage.addListener((message,sender)=>{
    if(sender.id===chrome.runtime.id&&sender.tab?.id===tabId&&message.type==='YUNMI_SELECTION')
        output.value=JSON.stringify(message.data,null,2)
})
