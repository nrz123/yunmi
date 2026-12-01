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
    case 'YUNMI_XPATHS':value=picker.xpaths(m.list);break
    case 'YUNMI_EXTRACT':value=picker.extract(m.fields,m.scope||'');break
    case 'YUNMI_EDIT':value=picker.edit(m.list,m.xpath);if(!value)throw Error('元素不存在');break
    case 'YUNMI_OPERATE':value=picker.operate(m.xpath,m.events);if(!value)throw Error('元素不存在');break
    case 'YUNMI_SCROLL':window.scrollBy(0,document.documentElement.clientHeight);break
    case 'YUNMI_FILL':{
      const n=picker.getNodes(m.xpath)[0];if(!n||!['INPUT','TEXTAREA'].includes(n.tagName))throw Error('请选择输入框')
      if(n.type==='file'||n.type==='password')throw Error('不支持预览文件或密码输入')
      if(m.enter)throw Error('回车提交请在独立执行器运行，或手动在页面操作')
      n.focus();n.value=String(m.value);n.dispatchEvent(new Event('input',{bubbles:true}));n.dispatchEvent(new Event('change',{bubbles:true}))
      value=true;break
    }
    default:return
   }
   reply({ok:true,value})
  }catch(e){reply({ok:false,error:String(e.message||e)})}
 })
})()
