(() => {
 if(globalThis.__yunmiPicker)return
 let owner=null,expires=0,watchdog=null
 const picker=YunmiDOM.create(data=>{
  if(!owner)return
  try{owner.postMessage({type:'selection',data})}catch{}
  // The retired simple panel still consumes the legacy event.
  chrome.runtime.sendMessage({type:'YUNMI_SELECTION',data}).catch(()=>{})
 })
 globalThis.__yunmiPicker=picker
 // Only the active UI port owns the picker. Chrome disconnects it when the
 // panel/editor document closes, navigates away or is destroyed.
 const leaseMs=10000
 function stopOwner(port){
  if(owner!==port)return
  owner=null;expires=0;clearInterval(watchdog);watchdog=null
  picker.stop()
 }
 function release(port){stopOwner(port);try{port.disconnect()}catch{}}
 function checkContext(){
  if(!owner)return
  let valid=false
  try{valid=Boolean(chrome.runtime?.id)}catch{}
  if(!valid||Date.now()>expires)release(owner)
 }
 chrome.runtime.onConnect.addListener(port=>{
  if(port.name!=='yunmi-picker-v1'||port.sender?.id!==chrome.runtime.id)return
  port.onMessage.addListener(m=>{
   if(m?.type==='stop'){if(owner===port)release(port);return}
   if(m?.type==='heartbeat'){if(owner===port)expires=Date.now()+leaseMs;return}
   if(m?.type!=='start')return
   if(owner&&owner!==port)release(owner)
   owner=port;expires=Date.now()+leaseMs
   clearInterval(watchdog);watchdog=setInterval(checkContext,1000)
   picker.start()
   try{port.postMessage({type:'ready'})}catch{release(port)}
  })
  port.onDisconnect.addListener(()=>stopOwner(port))
 })
 window.addEventListener('pagehide',()=>{if(owner)release(owner)})
 // Check before picker handlers: even throttled timers cannot retain an expired
 // selection session when the user next interacts with the page.
 for(const type of ['mouseover','mouseout','click'])document.addEventListener(type,checkContext,true)
 chrome.runtime.onMessage.addListener((m,s,reply)=>{
  if(s.id!==chrome.runtime.id)return
  try{
   let value
   switch(m.type){
    case 'YUNMI_START':throw Error('请重新打开新版编辑器以建立选择连接')
    case 'YUNMI_STOP':{const p=owner;if(p){stopOwner(p);try{p.disconnect()}catch{}}else picker.stop();break}
    case 'YUNMI_CLEAR':picker.clear();break
    case 'YUNMI_SELECT_SIMILAR':value=picker.selectSimilar();if(!value)throw Error('没有待选中的相似元素');break
    case 'YUNMI_VIDEO_PATHS':value=picker.videoPaths(m.paths);break
    case 'YUNMI_IN_ROWS':value=picker.inRows(m.list,m.selection);break
    case 'YUNMI_XPATHS':value=picker.xpaths(m.list);break
    case 'YUNMI_EXTRACT':value=picker.extract(m.fields,m.scope||'');break
    case 'YUNMI_EDIT':value=picker.edit(m.list,m.xpath);if(!value)throw Error('元素不存在');break
    case 'YUNMI_OPERATE':value=picker.operate(m.xpath,m.events);if(!value)throw Error('元素不存在');break
    case 'YUNMI_SCROLL':window.scrollBy(0,document.documentElement.clientHeight);break
    case 'YUNMI_BACK':window.history.back();break
    case 'YUNMI_FILL':{
      value=picker.fill(m.xpath,m.value,Boolean(m.enter));break
    }
    default:return
   }
   reply({ok:true,value})
  }catch(e){reply({ok:false,error:String(e.message||e)})}
 })
})()
