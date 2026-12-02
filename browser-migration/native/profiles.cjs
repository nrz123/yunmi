// Dedicated Yunmi-owned browser profiles. Never inspect or import the user's
// normal Chrome profile; no cookie export or remote debugging endpoint.
const fs=require('node:fs/promises')
const path=require('node:path')
const {randomUUID}=require('node:crypto')
const validId=id=>typeof id==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(id)
function nameOf(value){
 const name=String(value??'').trim()
 if(!name||name.length>80)throw Error('请输入1至80字符的专用会话名称')
 return name
}
function pageUrl(value){
 const u=new URL(String(value||''))
 if(!['http:','https:'].includes(u.protocol)||u.username||u.password)throw Error('专用会话仅支持普通 HTTP(S) 网页')
 return u.href
}
function directory(root,id){
 if(!validId(id))throw Error('INVALID_PROFILE_ID')
 return path.join(root,'profiles',id)
}
async function normalDirectory(dir){
 const stat=await fs.lstat(dir)
 if(!stat.isDirectory()||stat.isSymbolicLink())throw Error('INVALID_PROFILE_DIRECTORY')
}
async function getProfile(root,id){
 const dir=directory(root,id)
 try{
  await normalDirectory(path.join(root,'profiles'))
  await normalDirectory(dir)
  await normalDirectory(path.join(dir,'browser'))
  const item=JSON.parse(await fs.readFile(path.join(dir,'profile.json'),'utf8'))
  if(item.id!==id)throw Error('INVALID_PROFILE_ID')
  return {id,name:nameOf(item.name),createdAt:item.createdAt}
 }catch(e){if(e.code==='ENOENT')throw Error('专用会话不存在，请重新选择');throw e}
}
async function createProfile(root,name){
 name=nameOf(name)
 const base=path.join(root,'profiles')
 await fs.mkdir(base,{recursive:true,mode:0o700})
 await normalDirectory(base)
 const entries=await fs.readdir(base)
 if(entries.filter(validId).length>=100)throw Error('最多创建100个专用会话')
 const id=randomUUID(),dir=directory(root,id)
 await fs.mkdir(dir,{mode:0o700})
 try{
  await fs.mkdir(path.join(dir,'browser'),{mode:0o700})
  const item={id,name,createdAt:new Date().toISOString()}
  await fs.writeFile(path.join(dir,'profile.json'),JSON.stringify(item),{mode:0o600,flag:'wx'})
  return item
 }catch(e){await fs.rm(dir,{recursive:true,force:true});throw e}
}
async function listProfiles(root){
 const base=path.join(root,'profiles')
 const entries=await fs.readdir(base).catch(e=>{if(e.code==='ENOENT')return [];throw e})
 if(entries.length)await normalDirectory(base)
 const profiles=[]
 for(const id of entries.filter(validId)){
  try{
   const item=await getProfile(root,id)
   const busy=await fs.lstat(path.join(directory(root,id),'in-use.lock')).then(()=>true,e=>{if(e.code==='ENOENT')return false;throw e})
   profiles.push({...item,busy})
  }catch{}
 }
 profiles.sort((a,b)=>a.name.localeCompare(b.name)||a.id.localeCompare(b.id))
 return profiles
}
async function acquireProfile(root,id){
 const item=await getProfile(root,id),dir=directory(root,id)
 const lock=path.join(dir,'in-use.lock')
 const handle=await fs.open(lock,'wx',0o600).catch(e=>{
  if(e.code==='EEXIST')throw Error('专用会话正在使用或上次异常退出；请先关闭对应浏览器')
  throw e
 })
 try{await handle.writeFile(JSON.stringify({pid:process.pid,createdAt:new Date().toISOString()}))}
 catch(e){await handle.close();await fs.rm(lock,{force:true});throw e}
 let released=false
 return {item,profileDir:path.join(dir,'browser'),async release(){
  if(released)return
  released=true
  await handle.close()
  await fs.rm(lock,{force:true})
 }}
}
function validateProfileWorkflow(task){
 if(task.profileId==null||task.profileId==='')return
 if(!validId(task.profileId))throw Error('INVALID_PROFILE_ID')
 function visit(steps){
  for(const s of steps||[]){
   if(s.nodeName==='CookieAction'&&(s.Clear||(s.List||[]).some(group=>!Array.isArray(group)||group.length>0))){
    throw Error('专用会话不能清空或覆盖 Cookie；请取消清空缓存并移除旧 Cookie 组')
   }
   visit(s.steps)
  }
 }
 visit(task.steps)
}
// The actual login takes place in the user's visible browser, not in this UI.
async function openProfile(root,m,{signal,onProgress}={}){
 const url=pageUrl(m.url),lease=await acquireProfile(root,m.id)
 const {ChromeAdapter}=require('../chrome-adapter.cjs')
 const adapter=new ChromeAdapter()
 let timer,abort,timedOut=false
 try{
  if(signal?.aborted)throw Error('TASK_CANCELLED')
  await adapter.start({headless:false,channel:process.env.YUNMI_NATIVE_CHANNEL??'chrome',profileDir:lease.profileDir})
  if(signal?.aborted)throw Error('TASK_CANCELLED')
  const closed=new Promise(resolve=>{
   adapter.context.once('close',resolve)
   if(adapter.page.isClosed())resolve()
  })
  // Closing the dedicated browser normally is the completion signal.
  // An abort also closes it, but is not reported as a successful login.
  abort=()=>adapter.close().catch(()=>{})
  signal?.addEventListener('abort',abort,{once:true})
  timer=setTimeout(()=>{timedOut=true;abort()},30*60*1000)
  onProgress?.({phase:'profile-open',name:lease.item.name})
  try{await adapter.open(url,{waitSeconds:0})}
  catch(e){if(!adapter.page.isClosed()&&!signal?.aborted)throw e}
  await closed
  if(timedOut)throw Error('专用浏览器登录已超时，请重新打开')
  if(signal?.aborted)throw Error('TASK_CANCELLED')
  return {profileId:m.id,closed:true}
 }finally{
  clearTimeout(timer);signal?.removeEventListener('abort',abort)
  try{await adapter.close()}finally{await lease.release()}
 }
}
module.exports={getProfile,createProfile,listProfiles,acquireProfile,validateProfileWorkflow,openProfile}
