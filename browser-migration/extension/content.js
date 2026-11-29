(() => {
    if(globalThis.__yunmiPicker) return
    const picker = YunmiDOM.create(data=>chrome.runtime.sendMessage({type:'YUNMI_SELECTION',data}).catch(()=>{}))
    globalThis.__yunmiPicker=picker
    chrome.runtime.onMessage.addListener((message,sender,reply)=>{
        if(sender.id!==chrome.runtime.id)return
        if(message.type==='YUNMI_START') {picker.start();reply({ok:true})}
        if(message.type==='YUNMI_STOP') {picker.stop();reply({ok:true})}
        if(message.type==='YUNMI_CLEAR') {picker.clear();reply({ok:true})}
    })
})()
