import React,{useEffect,useRef,useState} from 'react'
import {Button,Dropdown,Input,Modal,Table,Space,message} from 'antd'
import {native} from './bridge.js'
import {readTaskFile,taskFiles,downloadTask} from './task-file.js'
import {prepareRun} from './prepare-run.jsx'
import {ChatReport,progressText,completionText} from './run-report.js'

const size=20
export default function TaskManager({open,onOpen,onClose,onLoad,onChanged,editorBusy}){
 const [rows,setRows]=useState([]),[total,setTotal]=useState(0),[page,setPage]=useState(1),[query,setQuery]=useState('')
 const [busy,setBusy]=useState(false),[rename,setRename]=useState(null),[name,setName]=useState('')
 const [jobs,setJobs]=useState({})
 const seq=useRef(0),lock=useRef(false),input=useRef(null),controllers=useRef(new Map())
 const visible=useRef(open)
 const active=Object.values(jobs).filter(j=>j.active)
 async function refresh(p=page,q=query){
  const n=++seq.current,r=await native({type:'list',offset:(p-1)*size,limit:size,query:q})
  if(n!==seq.current)return
  if(p>1&&!r.tasks.length)return refresh(p-1,q)
  setRows(r.tasks);setTotal(r.total);setPage(p)
 }
 async function act(fn){
  if(lock.current)return
  lock.current=true;setBusy(true)
  try{await fn()}catch(e){message.error(e.message||String(e))}
  finally{lock.current=false;setBusy(false)}
 }
 useEffect(()=>{
  visible.current=open
  if(open)refresh(1,'').catch(e=>message.error(e.message))
  else{seq.current++;setQuery('');setRename(null)}
 },[open])
 useEffect(()=>{
  const stopAll=()=>controllers.current.forEach(c=>c.abort())
  window.addEventListener('pagehide',stopAll)
  return ()=>{window.removeEventListener('pagehide',stopAll);stopAll()}
 },[])

 // A run belongs to the editor tab. Closing the list only hides its controls.
 async function execute(row,request){
  const {id}=row,controller=new AbortController(),{signal}=controller
  controllers.current.set(id,controller)
  const update=job=>setJobs(prev=>({...prev,[id]:job}))
  const finish=job=>{
   update(job)
   if(!visible.current)message.info('「'+row.name+'」'+job.text)
  }
  let last=0
  const report=p=>{
   if(signal.aborted||Date.now()-last<200)return
   last=Date.now()
   update({active:true,row,text:progressText(p)})
  }
  update({active:true,row,text:'正在启动'})
  try{
   const r=await native(request,{signal,onProgress:report})
   finish({text:completionText(r),resultId:r.resultId,stats:r.telegramStats})
  }catch(e){
   finish(signal.aborted?{text:'已停止'}:{error:true,text:e.message||String(e)})
  }finally{controllers.current.delete(id)}
 }
 const start=row=>act(async()=>{
  if(controllers.current.has(row.id))return
  const stored=await native({type:'load',id:row.id})
  const plan=await prepareRun(stored.task,stored)
  // Release the menu lock while the native port handles this job.
  if(plan)void execute(row,plan.request)
 })
 function stop(id){
  const controller=controllers.current.get(id)
  if(!controller||controller.signal.aborted)return
  setJobs(prev=>({...prev,[id]:{...prev[id],stopping:true,text:'正在停止'}}))
  controller.abort()
 }
 function openData(id,resultId){
  const params=new URLSearchParams({task:id})
  if(resultId)params.set('id',resultId)
  chrome.tabs.create({url:chrome.runtime.getURL('data.html')+'?'+params}).catch(e=>message.error(e.message))
 }
 const load=t=>act(async()=>{
  if(confirm('加载任务？未保存的编辑将丢失。'))onLoad(await native({type:'load',id:t.id}))
 })
 const importTask=file=>act(async()=>{
  const {name,step}=await readTaskFile(file)
  const r=await native({type:'saveWorkflow',name,task:step})
  setQuery('');await refresh(1,'');message.success('已导入「'+r.name+'」')
 })
 const saveFile=(id,legacy)=>act(async()=>downloadTask(await native({type:'load',id}),legacy))
 function menu(t,running){
  const {id,error}=t
  return {items:[
   {key:'rename',label:'重命名',disabled:running||error,onClick:()=>{setRename(t);setName(t.name)}},
   {key:'copy',label:'复制',disabled:error,onClick:()=>act(async()=>{
    await native({type:'copyTask',id});await refresh();message.success('已复制任务')
   })},
   {key:'json',label:'导出 JSON',disabled:error,onClick:()=>saveFile(id,false)},
   {key:'kld',label:'导出原版 KLD',disabled:error,onClick:()=>saveFile(id,true)},
   {key:'delete',label:'删除任务',danger:true,disabled:running,onClick:()=>act(async()=>{
    if(!confirm('确认删除任务「'+t.name+'」？历史采集结果及媒体文件将保留。'))return
    await native({type:'deleteTask',id});onChanged('delete',t);await refresh();message.success('已删除任务')
   })}
  ]}
 }
 const cols=[{title:'任务名',render:(_,t)=>{
  const job=jobs[t.id]
  return <div className="task-name">
   <Button type="link" aria-label={t.name} disabled={busy||editorBusy||t.error} onClick={()=>load(t)}>{t.name}</Button>
   <small>{t.updatedAt?new Date(t.updatedAt).toLocaleString('zh-CN',{dateStyle:'short',timeStyle:'short',hour12:false}):'—'}</small>
   {job&&<div role={job.error?'alert':'status'}>{job.text}<ChatReport stats={job.stats}/></div>}
  </div>
 }},{title:'操作',width:182,render:(_,t)=>{
  const job=jobs[t.id]
  return <Space size={4} wrap>
   {job?.active?<Button aria-label="停止" danger size="small" disabled={job.stopping} onClick={()=>stop(t.id)}>停止</Button>
    :<Button aria-label="运行" size="small" type="primary" disabled={busy||t.error} onClick={()=>start(t)}>运行</Button>}
   <Button size="small" onClick={()=>openData(t.id,job?.resultId)}>采集数据</Button>
   <Dropdown trigger={['click']} disabled={busy} menu={menu(t,job?.active)}><Button aria-label="更多" size="small">更多</Button></Dropdown>
  </Space>
 }}]
 // Keep the stop control reachable even when searching or changing pages.
 const pinned=active.map(j=>j.row).filter(t=>!rows.some(r=>r.id===t.id))
 return <>
 {!open&&active.length>0&&<div className="schedule-status"><span>任务管理 · {active.length} 个任务运行中</span><Button size="small" onClick={onOpen}>查看运行</Button></div>}
 <Modal open={open} title="本地任务管理" width={780} className="task-manager" footer={null} closable={!busy} maskClosable={!busy} keyboard={!busy} onCancel={()=>{if(!busy)onClose()}}>
  <div className="task-search">
   <Input.Search allowClear value={query} onChange={e=>setQuery(e.target.value)} onSearch={q=>act(()=>refresh(1,q))} placeholder="搜索任务名称或编号" enterButton="搜索"/>
   <Button disabled={busy} onClick={()=>input.current.click()}>导入任务</Button>
   <input hidden ref={input} type="file" aria-label="导入本地任务文件" accept={taskFiles} onChange={e=>{
    const file=e.target.files?.[0];e.target.value='';if(file)importTask(file)
   }}/>
  </div>
  {active.length>0&&<p>关闭此窗口后继续采集，关闭或刷新编辑器会停止任务。</p>}
  {pinned.length>0&&<Table size="small" rowKey="id" columns={cols} dataSource={pinned} pagination={false} showHeader={false}/>}
  <Table size="small" rowKey="id" columns={cols} dataSource={rows} pagination={{current:page,pageSize:size,total,showSizeChanger:false,hideOnSinglePage:true,onChange:p=>act(()=>refresh(p))}}/>
 </Modal>
 <Modal open={!!rename&&open} title="重命名任务" onCancel={()=>setRename(null)} confirmLoading={busy} onOk={()=>act(async()=>{
  const r=await native({type:'renameTask',id:rename.id,name})
  onChanged('rename',r);setRename(null);await refresh()
 })}><Input aria-label="新任务名" value={name} onChange={e=>setName(e.target.value)}/></Modal>
 </>
}
