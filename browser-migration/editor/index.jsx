import {parseTask,readTaskFile,taskFiles,downloadTask} from './task-file.js'
import {prepareRun} from './prepare-run.jsx'
import {normalizeCaptureOrigin} from '../media-origin.cjs'
import {mediaMessage} from '../media-message.cjs'
import {backgroundCommand,ScheduleStatus} from './TelegramSchedule.jsx'
import Toolbar from './Toolbar.jsx'
import {repeat} from '../telegram/schedule.cjs'
import {ChatReport,progressText,completionText,scheduleNote} from './run-report.js'
import Pagination from './Pagination.jsx'
import TelegramAction from './TelegramAction.jsx'
import {sources,validate} from '../telegram/schema.cjs'
import React,{useEffect,useRef,useState} from 'react'
import {createRoot} from 'react-dom/client'
import {Button,Input,Switch,Space,Modal,message,Checkbox,Dropdown} from 'antd'
import 'antd/dist/reset.css'
import './editor.css'
import NavigateAction from './NavigateAction.jsx'
import CookieAction from './CookieAction.jsx'
import ClickAction from '../../src/ClickAction.js'
import EnterTextAction from '../../src/EnterTextAction.js'
import ExtractDataAction from '../../src/ExtractDataAction.js'
import LoopAction from '../../src/LoopAction.js'
import BranchAction from '../../src/BranchAction.js'
import WaitAction from '../../src/WaitAction.js'
import EditAction from '../../src/EditAction.js'
import PageAction from '../../src/PageAction.js'
import QuitAction from '../../src/QuitAction.js'
import {labels,groups,key,newNode,find,add,remove,move,relocate,wrap,ancestors,operation,normalize} from './model.js'
import {native,pageCommand,downloadBlob} from './bridge.js'
import {readResultBytes} from '../data/result-reader.cjs'
import TaskManager from './TaskManager.jsx'
import ProfileManager from './ProfileManager.jsx'
import pickerSession from '../extension/picker-session.js'
import {sessionOrigins} from './session-permissions.cjs'
import {diagnoseEmptySession} from './session-diagnostics.cjs'
const panels={TelegramAction,NavigateAction,CookieAction,ClickAction,EnterTextAction,ExtractDataAction,LoopAction,BranchAction,WaitAction,EditAction,PageAction,QuitAction}
function fillDraftUrl(task,url){
 const [first]=task.steps
 if(task.steps.length!==1 || first.nodeName!=='NavigateAction' || first.List.length)return task
 return {...task,steps:[{...first,List:[{value:url}]}]}
}
// Update the selected property in place. The original task may only contain
// an obsolete ID, with no evidence to infer which replacement is correct.
function UpdateLocator({node,selection,inLoop,busy,apply}){
 if(!node||!selection||selection.useLoop&&selection.absXPaths?.length)return null
 const list=node.nodeName==='LoopAction'
 if(list?(!selection.useLoop||inLoop):selection.useLoop&&!inLoop)return null
 let targets
 if(list)targets=node.List
 else if(node.nodeName==='ExtractDataAction')
  targets=node.List.filter(f=>!['URL','Title','Time','Source','Value'].includes(f.type))
 else if(['ClickAction','EnterTextAction','EditAction','BranchAction'].includes(node.nodeName)&&!node.CheckData)
  targets=[node]
 if(!targets?.length)return null
 const title=list?'更新列表定位':'更新定位'
 if(targets.length===1)return <Button disabled={busy} onClick={()=>apply(targets[0])}>{title}</Button>
 const items=targets.map((target,i)=>({key:String(i),label:(i+1)+' · '+(target.name||target.value||target.key),onClick:()=>apply(target)}))
 return <Dropdown menu={{items}} trigger={['click']} disabled={busy}><Button>{title}</Button></Dropdown>
}
function App({initialTabId}){
 const [tabId,setTabId]=useState(initialTabId),[targets,setTargets]=useState([]),[manageTasks,setManageTasks]=useState(false)
 const initialized=useRef(false)
 const [url,setUrl]=useState(''),[name,setName]=useState('新建任务'),[root,setRoot]=useState({steps:[]}),[id,setId]=useState(null),[selection,setSelection]=useState(null),[edit,setEdit]=useState(false),[busy,setBusy]=useState(false),[saved,setSaved]=useState(null),[result,setResult]=useState(null),[mode,setMode]=useState('auto'),[rev,refresh]=useState(0),[notice,setNotice]=useState('请绑定并授权目标网页')
 const [importOpen,setImportOpen]=useState(false),[importText,setImportText]=useState(''),[importError,setImportError]=useState(''),[text,setText]=useState(null),[settings,setSettings]=useState(false),[top,setTop]=useState(340),[proxy,setProxy]=useState(''),[mseOrigin,setMseOrigin]=useState(''),[autoPreview,setAutoPreview]=useState(true),[headless,setHeadless]=useState(false)
 const fieldCounter=useRef(0),targetUrl=useRef(''),revision=useRef(0),runController=useRef(null),actionLock=useRef(false)
 const [running,setRunning]=useState(false)
 const setRun=controller=>{runController.current=controller;setRunning(Boolean(controller))}
 const picker=useRef(null),editOrigin=useRef(null),pageEpoch=useRef(0),reconnectPending=useRef(false)
 if(!picker.current)picker.current=pickerSession.createSession({onSelection:data=>setSelection(data),onLost:()=>{setEdit(false);setSelection(null);setNotice('网页选择连接已结束；等待网页加载或重新启用编辑模式')}})
 const stopPicking=()=>{editOrigin.current=null;reconnectPending.current=false;pageEpoch.current++;picker.current.stop();setEdit(false);setSelection(null)}
 const [sample,setSample]=useState(null)
 const node=find(root,id)?.node
 const taskSources=sources(root.steps)
 const telegramOnly=taskSources.telegram.length>0&&!taskSources.web
 const redraw=()=>{setSample(null);setRoot({...root});refresh(x=>x+1)}
 const header=()=> '字段'+(++fieldCounter.current)
 const fail=e=>{setNotice(e.message||String(e));message.error(e.message||String(e))}
 const act=async fn=>{if(actionLock.current)return;actionLock.current=true;setBusy(true);try{await fn()}catch(e){fail(e)}finally{actionLock.current=false;setBusy(false)}}
 const command=(type,args)=>pageCommand(tabId,type,args)
 const refreshTargets=async()=>{const tabs=await chrome.tabs.query({});setTargets(tabs.filter(t=>/^https?:/i.test(t.url||'')).map(t=>({id:t.id,label:t.title||t.url,url:t.url})))}
 const init=async(pending=false)=>{if(!tabId)throw Error('请从目标网页打开云觅扩展');const t=await chrome.tabs.get(tabId);if(pending&&/^https?:/i.test(t.pendingUrl||''))return t.pendingUrl;if(!/^https?:/i.test(t.url||''))throw Error('当前网页未授权或不支持');return t.url}
 useEffect(()=>{
  let alive=true
  stopPicking();targetUrl.current=''
  if(!tabId){setNotice('请选择目标网页、输入网址或新建 Telegram 任务');return}
  init(true).then(u=>{
   if(!alive)return
   targetUrl.current=u;setUrl(u)
   if(!initialized.current){
    initialized.current=true
    const n=newNode('NavigateAction',{List:[{value:u}]})
    setRoot(prev=>prev.steps.length?prev:{steps:[n]})
    setId(prev=>prev??n.key)
   }else if(!saved)setRoot(task=>fillDraftUrl(task,u))
   setNotice('已绑定目标网页')
  }).catch(e=>{if(alive)fail(e)})
  const resume=async(current)=>{
   if(!alive||!reconnectPending.current||!editOrigin.current)return
   reconnectPending.current=false
   const epoch=++pageEpoch.current
   const valid=()=>alive&&epoch===pageEpoch.current&&Boolean(editOrigin.current)
   try{
    const u=new URL(current)
    if(u.origin!==editOrigin.current||!['http:','https:'].includes(u.protocol)){
     if(valid()){stopPicking();setNotice('已切换到其他网站，请重新启用编辑模式并授权')}
     return
    }
    const granted=await chrome.permissions.contains({origins:[u.protocol+'//'+u.hostname+'/*']})
    if(!valid())return
    if(!granted){stopPicking();setNotice('网页授权已失效，请重新启用编辑模式');return}
    const tab=await chrome.tabs.get(tabId)
    if(!valid())return
    if(tab.status==='loading'){reconnectPending.current=true;return}
    if(tab.url!==current){reconnectPending.current=true;return}
    await picker.current.start(tabId)
    if(!valid())return
    setEdit(true);setNotice('编辑模式已启用')
   }catch(e){if(valid()){stopPicking();setNotice('新网页选择器恢复失败：'+(e.message||String(e))+'；请重新启用编辑模式')}}
  }
  const onUpdate=(tid,change,tab)=>{
   if(!alive||tid!==tabId)return
   const current=change.url||tab.url||targetUrl.current
   const navigated=Boolean(change.url)||change.status==='loading'
   if(navigated){
    pageEpoch.current++;picker.current.stop();revision.current++;setSelection(null)
    targetUrl.current=current;setUrl(current)
    if(editOrigin.current){
     let same=false
     try{same=new URL(current).origin===editOrigin.current}catch{}
     if(!same){stopPicking();setNotice('已切换到其他网站，请重新启用编辑模式并授权');return}
     reconnectPending.current=true;setEdit(true);setNotice('网页正在加载，加载完成后自动恢复编辑模式')
    }else{setEdit(false);setNotice('网页已导航')}
   }
   if(reconnectPending.current&&(change.status==='complete'||(change.url&&tab.status==='complete'))){
    targetUrl.current=current;setUrl(current);resume(current)
   }
  }
  const onRemoved=tid=>{if(tid===tabId){stopPicking();setTabId(null);setUrl('')}}
  chrome.tabs.onUpdated.addListener(onUpdate);chrome.tabs.onRemoved.addListener(onRemoved)
  return ()=>{alive=false;chrome.tabs.onUpdated.removeListener(onUpdate);chrome.tabs.onRemoved.removeListener(onRemoved);editOrigin.current=null;reconnectPending.current=false;pageEpoch.current++;picker.current.stop()}

 },[tabId])
 useEffect(()=>{refreshTargets().catch(fail);const close=()=>{runController.current?.abort();editOrigin.current=null;reconnectPending.current=false;pageEpoch.current++;picker.current.stop()};window.addEventListener('pagehide',close);return ()=>{window.removeEventListener('pagehide',close);close()}},[])
 const pick=async enabled=>act(async()=>{
  if(!enabled){stopPicking();setNotice('浏览模式已启用');return}
  if(!tabId||!targetUrl.current)throw Error('请先绑定普通 HTTP(S) 网页')
  const u=new URL(targetUrl.current),epoch=++pageEpoch.current
  reconnectPending.current=false
  const allowed=await chrome.permissions.request({origins:[u.protocol+'//'+u.hostname+'/*']})
  if(!allowed)throw Error('需要授权当前网站才能选择元素')
  const current=await init()
  if(epoch!==pageEpoch.current||current!==u.href)throw Error('网页已切换，请重新启用编辑模式')
  targetUrl.current=current;setUrl(current);editOrigin.current=u.origin
  try{
   await picker.current.start(tabId)
   if(epoch!==pageEpoch.current)return
   setEdit(true);setNotice('编辑模式已启用')
  }catch(e){if(epoch===pageEpoch.current){stopPicking();throw e}}
 })

 const navigate=async u=>{u=String(u||'').trim();if(!u||(/^[a-z][a-z0-9+.-]*:\/\//i.test(u)&&!/^https?:\/\//i.test(u)))throw Error('仅支持普通 HTTP(S) 网页');const p=new URL(/^https?:\/\//i.test(u)?u:'https://'+u);if(!['http:','https:'].includes(p.protocol)||p.username||p.password)throw Error('仅支持普通 HTTP(S) 网页');if(tabId)await chrome.tabs.update(tabId,{url:p.href});else{const t=await chrome.tabs.create({url:p.href});setTabId(t.id);refreshTargets().catch(()=>{})}setUrl(p.href);setSelection(null);if(!saved)setRoot(task=>fillDraftUrl(task,p.href))}
 const go=act
 // Capture only cookies applicable to the currently bound page and its store.
 // Request optional host permission directly from the user's + button gesture.
 const [sessionDiagnostic,setSessionDiagnostic]=useState(null),[profilesOpen,setProfilesOpen]=useState(false)
 const addCurrentSession=()=>go(async()=>{
  setSessionDiagnostic(null)
  if(root.profileId)throw Error('当前任务使用专用会话，无需复制 Cookie；请打开专用浏览器正常登录')
  if(!node||node.nodeName!=='CookieAction'||!tabId||!targetUrl.current)throw Error('请先绑定普通 HTTP(S) 网页')
  const target=node,epoch=pageEpoch.current,current=new URL(targetUrl.current)
  if(!['http:','https:'].includes(current.protocol))throw Error('请先绑定普通 HTTP(S) 网页')
  const origins=sessionOrigins(current.href)
  const granted=await chrome.permissions.request({origins})
  if(!granted)throw Error('未授权当前网站及其必要父域名，无法添加会话')
  const allowed=await Promise.all(origins.map(async origin=>({origin,granted:await chrome.permissions.contains({origins:[origin]})})))
  if(allowed.some(x=>!x.granted)){setSessionDiagnostic({build:__YUNMI_BUILD_VERSION__,manifest:chrome.runtime.getManifest().version,permissions:allowed});throw Error('网站权限未全部生效，请检查扩展的网站访问权限')}
  const check=async()=>{
   const tab=await chrome.tabs.get(tabId)
   if(epoch!==pageEpoch.current||tab.url!==current.href)throw Error('网页已切换，请重新点击加号')
  }
  await check()
  const stores=await chrome.cookies.getAllCookieStores()
  const store=stores.find(s=>s.tabIds.includes(tabId))
  if(!store)throw Error('无法识别当前网页的 Cookie 存储')
  const rows=await chrome.cookies.getAll({url:current.href,storeId:store.id})
  await check()
  if(!rows.length){
   const diagnostic=await diagnoseEmptySession(chrome,{tabId,url:current.href,storeId:store.id,permissions:allowed,build:__YUNMI_BUILD_VERSION__,manifest:chrome.runtime.getManifest().version})
   await check();setSessionDiagnostic(diagnostic)
   setNotice('当前网页普通 Cookie 查询为 0（'+current.hostname+'）。请查看会话诊断；不会自动添加空会话。');return
  }
  // Keep the original per-cookie scope and attributes; do not broaden the
  // cookie domain/path or read cookies belonging to other pages or profiles.
  const cookies=rows.map(c=>({...c,url:current.origin+c.path}))
  if(find(root,target.key)?.node!==target)throw Error('会话节点已变化，请重新选择')
  target.List.push(cookies)
  redraw()
  setNotice('已添加当前网页会话：'+cookies.length+' 个 Cookie（第 '+target.List.length+' 组）')
 })
 const insert=n=>{const target=find(root,id)?.node;if(mode==='wrap'||(mode==='auto'&&n.nodeName==='CookieAction'&&target?.nodeName==='NavigateAction'))wrap(root,id,n);else add(root,id,n,mode);setId(n.key);redraw()}
 const parentLoop=ancestors(root,id).findLast(s=>s.nodeName==='LoopAction')
 const resolveSelection=async(type,loop)=>{
  if(!selection)throw Error('请先在当前网页选择元素')
  const epoch=pageEpoch.current
  let input=selection
  if(type==='video'&&!selection.useLoop){
   const paths=await command('YUNMI_VIDEO_PATHS',{paths:selection.absXPaths})
   input={...selection,absXPaths:paths}
  }
  if(loop){
   const base=await scope(loop)
   const list=loop.List.filter(x=>x.value).map(x=>base+x.value)
   input=await command('YUNMI_IN_ROWS',{list,selection:input})
  }
  if(epoch!==pageEpoch.current)throw Error('网页已切换，请重新选择元素')
  return input
 }
 const updateLocator=target=>go(async()=>{
  const epoch=pageEpoch.current
  const list=node.nodeName==='LoopAction'
  const video=node.nodeName==='ExtractDataAction'&&target.type==='VIDEO'
  const input=await resolveSelection(video?'video':'extract',parentLoop)
  if(list||!parentLoop){
   const paths=list?[input.loopXPath]:input.absXPaths
   const matches=await command('YUNMI_XPATHS',{list:paths})
   if(list?matches.length<2:matches.length!==1)throw Error('网页元素已变化，请重新选择')
  }
  if(epoch!==pageEpoch.current)throw Error('网页已切换，请重新选择元素')
  if(list)target.value=input.loopXPath
  else{
   const paths=parentLoop?input.relXPaths:input.absXPaths
   if(paths.length!==1)throw Error('请只选择一个目标')
   target.XPath=paths[0]
   if(node.nodeName==='ExtractDataAction'){
    delete target.hint
    delete target.SampleText
    for(const rule of target.regs||[])delete rule.result
    if(!video&&input.fieldHints?.[0])target.hint=input.fieldHints[0]
   }
  }
  revision.current++
  redraw();setSelection(null)
  await command('YUNMI_CLEAR')
  setNotice('定位已更新，请检查后保存任务')
 })
 const doOperation=async(type,value)=>{
  const epoch=pageEpoch.current
  const loop=node?.nodeName==='LoopAction'?node:parentLoop
  const input=await resolveSelection(type,loop)
  const {node:n,selected}=operation(input,type,value,header,!!loop)
  if(['extract','video'].includes(type)&&n===selected&&node?.nodeName==='ExtractDataAction'){
   node.List.push(...selected.List)
   await updata(node)
  }else{
   add(root,id,n,'auto')
   setId(selected.key)
  }
  redraw()
  setSelection(null)
  if(epoch===pageEpoch.current)await command('YUNMI_CLEAR')
  if(type==='video')setNotice('已添加视频字段，点击“运行任务”后保存文件。')
 }
 // Resolve the first row in each enclosing loop, never fall back to an
 // unrelated document-wide element if an ancestor no longer matches.
 const scope=async s=>{
  let base=''
  for(const loop of ancestors(root,s.key).filter(n=>n.nodeName==='LoopAction')){
   const paths=(loop.List||[]).filter(x=>x?.value).map(x=>base+x.value)
   if(!paths.length)throw Error('上级元素列表尚未配置 XPath')
   const matches=await command('YUNMI_XPATHS',{list:paths})
   if(!matches.length)throw Error('上级元素列表未匹配到网页元素')
   base=matches[0]
  }
  return base
 }
 const calc=s=>{let v=String(s?.SampleText??'');for(const r of s?.regs||[]){try{v=v.replace(new RegExp(r.source||'','img'),r.target||'')}catch{}r.result=v}}
 const updata=async(s=node,strict=false)=>{if(!s||!['ExtractDataAction','LoopAction'].includes(s.nodeName))return;const seq=++revision.current;try{const base=await scope(s);let data;if(s.nodeName==='LoopAction'){const paths=await command('YUNMI_XPATHS',{list:s.List.map(x=>base+x.value)});data=await command('YUNMI_EXTRACT',{fields:paths.slice(0,100).map(XPath=>({type:'Text',XPath})),scope:''})}else data=await command('YUNMI_EXTRACT',{fields:s.List,scope:base});if(seq!==revision.current)return;if(s.nodeName==='LoopAction')s.TextList=data.map(d=>d.value);else for(const d of data){const f=s.List.find(x=>x.key===d.key);if(f){f.SampleText=f.type==='VIDEO'?(d.status==='ok'?String(d.value||'').slice(0,2048):'视频预览：'+mediaMessage(d.status)):String(d.value||'').slice(0,40);calc(f)}}refresh(x=>x+1)}catch(e){if(strict)throw e;setNotice('预览：'+e.message)}}
 // A real click on a canvas node is the explicit request to preview that
 // node, not to run its children or the entire workflow.
 const preview=(s=node)=>go(async()=>{
  if(!s)return
  const label=labels[s.nodeName]||s.nodeName
  if(s.nodeName==='TelegramAction'){
   validate(s)
   if(!confirm('确认预览 Telegram 会话「'+s.title+'」 ('+s.chatId+') 的最近消息？最多检查 100 条，展示 5 条。'))return
   setSample(null)
   setNotice('正在预览 Telegram 消息')
   const data=await native({type:'telegramPreview',step:{...s,extraChats:[]}})
   setSample({key:s.key,...data})
   setNotice('已预览 '+data.count+' 条 Telegram 消息')
   requestAnimationFrame(()=>document.querySelector('.telegram-sample')?.scrollIntoView({block:'nearest'}))
   return
  }
  if(s.nodeName==='BranchAction'&&s.CheckData){
   setNotice('数据查重仅在完整任务中执行，重复时进入子流程')
   return
  }
  if(s.nodeName==='QuitAction'||s.nodeName==='WaitAction'){
   setNotice('已选中 '+label+'；控制节点仅在完整任务中执行')
   return
  }
  if(s.nodeName==='NavigateAction'){
   const value=s.List?.find(item=>item.value?.trim())?.value
   if(!value){setNotice('请先配置打开网页节点的网址');return}
   await navigate(value);setNotice('已执行 '+label);return
  }
  if(!tabId||!targetUrl.current)throw Error('请先绑定普通 HTTP(S) 网页')
  // Prompt for only the current origin if the user has not yet granted access.
  // This is invoked from the actual canvas/button click, before other awaits.
  const u=new URL(targetUrl.current)
  const granted=await chrome.permissions.request({origins:[u.protocol+'//'+u.hostname+'/*']})
  if(!granted)throw Error('需要授权当前网站才能执行节点')
  const current=await init();if(current!==u.href)throw Error('网页已切换，请重新点击节点');targetUrl.current=current;setUrl(current)
  setNotice('正在执行 '+label)
  switch(s.nodeName){
   case 'ClickAction':
   case 'EnterTextAction':
   case 'EditAction':
   case 'BranchAction':{
    const b=await scope(s)
    if(!s.XPath&&!b)throw Error('请先配置节点 XPath')
    const xp=b+(s.XPath||'')
    if(s.nodeName==='ClickAction')await command('YUNMI_OPERATE',{xpath:xp,events:['mouseover','mousedown',s.Right?'contextmenu':'click','mouseup','change']})
    else if(s.nodeName==='EnterTextAction'){
     if(!s.List?.length){setNotice('请先配置输入文本');return}
     await command('YUNMI_FILL',{xpath:xp,value:s.List[0].value??'',enter:!!s.Enter})
    }else if(s.nodeName==='EditAction')await command('YUNMI_EDIT',{xpath:xp,list:s.List||[]})
    else{
     const matched=(await command('YUNMI_XPATHS',{list:[xp]})).length>0
     setNotice('条件预览：'+(matched?'true（元素存在）':'false（元素不存在）'))
     return
    }
    break
   }
   case 'PageAction':
    if(s.Type==='Back')await command('YUNMI_BACK')
    else if(s.Type==='Reload')await chrome.tabs.reload(tabId)
    else if(s.Type==='Scroll')await command('YUNMI_SCROLL')
    break
   case 'CookieAction':{
    if(root.profileId){setNotice('专用会话由任务浏览器直接使用，不会应用到普通 Chrome');return}
    // Unlike Electron's isolated view, this is a real Chrome session.
    // Keep an explicit confirmation for cookie writes and clearing.
    if(!s.List?.length&&!s.Clear){setNotice('请先配置会话列表');return}
    if(!confirm('确认将此节点的第一组 Cookie 应用到当前 Chrome 网页？')){setNotice('已取消会话预览');return}
    const tab=await chrome.tabs.get(tabId),current=tab.url
    if(s.Clear){const old=await chrome.cookies.getAll({url:current});await Promise.all(old.map(c=>chrome.cookies.remove({url:current,name:c.name,storeId:c.storeId})))}
    for(const c of s.List?.[0]||[]){
     const url=c.url||((c.secure?'https://':'http://')+String(c.domain||new URL(current).hostname).replace(/^\./,'')+(c.path||'/'))
     const details={url,name:String(c.name),value:String(c.value??''),path:c.path||'/',secure:Boolean(c.secure),httpOnly:Boolean(c.httpOnly)}
     if(c.domain&&!c.hostOnly)details.domain=c.domain
     if(c.expirationDate&&!c.session)details.expirationDate=Number(c.expirationDate)
     if(['no_restriction','lax','strict'].includes(c.sameSite))details.sameSite=c.sameSite
     await chrome.cookies.set(details)
    }
    break
   }
   case 'ExtractDataAction':case 'LoopAction':
    await updata(s,true);break
   default:throw Error('不支持预览此节点')
  }
  setNotice('已执行 '+label)
 })
 const selectNode=s=>{
  if(actionLock.current)return
  setId(s.key)
  if(autoPreview && s.nodeName!=='TelegramAction')preview(s)
  else updata(s)
 }
 const loadTask=(t,stored=false)=>{
  const r=stored?normalize(t.task):t.step
  stopPicking();setText(null);setSessionDiagnostic(null);setMode('auto');setSample(null)
  initialized.current=true;revision.current++
  setRoot(r);setProxy(r.proxy||'');setMseOrigin(r.mseOrigin||'');setHeadless(Boolean(r.headless))
  setId(r.steps[0]?.key);setName(t.name);setSaved(stored?t.id:null);setResult(null);setSelection(null)
 }
 const save=async(task=root)=>{const r=await native({type:'saveWorkflow',id:saved,name,task});setSaved(r.id);setNotice('已保存 '+r.name);return r}
 const runTask=schedule=>go(async()=>{
  const plan=await prepareRun(structuredClone(root),{id:saved,name,save,schedule})
  if(!plan)return
  const {web,request}=plan
  const controller=new AbortController()
  setRun(controller)
  const {signal}=controller
  try {
   if(schedule?.background) {
    await backgroundCommand('start',{schedule,request,name})
    setNotice('已启动 Telegram 后台定时采集，可在数据管理中查看每轮结果')
    return
   }
   const run=async round=>{
    const prefix=schedule?'第 '+round+' / '+schedule.rounds+' 轮 · ':''
    setNotice(prefix+(web?'独立 Chrome 执行中':'任务执行中'))
    const r=await native(request,{signal,onProgress:p=>setNotice(prefix+progressText(p))})
    setResult(r)
    setNotice(prefix+completionText(r))
    return r
   }
   if (!schedule) return await run(1)
   const summary=await repeat(schedule,{run,signal,waiting:state=>{
    const title=state.result?'定时采集已完成 ':'连接失败，等待下轮 '
    setNotice(title+state.round+' / '+schedule.rounds+' 轮，累计 '+state.count+' 条'+scheduleNote(state)+'。下轮 '+new Date(state.next).toLocaleString())
   }})
   setNotice('定时采集完成 '+summary.rounds+' 轮，检查 '+summary.scanned+' 条，保存 '+summary.count+' 条'+scheduleNote(summary)+'。下方显示最后一轮。')
  } catch (e) {
   if (!signal.aborted) throw e
   setNotice('已停止运行，已保存的批次仍可在采集数据管理中查看')
  } finally {setRun(null)}
 })
 const newTelegram=()=>{
  if(root.steps.length&&!confirm('新建 Telegram 任务？未保存的流程将被替换。要与网页混合采集，可在流程图中添加 Telegram 消息节点。'))return
  const first=newNode('TelegramAction')
  loadTask({name:'Telegram 消息采集',step:{steps:[first]}})
  setNotice('请选择 Telegram 会话')
 }
 const only=Boolean(selection&&(selection.useLoop?(selection.relXPaths||[]).length===1:(selection.absXPaths||[]).length===1))
 const Panel=node&&panels[node.nodeName]
 const renderSteps=steps=><div className="steps">{(steps||[]).map(n=><div className="step-wrap" key={n.key}><button className={'step '+(id===n.key?'selected':'')} draggable onDragStart={e=>e.dataTransfer.setData('application/yunmi-node',n.key)} onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();if(busy)return;try{const existing=e.dataTransfer.getData('application/yunmi-node'),type=e.dataTransfer.getData('application/yunmi-type');if(existing)relocate(root,existing,n.key,groups.has(n.nodeName)?'child':'after');else if(type){const created=newNode(type);if(type==='CookieAction'&&n.nodeName==='NavigateAction')wrap(root,n.key,created);else add(root,n.key,created,'auto')}redraw()}catch(err){fail(err)}}} disabled={busy} data-node-key={n.key} onClick={()=>selectNode(n)}>{labels[n.nodeName]||n.nodeName}</button>{n.steps&&<div className="nested">{renderSteps(n.steps)}</div>}</div>)}</div>
 const tasks={
  新建网页任务:()=>go(async()=>{
   if(root.steps.length&&!confirm('新建网页任务？未保存的编辑将丢失。'))return
   const u=tabId?await init():''
   loadTask({name:'新建任务',step:{steps:[newNode('NavigateAction',{List:u?[{value:u}]:[]})]}})
   setNotice(u?'已绑定目标网页':'请选择目标网页或输入网址')
  }),
  '新建 Telegram 任务':newTelegram,
  任务管理:()=>setManageTasks(true),
  导入任务文件:()=>{setImportText('');setImportError('');setImportOpen(true)},
  导出任务:()=>go(()=>downloadTask({name,task:root}))
 }
 const tools={
  专用会话:!telegramOnly&&(()=>setProfilesOpen(true)),
  浏览器设置:!telegramOnly&&(()=>{
   setProxy(root.proxy||'');setMseOrigin(root.mseOrigin||'');setHeadless(Boolean(root.headless));setSettings(true)
  }),
  独立编辑窗口:!telegramOnly&&tabId&&(()=>go(async()=>{
   if(!confirm('在独立窗口打开当前网页？未保存的流程不会复制。'))return
   stopPicking()
   await chrome.windows.create({url:chrome.runtime.getURL('editor.html')+'?tab='+tabId,type:'popup',width:1000,height:850})
  })),
  检查本地服务:()=>go(async()=>{
   const r=await native({type:'ping'})
   setNotice('本地服务已连接 '+r.version)
  })
 }
 const openData=page=>chrome.tabs.create({url:chrome.runtime.getURL(page+'.html')}).catch(fail)
 return <main className={telegramOnly?'editor telegram-only':'editor'}>
 <Toolbar {...{busy,running,name,setName,tasks,tools,openData}}
   save={()=>go(save)} run={runTask} stop={()=>runController.current?.abort()}
   schedule={telegramOnly&&root.steps.every(s=>s.nodeName==='TelegramAction'&&s.incremental)}/>
 <section className="navigation web-only"><select aria-label="目标网页" value={tabId||''} disabled={busy} onFocus={()=>refreshTargets().catch(fail)} onChange={e=>{const next=Number(e.target.value)||null;if(next===tabId)return;setTabId(next)}}><option value="">选择目标网页</option>{tabId&&!targets.some(t=>t.id===tabId)&&<option value={tabId}>{url||'当前网页'}</option>}{targets.map(t=><option key={t.id} value={t.id}>{t.label}</option>)}</select><Button aria-label="后退" disabled={!tabId||busy} onClick={()=>go(()=>chrome.tabs.goBack(tabId))}>←</Button><Button disabled={!tabId||busy} onClick={()=>go(()=>chrome.tabs.reload(tabId))}>刷新</Button><Input aria-label="网页地址" value={url} onChange={e=>setUrl(e.target.value)} onPressEnter={()=>go(()=>navigate(url))}/><Button aria-label="打开" disabled={busy} onClick={()=>go(()=>navigate(url))}>打开</Button><Button disabled={!tabId||busy} onClick={()=>go(async()=>{const t=await chrome.tabs.update(tabId,{active:true});await chrome.windows.update(t.windowId,{focused:true})})}>查看网页</Button><Switch disabled={!tabId||busy} checked={edit} checkedChildren="编辑" unCheckedChildren="浏览" onChange={pick}/></section>
 <ScheduleStatus/>
 <TaskManager open={manageTasks} onOpen={()=>setManageTasks(true)} editorBusy={busy} onClose={()=>setManageTasks(false)} onLoad={t=>{loadTask(t,true);setNotice('已打开任务「'+t.name+'」');setManageTasks(false)}} onChanged={(action,t)=>{if(saved===t.id){if(action==='delete')setSaved(null);else if(action==='rename')setName(t.name)}}}/>
 <div className="status-line"><div role="status" className="status">{notice}</div><small data-testid="yunmi-build-version">v{__YUNMI_BUILD_VERSION__}{__YUNMI_BUILD_VERSION__!==chrome.runtime.getManifest().version&&<strong> · 版本不一致，请重新构建编辑器</strong>}</small></div><div className="preview-mode web-only"><Checkbox checked={autoPreview} onChange={e=>setAutoPreview(e.target.checked)}>点击流程节点时执行网页操作</Checkbox>{root.profileId&&<small>已绑定专用会话</small>}</div>
 <div className="workspace"><aside hidden={telegramOnly&&!result}>{!telegramOnly&&<><h3>网页操作</h3><p>目标网页位于真实 Chrome 标签页，可与编辑器并排显示。</p><Space wrap>{Boolean(selection?.similarityCount)&&<Button onClick={()=>go(()=>command('YUNMI_SELECT_SIMILAR'))}>一键选中相似元素（{selection.similarityCount}）</Button>}{only&&<UpdateLocator node={node} selection={selection} inLoop={!!parentLoop} busy={busy} apply={updateLocator}/>}{selection&&!selection.useLoop&&only&&<Button onClick={()=>setText('')}>输入文字</Button>}{selection&&only&&<Button onClick={()=>go(()=>doOperation('click'))}>点击按钮</Button>}{selection&&!selection.useLoop&&only&&<Button onClick={()=>go(()=>doOperation('repeat'))}>循环点击</Button>}{selection&&<Button onClick={()=>go(()=>doOperation('extract'))}>采集数据</Button>}{selection&&<Button onClick={()=>go(()=>doOperation('video'))}>采集视频</Button>}{selection&&!selection.useLoop&&only&&<Button onClick={()=>go(()=>doOperation('branch'))}>条件分支</Button>}{selection&&<Button onClick={()=>go(async()=>{await command('YUNMI_CLEAR');setSelection(null)})}>取消选择</Button>}</Space>{selection?<details><summary>所选元素详情</summary><pre>{JSON.stringify(selection,null,2)}</pre></details>:<p>切换到编辑模式，在网页上点选要采集的内容。</p>}</>}{result&&<><h3>采集结果 {result.count} 条</h3><p>媒体文件 {result.assetCount||0} 个引用；媒体失败 {result.mediaFailures||0} 项</p><ChatReport stats={result.telegramStats}/><details><summary>结果预览与保存位置</summary><pre>{JSON.stringify(result.preview,null,2)}</pre><small>结果编号 {result.resultId}；媒体文件目录：{result.downloadDir||'暂无'}</small></details><Button onClick={()=>chrome.tabs.create({url:chrome.runtime.getURL('data.html')+'?id='+encodeURIComponent(result.resultId)}).catch(fail)}>查看完整数据表</Button><Button onClick={()=>go(async()=>{const bytes=await readResultBytes(native,result.resultId);downloadBlob(new Blob([bytes],{type:'application/json'}),'yunmi-results.json')})}>导出完整结果</Button></>}</aside>
 <section className="right"><div className="flow-area" style={{height:top}}><div className="palette">{Object.entries(labels).map(([type,label])=><button key={type} disabled={busy} draggable onDragStart={e=>e.dataTransfer.setData('application/yunmi-type',type)} onClick={()=>{try{insert(newNode(type))}catch(e){fail(e)}}}>{label}</button>)}</div><div className="canvas"><Space wrap><select aria-label="插入位置" value={mode} onChange={e=>setMode(e.target.value)}><option value="auto">自动插入</option><option value="before">前方</option><option value="after">后方</option><option value="child">子流程</option><option value="wrap">外层包裹（容器）</option><option value="root">根级</option></select><Button disabled={busy||!node} onClick={()=>{move(root,id,-1);redraw()}}>上移</Button><Button disabled={busy||!node} onClick={()=>{move(root,id,1);redraw()}}>下移</Button><button type="button" className="delete-node" aria-label="删除当前节点" disabled={busy||!node} onClick={()=>{setId(remove(root,id));redraw()}}>删除</button></Space>{renderSteps(root.steps)}</div></div><input aria-label="流程图高度" className="resize" type="range" min="180" max="700" value={top} onChange={e=>setTop(Number(e.target.value))}/><div className="properties"><Space><h3>{node?.nodeName==='TelegramAction'?'Telegram 消息':'节点配置'}</h3><Button aria-label={node?.nodeName==='TelegramAction'?'预览消息':'预览 / 执行当前节点'} disabled={!node||busy} onClick={()=>preview(node)}>{node?.nodeName==='TelegramAction'?'预览消息':'预览 / 执行当前节点'}</Button></Space>
 {node?.nodeName==='LoopAction'&&<Pagination node={node} nested={ancestors(root,id).some(n=>n.nodeName==='LoopAction')} selection={selection} redraw={redraw} busy={busy}/>}
 {node?.nodeName==='BranchAction'&&<p>勾选数据查重后，本次运行在此节点再次遇到相同的已提取字段和值时执行子流程。查重不会自动删除记录。</p>}
 {Panel?<Panel key={node.key} s={node} redraw={redraw} go={go} sample={sample?.key===node.key?sample:null} header={header} calc={calc} updata={()=>updata(node)} currentUrl={targetUrl.current} cookie={addCurrentSession} profileId={root.profileId} openProfiles={()=>setProfilesOpen(true)} diagnostic={sessionDiagnostic} emptySession={()=>go(async()=>{if(node?.nodeName!=='CookieAction')return;node.List.push([]);redraw();setNotice('已添加空会话（第 '+node.List.length+' 组）')})} busy={busy} split={()=>go(async()=>{const base=await scope(node);const xs=await command('YUNMI_XPATHS',{list:node.List.map(x=>base+x.value)});node.List=xs.map(value=>({value:base&&value.startsWith(base)?value.slice(base.length):value}));redraw()})}/>:<p>选择流程节点以编辑属性</p>}</div></section></div>
 <Modal title="导入任务文件" open={importOpen} destroyOnClose onCancel={()=>setImportOpen(false)} footer={<Space><Button onClick={()=>setImportOpen(false)}>取消</Button><Button type="primary" disabled={!importText.trim()} onClick={()=>{try{loadTask(parseTask(importText));setImportOpen(false);setNotice('任务导入成功')}catch(e){setImportError(e.message||String(e))}}}>确认导入任务</Button></Space>}><p>选择原版 .kld 或 .json 文件，也可直接粘贴任务内容。导入后会替换当前草稿。</p>
 <input type="file" aria-label="选择任务 JSON 文件" accept={taskFiles} onChange={async e=>{
  const file=e.target.files?.[0]
  if(!file)return
  e.target.value=''
  setImportText('');setImportError('')
  try{setImportText(JSON.stringify(await readTaskFile(file),null,2))}catch(err){setImportError(err.message)}
 }}/><Input.TextArea aria-label="任务 JSON 内容" rows={8} value={importText} onChange={e=>{setImportText(e.target.value);setImportError('')}} placeholder="粘贴任务 JSON"/>{importError&&<p role="alert" style={{color:'#b42318'}}>{importError}</p>}</Modal>
 <ProfileManager open={profilesOpen} onClose={()=>setProfilesOpen(false)} profileId={root.profileId} currentUrl={targetUrl.current||url} onSelect={value=>{if(value)root.profileId=value;else delete root.profileId;redraw();setNotice(value?'已绑定专用会话，请保存任务':'已恢复普通会话模式')}} onOpenBrowser={async(profile,loginUrl)=>{
  const u=new URL(loginUrl)
  if(!['http:','https:'].includes(u.protocol)||u.username||u.password)throw Error('请输入普通 HTTP(S) 网页地址')
  setProfilesOpen(false)
  await go(async()=>{
   const controller=new AbortController();setRun(controller)
   setNotice('正在打开专用浏览器：'+profile.name)
   try{
    await native({type:'profileOpen',id:profile.id,url:u.href},{signal:controller.signal,timeoutMs:31*60*1000,onProgress:()=>setNotice('请在专用 Chrome 中正常登录，完成后关闭其所有窗口')})
    setNotice('专用浏览器已关闭；请确认网站登录成功，再绑定此会话运行任务')
    setProfilesOpen(true)
   }finally{setRun(null)}
  })
 }}/>
 <Modal title="输入文字" open={text!==null} onCancel={()=>setText(null)} onOk={()=>go(async()=>{await doOperation('text',text);setText(null)})}><Input value={text||''} onChange={e=>setText(e.target.value)}/></Modal>
 <Modal title="浏览器设置" open={settings} onCancel={()=>setSettings(false)} onOk={()=>go(async()=>{if(proxy){const u=new URL(proxy);if(!['http:','https:','socks5:'].includes(u.protocol))throw Error('代理仅支持 HTTP、HTTPS 或 SOCKS5')}try{root.mseOrigin=normalizeCaptureOrigin(mseOrigin.trim())||undefined}catch{throw Error('请输入完整网站源地址，例如 https://example.com')}root.proxy=proxy||undefined;root.headless=headless;redraw();setSettings(false)})}><p>代理仅作用于独立任务浏览器，不会更改当前 Chrome 的网络设置。</p><Input placeholder="代理服务器，例如 http://127.0.0.1:7890" value={proxy} onChange={e=>setProxy(e.target.value)}/><p style={{marginTop:12}}>MSE 视频网站（单站任务留空自动识别，多站或跳转时填写播放器所在网站）</p><Space wrap><Input aria-label="MSE 授权网站" placeholder="https://example.com" value={mseOrigin} onChange={e=>setMseOrigin(e.target.value)}/><Button disabled={!url} onClick={()=>{try{setMseOrigin(new URL(url).origin)}catch{}}}>使用当前网站</Button></Space><Checkbox checked={headless} onChange={e=>setHeadless(e.target.checked)}>后台运行（不显示独立 Chrome 窗口）</Checkbox><p>会话节点可读取当前页面 Cookie（需主动点击添加），也可导入 JSON。遇到会话读取问题，请使用「工具 → 专用会话」。自定义 User-Agent 不执行，避免伪造浏览器身份。开发者工具使用 Chrome 原生 F12。</p></Modal>
 </main>
}
async function boot(){
 const explicit=Number(new URLSearchParams(location.search).get('tab'))
 let tabId=null
 try{
  if(explicit>0){const t=await chrome.tabs.get(explicit);if(/^https?:/i.test(t.url||''))tabId=t.id}
  else{
   const [t]=await chrome.tabs.query({active:true,lastFocusedWindow:true})
   if(/^https?:/i.test(t?.url||''))tabId=t.id
  }
 }catch(e){console.warn('Yunmi target resolution',e)}
 createRoot(document.getElementById('root')).render(<App initialTabId={tabId}/>)
}
boot()
