const fs=require('node:fs/promises'),path=require('node:path'),crypto=require('node:crypto')
const {Worker}=require('node:worker_threads')
const {normalizeModel}=require('../analysis/graph.cjs')
const {columns}=require('../data/table-model.cjs')
const idOk=id=>typeof id==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(id)
const sha=b=>crypto.createHash('sha256').update(b).digest('hex')
const integer=(v,d,min,max)=>{v=v??d;if(!Number.isSafeInteger(v)||v<min||v>max)throw Error('INVALID_PAGINATION');return v}
function calculate(model,sources,options,signal){
 return new Promise((resolve,reject)=>{
  const w=new Worker(path.join(__dirname,'../analysis/worker.cjs'),{workerData:{model,sources,options},resourceLimits:{maxOldGenerationSizeMb:96}})
  let done=false
  const finish=(e,v)=>{if(done)return;done=true;clearTimeout(timer);signal?.removeEventListener('abort',abort);w.terminate().catch(()=>{});e?reject(e):resolve(v)}
  const abort=()=>finish(Error('TASK_CANCELLED'))
  const timer=setTimeout(()=>finish(Error('ANALYSIS_TIMEOUT: 请减少数据或简化正则表达式')),5000)
  w.once('message',r=>r.ok?finish(null,r.graph):finish(Error(r.error)))
  w.once('error',e=>finish(e))
  w.once('exit',()=>finish(Error('ANALYSIS_WORKER_EXIT')))
  if(signal?.aborted)abort();else signal?.addEventListener('abort',abort,{once:true})
 })
}
async function analysis(root,m,{signal}={}){
 const file=(id,suffix)=>{if(!idOk(id))throw Error('INVALID_ID');return path.join(root,id+suffix+'.json')}
 const readModel=async id=>{const b=await fs.readFile(file(id,'-analysis'));if(b.length>128*1024)throw Error('MODEL_LIMIT');return {item:JSON.parse(b),revision:sha(b)}}
 const readResult=async id=>{
  const target=file(id,'-result'),handle=await fs.open(target,'r')
  try{const before=await handle.stat({bigint:true});if(before.size>22n*1024n*1024n)throw Error('RESULT_TOO_LARGE')
   const r=JSON.parse(await handle.readFile('utf8')),after=await handle.stat({bigint:true})
   if(before.size!==after.size||before.mtimeNs!==after.mtimeNs||before.ctimeNs!==after.ctimeNs)throw Error('RESULT_CHANGED')
   if(r.id!==id||!idOk(r.taskId)||!Array.isArray(r.rows)||r.rows.some(row=>!Array.isArray(row)))throw Error('INVALID_ROWS')
   return r
  }finally{await handle.close()}
 }
 const lock=async(id,fn)=>{
  const p=file(id,'-analysis')+'.lock',h=await fs.open(p,'wx',0o600).catch(e=>{if(e.code==='EEXIST')throw Error('MODEL_BUSY');throw e})
  try{return await fn()}finally{await h.close();await fs.rm(p,{force:true})}
 }
 switch(m.type){
  case 'analysisList':{
   const offset=integer(m.offset,0,0,1000000),limit=integer(m.limit,50,1,50)
   const names=(await fs.readdir(root)).filter(f=>f.endsWith('-analysis.json')&&idOk(f.slice(0,-14)))
   const list=[]
   for(const f of names){const id=f.slice(0,-14);try{const {item}=await readModel(id);list.push({id,name:String(item.name).slice(0,100),updatedAt:item.updatedAt})}catch{list.push({id,name:'无法读取的模板',error:true})}}
   list.sort((a,b)=>String(b.updatedAt||'').localeCompare(String(a.updatedAt||''))||a.id.localeCompare(b.id))
   return {models:list.slice(offset,offset+limit),total:list.length,offset}
  }
  case 'analysisLoad':return readModel(m.id)
  case 'analysisSave':{
   const model=normalizeModel(m.model),id=m.id??crypto.randomUUID()
   return lock(id,async()=>{
    if(m.id){const old=await readModel(id);if(m.revision!==old.revision)throw Error('MODEL_CHANGED')}
    const item={id,...model,updatedAt:new Date().toISOString()},raw=Buffer.from(JSON.stringify(item))
    if(raw.length>128*1024)throw Error('MODEL_LIMIT')
    const target=file(id,'-analysis'),tmp=target+'.'+crypto.randomUUID()+'.tmp'
    try{await fs.writeFile(tmp,raw,{flag:'wx',mode:0o600});await fs.rename(tmp,target)}finally{await fs.rm(tmp,{force:true})}
    return {item,revision:sha(raw)}
   })
  }
  case 'analysisDelete':return lock(m.id,async()=>{
   const old=await readModel(m.id);if(m.revision!==old.revision)throw Error('MODEL_CHANGED')
   await fs.unlink(file(m.id,'-analysis'));return {id:m.id,deleted:true}
  })
  case 'analysisColumns':{
   const r=await readResult(m.id),cols=columns(r.rows)
   if(cols.length>200||cols.some(c=>c.key.length>160||c.label.length>160))throw Error('COLUMN_LIMIT')
   return {id:r.id,taskId:r.taskId,taskName:String(r.taskName||r.taskId).slice(0,100),count:r.rows.length,columns:cols}
  }
  case 'analysisGraph':{
   const model=normalizeModel(m.model),offset=integer(m.offset,0,0,1000000),limit=integer(m.limit,25,1,100)
   if(!model.sources.length||!model.nodes.length)throw Error('请先添加数据源和字段')
   const sources=[],taskIds=new Set()
   for(const id of model.sources){
    const r=await readResult(id)
    sources.push({id,taskId:r.taskId,total:r.rows.length,rows:r.rows.slice(offset,offset+limit)})
    taskIds.add(r.taskId)
   }
   if(model.nodes.some(n=>!taskIds.has(n.taskId)))throw Error('模板字段缺少对应的数据源，请重新绑定字段')
   if(Buffer.byteLength(JSON.stringify(sources))>8*1024*1024)throw Error('GRAPH_INPUT_LIMIT: 请减小每页记录数')
   const graph=await calculate(model,sources,{offset,limit},signal)
   if(Buffer.byteLength(JSON.stringify(graph))>200*1024)throw Error('GRAPH_LIMIT: 请减小每页记录数')
   return {graph}
  }
  default:throw Error('UNKNOWN_COMMAND')
 }
}
module.exports={analysis}
