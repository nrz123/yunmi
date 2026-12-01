import React,{useEffect,useRef,useState} from 'react'
import {createRoot} from 'react-dom/client'
import {Button,Input,Switch,Space,Modal,message} from 'antd'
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
import {native,pageCommand,download,chooseFile} from './bridge.js'
const panels={NavigateAction,CookieAction,ClickAction,EnterTextAction,ExtractDataAction,LoopAction,BranchAction,WaitAction,EditAction,PageAction,QuitAction}
function App(){
 const tabId=Number(new URLSearchParams(location.search).get('tab'))
 const [url,setUrl]=useState(''),[name,setName]=useState('新建任务'),[root,setRoot]=useState({steps:[]}),[id,setId]=useState(null),[selection,setSelection]=useState(null),[edit,setEdit]=useState(false),[busy,setBusy]=useState(false),[saved,setSaved]=useState(null),[list,setList]=useState([]),[result,setResult]=useState(null),[mode,setMode]=useState('auto'),[rev,refresh]=useState(0),[notice,setNotice]=useState('请绑定并授权目标网页')
 const [text,setText]=useState(null),[settings,setSettings]=useState(false),[top,setTop]=useState(340)
 const fieldCounter=useRef(0),targetUrl=useRef(''),revision=useRef(0)
 const node=find(root,id)?.node
 const redraw=()=>{setRoot({...root});refresh(x=>x+1)}
 const header=()=> '字段'+(++fieldCounter.current)
 const fail=e=>{setNotice(e.message||String(e));message.error(e.message||String(e))}
 const act=async fn=>{if(busy)return;setBusy(true);try{await fn()}catch(e){fail(e)}finally{setBusy(false)}}
 const command=(type,args)=>pageCommand(tabId,type,args)
 const init=async()=>{if(!tabId)throw Error('请从目标网页打开云觅扩展');const t=await chrome.tabs.get(tabId);if(!/^https?:/.test(t.url||''))throw Error('当前网页未授权或不支持');targetUrl.current=t.url;setUrl(t.url);return t.url}
 useEffect(()=>{
  init().then(u=>{const n=newNode('NavigateAction',{List:[{value:u}]});setRoot({steps:[n]});setId(n.key);setNotice('已绑定目标网页')}).catch(fail)
  const onMessage=(m,s)=>{if(m.type==='YUNMI_SELECTION'&&s.id===chrome.runtime.id&&s.tab?.id===tabId&&s.frameId===0&&s.url===targetUrl.current)setSelection(m.data)}
  const onUpdate=(tid,change)=>{if(tid===tabId&&change.url){targetUrl.current=change.url;setUrl(change.url);setSelection(null);setEdit(false);setNotice('网页已导航，请重新授权或启用编辑模式')}}
  chrome.runtime.onMessage.addListener(onMessage);chrome.tabs.onUpdated.addListener(onUpdate)
  return ()=>{chrome.runtime.onMessage.removeListener(onMessage);chrome.tabs.onUpdated.removeListener(onUpdate);chrome.tabs.sendMessage(tabId,{type:'YUNMI_STOP'}).catch(()=>{})}
 },[])
 const pick=async enabled=>act(async()=>{if(enabled)await init();await command(enabled?'YUNMI_START':'YUNMI_STOP');setEdit(enabled);if(!enabled)setSelection(null)})
 const navigate=async u=>{const p=new URL(/^https?:\/\//i.test(u)?u:'https://'+u);if(!['http:','https:'].includes(p.protocol)||p.username||p.password)throw Error('仅支持普通 HTTP(S) 网页');await chrome.tabs.update(tabId,{url:p.href});setUrl(p.href);setEdit(false);setSelection(null)}
 const go=fn=>act(async()=>{await fn()})
 const insert=n=>{add(root,id,n,mode);setId(n.key);redraw()}
 const doOperation=async(type,value)=>{const {node:n,selected}=operation(selection,type,value,header);if(type==='extract'&&!selection.useLoop&&node?.nodeName==='ExtractDataAction'){node.List.push(...selected.List)}else{add(root,id,n,'auto');setId(selected.key)}redraw();setSelection(null);await command('YUNMI_CLEAR')}
 const scope=async s=>{const path=ancestors(root,s.key).filter(n=>n.nodeName==='LoopAction').map(n=>n.List?.[0]?.value||'').join('');if(!path)return '';const paths=await command('YUNMI_XPATHS',{list:[path]});return paths[0]||path}
 const calc=s=>{let v=String(s?.SampleText??'');for(const r of s?.regs||[]){try{v=v.replace(new RegExp(r.source||'','img'),r.target||'')}catch{}r.result=v}}
 const updata=async(s=node)=>{if(!s||!['ExtractDataAction','LoopAction'].includes(s.nodeName))return;const seq=++revision.current;try{const base=await scope(s);let data;if(s.nodeName==='LoopAction'){const paths=await command('YUNMI_XPATHS',{list:s.List.map(x=>base+x.value)});data=await command('YUNMI_EXTRACT',{fields:paths.slice(0,100).map(XPath=>({type:'Text',XPath})),scope:''})}else data=await command('YUNMI_EXTRACT',{fields:s.List,scope:base});if(seq!==revision.current)return;if(s.nodeName==='LoopAction')s.TextList=data.map(d=>d.value);else for(const d of data){const f=s.List.find(x=>x.key===d.key);if(f){f.SampleText=String(d.value||'').slice(0,40);calc(f)}}refresh(x=>x+1)}catch(e){setNotice('预览：'+e.message)}}
 const preview=()=>go(async()=>{if(!node)return;const b=await scope(node),xp=b+(node.XPath||'');switch(node.nodeName){case 'NavigateAction':if(node.List[0])await navigate(node.List[0].value);break;case 'ClickAction':case 'EnterTextAction':case 'EditAction':if(!confirm('确认在当前授权网页中执行该节点？'))return;if(node.nodeName==='ClickAction')await command('YUNMI_OPERATE',{xpath:xp,events:['mouseover','mousedown',node.Right?'contextmenu':'click','mouseup','change']});if(node.nodeName==='EditAction')await command('YUNMI_EDIT',{xpath:xp,list:node.List});if(node.nodeName==='EnterTextAction')await command('YUNMI_FILL',{xpath:xp,value:node.List[0]?.value||'',enter:!!node.Enter});break;case 'BranchAction':if(node.CheckData)throw Error('查重需要数据服务');message.info(String((await command('YUNMI_XPATHS',{list:[xp]})).length>0));break;case 'PageAction':if(node.Type==='Back')await chrome.tabs.goBack(tabId);else if(node.Type==='Reload')await chrome.tabs.reload(tabId);else if(node.Type==='Scroll')await command('YUNMI_SCROLL');break;case 'CookieAction':throw Error('会话配置在独立执行浏览器生效，不读取当前浏览器登录 Cookie');default:await updata(node)}})
 const loadTask=t=>{const r=normalize(t.step??t.task??t);setRoot(r);setId(r.steps[0]?.key);setName(t.name||'导入任务');setSaved(t.id||null);setResult(null);setSelection(null)}
 const save=async()=>{const r=await native({type:'saveWorkflow',id:saved,name,task:root});setSaved(r.id);setNotice('已保存 '+r.name);return r.id}
 const runTask=()=>go(async()=>{if(!confirm('确认运行完整任务？其中可能包含点击、输入或提交操作。'))return;const taskId=await save();setNotice('独立浏览器执行中');const r=await native({type:'run',id:taskId});setResult(r);setNotice('已完成 '+r.count+' 条记录')})
 const Panel=node&&panels[node.nodeName]
 const renderSteps=steps=><div className="steps">{(steps||[]).map(n=><div className="step-wrap" key={n.key}><button className={'step '+(id===n.key?'selected':'')} draggable onDragStart={e=>e.dataTransfer.setData('application/yunmi-node',n.key)} onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();try{const existing=e.dataTransfer.getData('application/yunmi-node'),type=e.dataTransfer.getData('application/yunmi-type');if(existing)relocate(root,existing,n.key,groups.has(n.nodeName)?'child':'after');else if(type)add(root,n.key,newNode(type),'auto');redraw()}catch(err){fail(err)}}} onClick={()=>{setId(n.key);updata(n)}}>{labels[n.nodeName]||n.nodeName}</button>{n.steps&&<div className="nested">{renderSteps(n.steps)}</div>}</div>)}</div>
 return <main className="editor"><header><Input aria-label="任务名" value={name} onChange={e=>setName(e.target.value)}/><Button onClick={()=>go(save)} disabled={busy}>保存</Button><Button onClick={()=>go(async()=>{const r=await native({type:'list'});setList(r.tasks)})}>任务列表</Button><select aria-label="已保存任务" value={saved||''} onChange={e=>{const v=e.target.value;if(v)go(async()=>{const r=await native({type:'load',id:v});loadTask(r)})}}><option value="">选择任务</option>{list.map(t=><option key={t.id} value={t.id}>{t.name}</option>)}</select><Button onClick={()=>go(async()=>{const t=await chooseFile();if(t)loadTask(t)})}>导入</Button><Button onClick={()=>download({name,step:root},'yunmi-task.json')}>导出</Button><Button onClick={()=>setSettings(true)}>设置</Button><Button type="primary" onClick={runTask} disabled={busy}>运行任务</Button></header>
 <section className="navigation"><Button onClick={()=>go(()=>chrome.tabs.goBack(tabId))}>←</Button><Button onClick={()=>go(()=>chrome.tabs.reload(tabId))}>刷新</Button><Input aria-label="网页地址" value={url} onChange={e=>setUrl(e.target.value)} onPressEnter={()=>go(()=>navigate(url))}/><Button onClick={()=>go(()=>navigate(url))}>打开</Button><Button onClick={()=>go(()=>chrome.tabs.update(tabId,{active:true}))}>切换到真实网页</Button><Switch checked={edit} checkedChildren="编辑" unCheckedChildren="浏览" onChange={pick}/></section>
 <div role="status" className="status">{notice}</div>
 <div className="workspace"><aside><h3>网页操作</h3><p>目标网页位于真实 Chrome 标签页，可与编辑器并排显示。</p><Space wrap><Button disabled={!selection} onClick={()=>setText('')}>输入文字</Button><Button disabled={!selection} onClick={()=>go(()=>doOperation('click'))}>点击按钮</Button><Button disabled={!selection} onClick={()=>go(()=>doOperation('repeat'))}>循环点击</Button><Button disabled={!selection} onClick={()=>go(()=>doOperation('extract'))}>采集数据</Button><Button disabled={!selection} onClick={()=>go(()=>doOperation('branch'))}>条件分支</Button><Button onClick={()=>go(async()=>{await command('YUNMI_CLEAR');setSelection(null)})}>取消选择</Button></Space><pre>{selection?JSON.stringify(selection,null,2):'尚未选择元素'}</pre>{result&&<><h3>采集结果 {result.count} 条</h3><pre>{JSON.stringify(result.preview,null,2)}</pre><small>结果编号 {result.resultId}</small></>}</aside>
 <section className="right"><div className="flow-area" style={{height:top}}><div className="palette">{Object.entries(labels).map(([type,label])=><button key={type} draggable onDragStart={e=>e.dataTransfer.setData('application/yunmi-type',type)} onClick={()=>{try{insert(newNode(type))}catch(e){fail(e)}}}>{label}</button>)}</div><div className="canvas"><Space wrap><select aria-label="插入位置" value={mode} onChange={e=>setMode(e.target.value)}><option value="auto">自动插入</option><option value="before">前方</option><option value="after">后方</option><option value="child">子流程</option><option value="root">根级</option></select><Button disabled={!node} onClick={()=>{move(root,id,-1);redraw()}}>上移</Button><Button disabled={!node} onClick={()=>{move(root,id,1);redraw()}}>下移</Button><Button danger disabled={!node} onClick={()=>{setId(remove(root,id));redraw()}}>删除</Button></Space>{renderSteps(root.steps)}</div></div><input aria-label="流程图高度" className="resize" type="range" min="180" max="700" value={top} onChange={e=>setTop(Number(e.target.value))}/><div className="properties"><Space><h3>节点配置</h3><Button disabled={!node||busy} onClick={preview}>预览 / 执行当前节点</Button></Space>{Panel?<Panel key={node.key} s={node} header={header} calc={calc} updata={()=>updata(node)} add={()=>go(async()=>{const t=await chrome.tabs.get(tabId);node.List.push({value:t.url});redraw()})} split={()=>go(async()=>{const base=await scope(node);const xs=await command('YUNMI_XPATHS',{list:node.List.map(x=>base+x.value)});if(base)throw Error('嵌套循环拆分需要相对路径转换');node.List=xs.map(value=>({value}));redraw()})}/>:<p>选择流程节点以编辑属性</p>}</div></section></div>
 <Modal title="输入文字" open={text!==null} onCancel={()=>setText(null)} onOk={()=>go(async()=>{await doOperation('text',text);setText(null)})}><Input value={text||''} onChange={e=>setText(e.target.value)}/></Modal>
 <Modal title="设置" open={settings} onCancel={()=>setSettings(false)} onOk={()=>setSettings(false)}><p>使用独立标准浏览器与隔离会话。旧任务的自定义代理及 User-Agent 字段会保留，但暂不执行；不会改写浏览器身份。</p><p>会话节点可导入用户提供的 Cookie JSON，不读取当前浏览器登录凭据。DevTools 使用 Chrome 自带 F12。</p></Modal>
 </main>
}
createRoot(document.getElementById('root')).render(<App/>)
