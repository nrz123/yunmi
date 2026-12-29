const {request}=require('../extension/native-client.js')
const {key,scheduler}=require('./background.cjs')
const timer=scheduler({storage:chrome.storage.session,alarms:chrome.alarms,request})
chrome.alarms.onAlarm.addListener(alarm=>{
    if (alarm.name===key) timer.wake().catch(console.error)
})
chrome.runtime.onMessage.addListener((message,sender,respond)=>{
    if (message?.type!==key || sender.id!==chrome.runtime.id ||
        sender.url?.split('?')[0]!==chrome.runtime.getURL('editor.html')) return
    if (!['start','stop'].includes(message.action)) return
    timer[message.action](message).then(()=>respond({ok:true}),e=>respond({ok:false,error:e.message}))
    return true
})
timer.wake().catch(console.error)
