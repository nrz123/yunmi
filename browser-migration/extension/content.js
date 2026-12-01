(() => {
 if(globalThis.__yunmiPicker)return
 const picker=YunmiDOM.create(data=>chrome.runtime.sendMessage({type:'YUNMI_SELECTION',data}).catch(()=>{}))
 globalThis.__yunmiPicker=picker
 chrome.runtime.onMessage.addListener((m,s,reply)=>{
  if(s.id!==chrome.runtime.id)return
  try{
   let value
   switch(m.type){
    case 'YUNMI_START':picker.start();break
    case 'YUNMI_STOP':picker.stop();break
    case 'YUNMI_CLEAR':picker.clear();break
    case 'YUNMI_SELECT_SIMILAR':value=picker.selectSimilar();if(!value)throw Error('没有待选中的相似元素');break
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
