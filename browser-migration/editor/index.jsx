import React,{useEffect,useRef,useState} from 'react'
import {createRoot} from 'react-dom/client'
import {Button,Input,Switch,Space,Modal,message,Checkbox} from 'antd'
import 'antd/dist/reset.css'
import './editor.css'
import NavigateAction from '../../src/NavigateAction.js'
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
import {labels,groups,key,newNode,find,add,remove,move,relocate,ancestors,operation,normalize} from './model.js'
import {native,pageCommand,download,downloadBlob,chooseFile} from './bridge.js'
import TaskManager from './TaskManager.jsx'
const panels={NavigateAction,CookieAction,ClickAction,EnterTextAction,ExtractDataAction,LoopAction,BranchAction,WaitAction,EditAction,PageAction,QuitAction}
function App({initialTabId}){
 const [tabId,setTabId]=useState(initialTabId),[targets,setTargets]=useState([]),[manageTasks,setManageTasks]=useState(false)
 const initialized=useRef(false)
 const [url,setUrl]=useState(''),[name,setName]=useState('新建任务'),[root,setRoot]=useState({steps:[]}),[id,setId]=useState(null),[selection,setSelection]=useState(null),[edit,setEdit]=useState(false),[busy,setBusy]=useState(false),[saved,setSaved]=useState(null),[list,setList]=useState([]),[result,setResult]=useState(null),[mode,setMode]=useState('auto'),[rev,refresh]=useState(0),[notice,setNotice]=useState('请绑定并授权目标网页')
 const [text,setText]=useState(null),[settings,setSettings]=useState(false),[top,setTop]=useState(340),[proxy,setProxy]=useState(''),[autoPreview,setAutoPreview]=useState(false),[headless,setHeadless]=useState(false)
 const fieldCounter=useRef(0),targetUrl=useRef(''),revision=useRef(0),runController=useRef(null)
 const node=find(root,id)?.node
 const redraw=()=>{setRoot({...root});refresh(x=>x+1)}
 const header=()=> '字段'+(++fieldCounter.current)
 const fail=e=>{setNotice(e.message||String(e));message.error(e.message||String(e))}
 const act=async fn=>{if(busy)return;setBusy(true);try{await fn()}catch(e){fail(e)}finally{setBusy(false)}}
 const command=(type,args)=>pageCommand(tabId,type,args)
 const refreshTargets=async()=>{const tabs=await chrome.tabs.query({});setTargets(tabs.filter(t=>/^https?:/i.test(t.url||'')).map(t=>({id:t.id,label:t.title||t.url,url:t.url})))}
 const init=async()=>{if(!tabId)throw Error('请从目标网页打开云觅扩展');const t=await chrome.tabs.get(tabId);if(!/^https?:/.test(t.url||''))throw Error('当前网页未授权或不支持');targetUrl.current=t.url;setUrl(t.url);return t.url}
 useEffect(()=>{
  let alive=true
  setSelection(null);setEdit(false);targetUrl.current=''
  if(!tabId){setNotice('请选择目标网页，或输入网址打开新网页');return}
  init().then(u=>{
   if(!alive)return
   if(!initialized.current){initialized.current=true;const n=newNode('NavigateAction',{List:[{value:u}]});setRoot(prev=>prev.steps.length?prev:{steps:[n]});setId(prev=>prev??n.key)}
   setNotice('已绑定目标网页')
  }).catch(e=>{if(alive)fail(e)})
  const onMessage=(m,s)=>{if(m.type==='YUNMI_SELECTION'&&s.id===chrome.runtime.id&&s.tab?.id===tabId&&s.frameId===0&&s.url===targetUrl.current)setSelection(m.data)}
  const onUpdate=(tid,change)=>{if(tid===tabId&&(change.url||change.status==='loading')){if(change.url){targetUrl.current=change.url;setUrl(change.url)}setSelection(null);setEdit(false);setNotice('网页已导航，请重新授权或启用编辑模式')}}
  const onRemoved=tid=>{if(tid===tabId){setTabId(null);setUrl('')}}
  chrome.runtime.onMessage.addListener(onMessage);chrome.tabs.onUpdated.addListener(onUpdate);chrome.tabs.onRemoved.addListener(onRemoved)
  return ()=>{alive=false;chrome.runtime.onMessage.removeListener(onMessage);chrome.tabs.onUpdated.removeListener(onUpdate);chrome.tabs.onRemoved.removeListener(onRemoved);chrome.tabs.sendMessage(tabId,{type:'YUNMI_STOP'}).catch(()=>{})}
 },[tabId])
 useEffect(()=>{refreshTargets().catch(fail)},[])
 const pick=async enabled=>act(async()=>{if(!tabId||!targetUrl.current)throw Error('请先绑定普通 HTTP(S) 网页');if(enabled){const u=new URL(targetUrl.current);const allowed=await chrome.permissions.request({origins:[u.protocol+'//'+u.hostname+'/*']});if(!allowed)throw Error('需要授权当前网站才能选择元素');await init()}await command(enabled?'YUNMI_START':'YUNMI_STOP');setEdit(enabled);setNotice(enabled?'编辑模式已启用':'浏览模式已启用');if(!enabled)setSelection(null)})
 const navigate=async u=>{const p=new URL(/^https?:\/\//i.test(u)?u:'https://'+u);if(!['http:','https:'].includes(p.protocol)||p.username||p.password)throw Error('仅支持普通 HTTP(S) 网页');if(tabId)await chrome.tabs.update(tabId,{url:p.href});else{const t=await chrome.tabs.create({url:p.href});setTabId(t.id);refreshTargets().catch(()=>{})}setUrl(p.href);setEdit(false);setSelection(null)}
 const go=fn=>act(async()=>{await fn()})
 const insert=n=>{add(root,id,n,mode);setId(n.key);redraw()}
 const doOperation=async(type,value)=>{const {node:n,selected}=operation(selection,type,value,header);if(type==='extract'&&!selection.useLoop&&node?.nodeName==='ExtractDataAction'){node.List.push(...selected.List)}else{add(root,id,n,'auto');setId(selected.key)}redraw();setSelection(null);await command('YUNMI_CLEAR')}
 const scope=async s=>{const loops=ancestors(root,s.key).filter(n=>n.nodeName==='LoopAction');for(let end=loops.length;end>0;end--){const prefix=loops.slice(0,end).map(n=>n.List?.[0]?.value||'').join('');if(!prefix)continue;const paths=await command('YUNMI_XPATHS',{list:[prefix]});if(paths.length)return paths[0]}return ''}
 const calc=s=>{let v=String(s?.SampleText??'');for(const r of s?.regs||[]){try{v=v.replace(new RegExp(r.source||'','img'),r.target||'')}catch{}r.result=v}}
 const updata=async(s=node)=>{if(!s||!['ExtractDataAction','LoopAction'].includes(s.nodeName))return;const seq=++revision.current;try{const base=await scope(s);let data;if(s.nodeName==='LoopAction'){const paths=await command('YUNMI_XPATHS',{list:s.List.map(x=>base+x.value)});data=await command('YUNMI_EXTRACT',{fields:paths.slice(0,100).map(XPath=>({type:'Text',XPath})),scope:''})}else data=await command('YUNMI_EXTRACT',{fields:s.List,scope:base});if(seq!==revision.current)return;if(s.nodeName==='LoopAction')s.TextList=data.map(d=>d.value);else for(const d of data){const f=s.List.find(x=>x.key===d.key);if(f){f.SampleText=String(d.value||'').slice(0,40);calc(f)}}refresh(x=>x+1)}catch(e){setNotice('预览：'+e.message)}}
 const preview=()=>go(async()=>{if(!node)return;const b=await scope(node),xp=b+(node.XPath||'');switch(node.nodeName){case 'NavigateAction':if(node.List[0])await navigate(node.List[0].value);break;case 'ClickAction':case 'EnterTextAction':case 'EditAction':if(!confirm('确认在当前授权网页中执行该节点？'))return;if(node.nodeName==='ClickAction')await command('YUNMI_OPERATE',{xpath:xp,events:['mouseover','mousedown',node.Right?'contextmenu':'click','mouseup','change']});if(node.nodeName==='EditAction')await command('YUNMI_EDIT',{xpath:xp,list:node.List});if(node.nodeName==='EnterTextAction')await command('YUNMI_FILL',{xpath:xp,value:node.List[0]?.value||'',enter:!!node.Enter});break;case 'BranchAction':if(node.CheckData)message.info('原版本的数据查重回调固定返回 false');else message.info(String((await command('YUNMI_XPATHS',{list:[xp]})).length>0));break;case 'PageAction':if(node.Type==='Back')await command('YUNMI_BACK');else if(node.Type==='Reload')await chrome.tabs.reload(tabId);else if(node.Type==='Scroll')await command('YUNMI_SCROLL');break;case 'WaitAction':await new Promise(resolve=>setTimeout(resolve,Math.min(10000,Math.max(0,Number(node.WaitSeconds||0)*1000))));break;case 'CookieAction':{
 if(!confirm('确认将此节点中的 Cookie 应用到当前 Chrome 网页？'))return;
 const tab=await chrome.tabs.get(tabId),current=tab.url
 if(node.Clear){const old=await chrome.cookies.getAll({url:current});await Promise.all(old.map(c=>chrome.cookies.remove({url:current,name:c.name,storeId:c.storeId})))}
 for(const group of node.List||[])for(const c of group||[]){
  const url=c.url||((c.secure?'https://':'http://')+String(c.domain||new URL(current).hostname).replace(/^\\./,'')+(c.path||'/'))
  const details={url,name:String(c.name),value:String(c.value??''),path:c.path||'/',secure:Boolean(c.secure),httpOnly:Boolean(c.httpOnly)}
  if(c.domain&&!c.hostOnly)details.domain=c.domain
  if(c.expirationDate&&!c.session)details.expirationDate=Number(c.expirationDate)
  if(['no_restriction','lax','strict'].includes(c.sameSite))details.sameSite=c.sameSite
  await chrome.cookies.set(details)
 }
 message.success('已将会话设置应用到当前网页')
 break
 }default:await updata(node)}})
 const loadTask=(t,stored=false)=>{initialized.current=true;const r=normalize(t.step??t.task??t);setRoot(r);setProxy(r.proxy||'');setHeadless(Boolean(r.headless));setId(r.steps[0]?.key);setName(t.name||'导入任务');setSaved(stored?t.id||null:null);setResult(null);setSelection(null)}
 const save=async()=>{const r=await native({type:'saveWorkflow',id:saved,name,task:root});setSaved(r.id);setList(prev=>[{id:r.id,name:r.name},...prev.filter(t=>t.id!==r.id)]);setNotice('已保存 '+r.name);return r.id}
 const runTask=()=>go(async()=>{
 if(!confirm('确认运行完整任务？其中可能包含点击、输入或提交操作。'))return
 const taskId=await save(),controller=new AbortController()
 runController.current=controller
 setNotice('独立 Chrome 执行中')
 try{
  const r=await native({type:'run',id:taskId},{signal:controller.signal,onProgress:p=>setNotice('执行中：'+(labels[p.nodeName]||p.nodeName)+'（步骤 '+p.completed+'）')})
  setResult(r);setNotice('已完成 '+r.count+' 条记录；媒体文件 '+(r.assetCount||0)+' 个'+(r.warnings?.includes('CUSTOM_USER_AGENT_IGNORED')?'；旧任务自定义 User-Agent 未应用':''))
 }finally{runController.current=null}
})
 useEffect(()=>{if(autoPreview&&node)preview()},[id,autoPreview])
 const only=Boolean(selection&&(selection.useLoop?(selection.relXPaths||[]).length===1:(selection.absXPaths||[]).length===1))
 const Panel=node&&panels[node.nodeName]
 const renderSteps=steps=><div className="steps">{(steps||[]).map(n=><div className="step-wrap" key={n.key}><button className={'step '+(id===n.key?'selected':'')} draggable onDragStart={e=>e.dataTransfer.setData('application/yunmi-node',n.key)} onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();try{const existing=e.dataTransfer.getData('application/yunmi-node'),type=e.dataTransfer.getData('application/yunmi-type');if(existing)relocate(root,existing,n.key,groups.has(n.nodeName)?'child':'after');else if(type)add(root,n.key,newNode(type),'auto');redraw()}catch(err){fail(err)}}} onClick={()=>{setId(n.key);updata(n)}}>{labels[n.nodeName]||n.nodeName}</button>{n.steps&&<div className="nested">{renderSteps(n.steps)}</div>}</div>)}</div>
 return <main className="editor"><header><Button onClick={()=>go(async()=>{const r=await native({type:'ping'});const tasks=await native({type:'list'});setList(tasks.tasks);setNotice('本地服务已连接 '+r.version)})} disabled={busy}>连接本地服务</Button><Button disabled={!tabId||busy} onClick={()=>go(async()=>{if(!confirm('打开独立编辑窗口？它将使用当前目标网页，但不会复制未保存的流程。'))return;if(edit)await command('YUNMI_STOP');setEdit(false);setSelection(null);await chrome.windows.create({url:chrome.runtime.getURL('editor.html')+'?tab='+tabId,type:'popup',width:1000,height:850})})}>独立编辑窗口</Button><Button onClick={()=>go(async()=>{if(!confirm('新建任务？未保存的编辑将丢失。'))return;const u=tabId?await init():'';const n=newNode('NavigateAction',{List:u?[{value:u}]:[]});initialized.current=true;setRoot({steps:[n]});setHeadless(false);setProxy('');setId(n.key);setName('新建任务');setSaved(null);setResult(null);setSelection(null)})}>新建</Button><Input aria-label="任务名" value={name} onChange={e=>setName(e.target.value)}/><Button onClick={()=>go(save)} disabled={busy}>保存</Button><Button onClick={()=>setManageTasks(true)} disabled={busy}>任务管理</Button><Button onClick={()=>go(async()=>{const r=await native({type:'list'});setList(r.tasks)})}>刷新任务列表</Button><select aria-label="已保存任务" value={saved||''} onChange={e=>{const v=e.target.value;if(v)go(async()=>{const r=await native({type:'load',id:v});loadTask(r,true)})}}><option value="">选择任务</option>{list.map(t=><option key={t.id} value={t.id}>{t.name}</option>)}</select><Button onClick={()=>go(async()=>{const t=await chooseFile();if(t)loadTask(t)})}>导入</Button><Button onClick={()=>download({name,step:root},'yunmi-task.json')}>导出</Button><Button onClick={()=>{setProxy(root.proxy||'');setHeadless(Boolean(root.headless));setSettings(true)}}>设置</Button><Button onClick={()=>message.info('在目标 Chrome 网页中按 F12 或 Ctrl+Shift+I 打开开发者工具')}>开发者工具</Button><Button onClick={()=>chrome.tabs.create({url:chrome.runtime.getURL('data.html')}).catch(fail)}>采集数据管理</Button><Button type="primary" onClick={runTask} disabled={busy}>运行任务</Button><Button danger onClick={()=>runController.current?.abort()} disabled={!busy}>停止运行</Button></header>
 <section className="navigation"><select aria-label="目标网页" value={tabId||''} disabled={busy} onFocus={()=>refreshTargets().catch(fail)} onChange={e=>{const next=Number(e.target.value)||null;if(next===tabId)return;setTabId(next)}}><option value="">选择目标网页</option>{tabId&&!targets.some(t=>t.id===tabId)&&<option value={tabId}>{url||'当前网页'}</option>}{targets.map(t=><option key={t.id} value={t.id}>{t.label}</option>)}</select><Button disabled={busy} onClick={()=>go(refreshTargets)}>刷新网页列表</Button><Button disabled={!tabId||busy} onClick={()=>go(()=>chrome.tabs.goBack(tabId))}>←</Button><Button disabled={!tabId||busy} onClick={()=>go(()=>chrome.tabs.reload(tabId))}>刷新</Button><Input aria-label="网页地址" value={url} onChange={e=>setUrl(e.target.value)} onPressEnter={()=>go(()=>navigate(url))}/><Button onClick={()=>go(()=>navigate(url))}>打开</Button><Button disabled={!tabId||busy} onClick={()=>go(async()=>{const t=await chrome.tabs.update(tabId,{active:true});await chrome.windows.update(t.windowId,{focused:true})})}>切换到真实网页</Button><Switch disabled={!tabId||busy} checked={edit} checkedChildren="编辑" unCheckedChildren="浏览" onChange={pick}/></section>
 <div role="status" className="status">{notice}</div>
 <div className="workspace"><aside><h3>网页操作</h3><p>目标网页位于真实 Chrome 标签页，可与编辑器并排显示。</p><Space wrap>{Boolean(selection?.similarityCount)&&<Button onClick={()=>go(()=>command('YUNMI_SELECT_SIMILAR'))}>一键选中相似元素（{selection.similarityCount}）</Button>}{selection&&!selection.useLoop&&only&&<Button onClick={()=>setText('')}>输入文字</Button>}{selection&&only&&<Button onClick={()=>go(()=>doOperation('click'))}>点击按钮</Button>}{selection&&!selection.useLoop&&only&&<Button onClick={()=>go(()=>doOperation('repeat'))}>循环点击</Button>}{selection&&<Button onClick={()=>go(()=>doOperation('extract'))}>采集数据</Button>}{selection&&!selection.useLoop&&only&&<Button onClick={()=>go(()=>doOperation('branch'))}>条件分支</Button>}<Button onClick={()=>go(async()=>{await command('YUNMI_CLEAR');setSelection(null)})}>取消选择</Button></Space><pre>{selection?JSON.stringify(selection,null,2):'尚未选择元素'}</pre>{result&&<><h3>采集结果 {result.count} 条</h3><pre>{JSON.stringify(result.preview,null,2)}</pre><small>结果编号 {result.resultId}；媒体文件目录：{result.downloadDir||'暂无'}</small><Button onClick={()=>chrome.tabs.create({url:chrome.runtime.getURL('data.html')+'?id='+encodeURIComponent(result.resultId)}).catch(fail)}>查看完整数据表</Button><Button onClick={()=>go(async()=>{const chunks=[];let offset=0;while(true){const page=await native({type:'resultChunk',id:result.resultId,offset,chunkSize:180*1024});chunks.push(Uint8Array.from(atob(page.chunk),c=>c.charCodeAt(0)));offset=page.nextOffset;if(page.done)break}downloadBlob(new Blob(chunks,{type:'application/json'}),'yunmi-results.json')})}>导出完整结果</Button></>}</aside>
 <section className="right"><div className="flow-area" style={{height:top}}><div className="palette">{Object.entries(labels).map(([type,label])=><button key={type} draggable onDragStart={e=>e.dataTransfer.setData('application/yunmi-type',type)} onClick={()=>{try{insert(newNode(type))}catch(e){fail(e)}}}>{label}</button>)}</div><div className="canvas"><Space wrap><select aria-label="插入位置" value={mode} onChange={e=>setMode(e.target.value)}><option value="auto">自动插入</option><option value="before">前方</option><option value="after">后方</option><option value="child">子流程</option><option value="root">根级</option></select><Button disabled={!node} onClick={()=>{move(root,id,-1);redraw()}}>上移</Button><Button disabled={!node} onClick={()=>{move(root,id,1);redraw()}}>下移</Button><button type="button" className="delete-node" aria-label="删除当前节点" disabled={!node} onClick={()=>{setId(remove(root,id));redraw()}}>删除</button></Space>{renderSteps(root.steps)}</div></div><input aria-label="流程图高度" className="resize" type="range" min="180" max="700" value={top} onChange={e=>setTop(Number(e.target.value))}/><div className="properties"><Space><h3>节点配置</h3><Button disabled={!node||busy} onClick={preview}>预览 / 执行当前节点</Button></Space>{Panel?<Panel key={node.key} s={node} header={header} calc={calc} updata={()=>updata(node)} add={()=>go(async()=>{const t=await chrome.tabs.get(tabId);node.List.push({value:t.url});redraw()})} cookie={()=>go(async()=>{const t=await chrome.tabs.get(tabId);const rows=await chrome.cookies.getAll({url:t.url});node.List.push(rows.map(c=>({...c,url:t.url})));redraw()})} split={()=>go(async()=>{const base=await scope(node);const xs=await command('YUNMI_XPATHS',{list:node.List.map(x=>base+x.value)});node.List=xs.map(value=>({value:base&&value.startsWith(base)?value.slice(base.length):value}));redraw()})}/>:<p>选择流程节点以编辑属性</p>}</div></section></div>
 <TaskManager open={manageTasks} onClose={()=>setManageTasks(false)} onLoad={t=>{loadTask(t,true);setManageTasks(false)}} onChanged={(action,t)=>{setList(prev=>action==='delete'?prev.filter(x=>x.id!==t.id):[{id:t.id,name:t.name},...prev.filter(x=>x.id!==t.id)]);if(saved===t.id){if(action==='delete')setSaved(null);else if(action==='rename')setName(t.name)}}}/>
 <Modal title="输入文字" open={text!==null} onCancel={()=>setText(null)} onOk={()=>go(async()=>{await doOperation('text',text);setText(null)})}><Input value={text||''} onChange={e=>setText(e.target.value)}/></Modal>
 <Modal title="浏览器设置" open={settings} onCancel={()=>setSettings(false)} onOk={()=>go(async()=>{if(proxy){const u=new URL(proxy);if(!['http:','https:','socks5:'].includes(u.protocol))throw Error('代理仅支持 HTTP、HTTPS 或 SOCKS5')}root.proxy=proxy||undefined;root.headless=headless;redraw();setSettings(false)})}><p>代理仅作用于独立任务浏览器，不会更改当前 Chrome 的网络设置。</p><Input placeholder="代理服务器，例如 http://127.0.0.1:7890" value={proxy} onChange={e=>setProxy(e.target.value)}/><Checkbox checked={headless} onChange={e=>setHeadless(e.target.checked)}>后台运行（不显示独立 Chrome 窗口）</Checkbox><Checkbox checked={autoPreview} onChange={e=>setAutoPreview(e.target.checked)}>恢复原版行为：选中节点时自动预览（可能执行网页操作）</Checkbox><p>会话节点可读取当前页面 Cookie（需主动点击添加），也可导入 JSON。自定义 User-Agent 不执行，避免伪造浏览器身份。开发者工具使用 Chrome 原生 F12。</p></Modal>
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
