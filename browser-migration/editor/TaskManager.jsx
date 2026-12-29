import {normalize,portable} from './model.js'
import React,{useEffect,useRef,useState} from 'react'
import {Button,Input,Modal,Table,Space,message} from 'antd'
import {native,download,chooseFile} from './bridge.js'
export default function TaskManager({open,onClose,onLoad,onChanged}){
 const [rows,setRows]=useState([]),[total,setTotal]=useState(0),[page,setPage]=useState(1),[query,setQuery]=useState(''),[busy,setBusy]=useState(false),[rename,setRename]=useState(null),[name,setName]=useState('')
 const size=20,seq=useRef(0),lock=useRef(false)
 async function refresh(p=page,q=query){
  const n=++seq.current,r=await native({type:'list',offset:(p-1)*size,limit:size,query:q})
  if(n!==seq.current)return
  if(p>1&&!r.tasks.length){setPage(p-1);return refresh(p-1,q)}
  setRows(r.tasks);setTotal(r.total);setPage(p)
 }
 async function act(fn){if(lock.current)return;lock.current=true;setBusy(true);try{await fn()}catch(e){message.error(e.message||String(e))}finally{lock.current=false;setBusy(false)}}
 useEffect(()=>{if(open)refresh(1,'').catch(e=>message.error(e.message));else{seq.current++;setQuery('');setRename(null)}},[open])
 const load=t=>act(async()=>{if(!confirm('加载任务？未保存的编辑将丢失。'))return;onLoad(await native({type:'load',id:t.id}))})
 const cols=[{title:'任务名',dataIndex:'name',render:(v,t)=><Button type="link" disabled={busy||t.error} onClick={()=>load(t)}>{v}</Button>},{title:'最近编辑',dataIndex:'updatedAt',render:v=>v?new Date(v).toLocaleString():'—'},{title:'操作',render:(_,t)=><Space wrap>
 <Button disabled={busy||t.error} onClick={()=>{setRename(t);setName(t.name)}}>重命名</Button>
 <Button disabled={busy||t.error} onClick={()=>act(async()=>{const r=await native({type:'copyTask',id:t.id});onChanged('copy',r);await refresh();message.success('已复制任务')})}>复制</Button>
 <Button disabled={busy||t.error} onClick={()=>act(async()=>{const r=await native({type:'load',id:t.id});download({name:r.name,step:portable(normalize(r.task))},'yunmi-task-'+t.id+'.json')})}>导出</Button>
 <Button onClick={()=>chrome.tabs.create({url:chrome.runtime.getURL('data.html')+'?task='+encodeURIComponent(t.id)}).catch(e=>message.error(e.message))}>采集数据</Button>
 <Button danger disabled={busy} onClick={()=>act(async()=>{if(!confirm('确认删除任务「'+t.name+'」？历史采集结果及媒体文件将保留。'))return;await native({type:'deleteTask',id:t.id});onChanged('delete',t);await refresh();message.success('已删除任务')})}>删除任务</Button></Space>}]
 return <><Modal open={open} title="本地任务管理" width={1000} footer={null} closable={!busy} maskClosable={!busy} keyboard={!busy} onCancel={()=>{if(!busy)onClose()}}>
 <Space wrap style={{marginBottom:12}}><Input.Search value={query} onChange={e=>setQuery(e.target.value)} onSearch={q=>act(()=>refresh(1,q))} placeholder="搜索任务名称或编号" enterButton="搜索"/><Button disabled={busy} onClick={()=>act(()=>refresh())}>刷新</Button><Button disabled={busy} onClick={()=>act(async()=>{const t=await chooseFile();if(!t)return;const step=portable(normalize(t.step??t.task??t));const r=await native({type:'saveWorkflow',name:t.name||'导入任务',task:step});onChanged('copy',r);await refresh(1,'');setQuery('')})}>导入任务</Button></Space>
 <Table rowKey="id" loading={busy} columns={cols} dataSource={rows} scroll={{x:700}} pagination={{current:page,pageSize:size,total,showSizeChanger:false,onChange:p=>act(()=>refresh(p))}}/>
 </Modal><Modal open={!!rename&&open} title="重命名任务" onCancel={()=>setRename(null)} confirmLoading={busy} onOk={()=>act(async()=>{const r=await native({type:'renameTask',id:rename.id,name});onChanged('rename',r);setRename(null);await refresh()})}><Input aria-label="新任务名" value={name} onChange={e=>setName(e.target.value)}/></Modal></>
}
