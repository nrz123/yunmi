import React,{useEffect,useRef,useState} from 'react'
import {Button,Input,Modal,Space,message} from 'antd'
import {native} from './bridge.js'

export default function ProfileManager({open,onClose,profileId,onSelect,onOpenBrowser,currentUrl}){
 const [items,setItems]=useState([]),[name,setName]=useState(''),[loginUrl,setLoginUrl]=useState('')
 const [selected,setSelected]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState('')
 const generation=useRef(0),lock=useRef(false),lastOpened=useRef('')
 async function refresh(){
  const seq=++generation.current
  const r=await native({type:'profileList'})
  if(seq===generation.current)setItems(r.profiles)
 }
 useEffect(()=>{
  if(!open){generation.current++;return}
  setSelected(lastOpened.current||profileId||'');lastOpened.current='';setLoginUrl(currentUrl||'');setError('')
  refresh().catch(e=>setError(e.message||String(e)))
 },[open])
 async function act(fn){
  if(lock.current)return
  lock.current=true;setBusy(true);setError('')
  try{await fn()}catch(e){setError(e.message||String(e))}
  finally{lock.current=false;setBusy(false)}
 }
 const chosen=items.find(p=>p.id===selected)
 return <Modal title="专用浏览器会话" open={open} onCancel={()=>{if(!busy)onClose()}} closable={!busy} maskClosable={!busy} footer={<Space>
  <Button disabled={busy} onClick={onClose}>取消</Button>
  <Button disabled={busy||!chosen||chosen.busy} onClick={()=>act(async()=>{
   if(!loginUrl.trim())throw Error('请输入登录网页地址')
   lastOpened.current=chosen.id
   await onOpenBrowser(chosen,loginUrl.trim())
  })}>打开专用浏览器登录</Button>
  <Button type="primary" disabled={busy||Boolean(selected&&!chosen)} onClick={()=>{onSelect(selected);onClose()}}>应用到当前任务</Button>
 </Space>}>
 <p>专用 Chrome 配置保存在本机。登录与任务执行共用该配置，不读取普通 Chrome 的 Cookie，不导出登录凭据。</p>
 <p>先创建或选择会话，打开专用浏览器，正常登录网站，再关闭该浏览器的所有窗口。随后应用到任务并保存。视觉编辑仍在原普通 Chrome 网页中进行。</p>
 <Space.Compact style={{width:'100%'}}><Input aria-label="专用会话名称" placeholder="例如 B站专用会话" maxLength={80} value={name} onChange={e=>setName(e.target.value)}/><Button disabled={busy||!name.trim()} onClick={()=>act(async()=>{const r=await native({type:'profileCreate',name:name.trim()});setName('');await refresh();setSelected(r.profile.id);message.success('已创建专用会话')})}>创建</Button></Space.Compact>
 <div style={{margin:'12px 0'}}><select aria-label="专用会话选择" style={{width:'100%'}} disabled={busy} value={selected} onChange={e=>setSelected(e.target.value)}>
  <option value="">普通模式（不使用专用会话）</option>
  {selected&&!chosen&&<option value={selected}>本地会话不存在或尚未加载</option>}
  {items.map(p=><option key={p.id} value={p.id}>{p.name}{p.busy?'（使用中或异常退出）':''}</option>)}
 </select><Button disabled={busy} onClick={()=>act(refresh)}>刷新会话列表</Button></div>
 <Input aria-label="专用浏览器登录网址" value={loginUrl} onChange={e=>setLoginUrl(e.target.value)} placeholder="https://example.com"/>
 {error&&<p role="alert" style={{color:'#b42318'}}>{error}</p>}
 <p style={{fontSize:12,color:'#667085'}}>持久化模式不允许会话节点清空或覆盖 Cookie。网站可能要求重新登录，关闭浏览器不保证所有临时会话永久有效。</p>
 </Modal>
}
