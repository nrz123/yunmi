// Local relationship analysis. No DOM, GoJS, or network dependencies.
const {fieldIndex,indexRow}=require('../data/table-model.cjs')
const fail=m=>{throw Error(m)}
function str(v,max=160){if(typeof v!=='string'&&typeof v!=='number')fail('INVALID_MODEL_TEXT');const s=String(v);if(s.length>max)fail('MODEL_TEXT_TOO_LONG');return s}
function array(v){if(typeof v==='string')v=JSON.parse(v);if(!Array.isArray(v))fail('INVALID_MODEL_ARRAY');return v}
function normalizeModel(raw){
 if(!raw||typeof raw!=='object')fail('INVALID_MODEL')
 const legacy=raw.nodes==null&&raw.nodeDataArray!=null
 const all=array(legacy?raw.nodeDataArray:raw.nodes||[]),links=array(legacy?raw.linkDataArray:raw.links||[])
 const fields=all.filter(n=>!n?.isGroup)
 if(fields.length>24||links.length>48||all.length>72)fail('MODEL_LIMIT')
 const ids=new Set()
 const nodes=fields.map(n=>{
  if(!n||n.key==null||n.taskId==null)fail('INVALID_MODEL_NODE')
  const key=str(n.key),taskId=str(n.taskId),column=str(n.column),occurrence=n.occurrence??1
  if(!key||!taskId||!column||ids.has(key)||!Number.isInteger(occurrence)||occurrence<1||occurrence>100)fail('INVALID_MODEL_NODE')
  ids.add(key)
  const regs=array(n.regs||[])
  if(regs.length>8)fail('REGEX_LIMIT')
  return {key,taskId,column:legacy&&column.startsWith('column')?column.slice(6):column,occurrence,text:str(n.text??column,160),group:n.group==null?'':str(n.group),regs:regs.map(r=>{
   const source=str(r.source??'',256),target=str(r.target??'',256)
   new RegExp(source,'img')
   return {source,target}
  })}
 })
 const map=new Map(nodes.map(n=>[n.key,n])),pairs=new Set()
 const edges=links.map(l=>{
  if(!l||l.from==null||l.to==null)fail('INVALID_MODEL_LINK')
  const from=str(l.from),to=str(l.to),text=str(l.text??'关系')
  const a=map.get(from),b=map.get(to)
  if(!a||!b||a===b||a.taskId!==b.taskId)fail('LINK_REQUIRES_SAME_TASK')
  const k=JSON.stringify([from,to,text]);if(pairs.has(k))fail('DUPLICATE_LINK');pairs.add(k)
  return {from,to,text}
 })
 const sources=array(raw.sources||[]).map(x=>str(x,64))
 if(sources.length>4||new Set(sources).size!==sources.length||sources.some(s=>!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(s)))fail('INVALID_ANALYSIS_SOURCES')
 const name=str(raw.name??'新建分析模板',100).trim()
 if(!name)fail('INVALID_NAME')
 return {name,nodes,links:edges,sources}
}
function buildGraph(raw,sources,{offset=0,limit=25}={}){
 const model=normalizeModel(raw)
 const nodes=[],links=[],merged=new Map(),edges=new Map()
 let skippedLongValues=0,processed=0
 const byTask=new Map()
 for(const n of model.nodes){if(!byTask.has(n.taskId))byTask.set(n.taskId,[]);byTask.get(n.taskId).push({...n,patterns:n.regs.map(r=>[new RegExp(r.source,'img'),r.target])})}
 for(const s of sources){
  const templates=byTask.get(s.taskId)||[],set=new Set(templates.map(n=>n.key))
  const rules=model.links.filter(l=>set.has(l.from)&&set.has(l.to))
  for(let i=0;i<s.rows.length;i++){
   const row=s.rows[i],mapped=new Map(),index=indexRow(row);processed++
   for(const n of templates){
    const j=fieldIndex(row,{key:n.column,occurrence:n.occurrence},index)
    if(j<0)continue
    let value=String(row[j].value??'')
    if(value.length>4096){skippedLongValues++;continue}
    for(const [re,target] of n.patterns){re.lastIndex=0;value=value.replace(re,target);if(value.length>4096)break}
    if(value.length>4096){skippedLongValues++;continue}
    if(!value.trim())continue
    const mk=n.group?JSON.stringify([n.group,value]):null
    let node=mk&&merged.get(mk)
    if(!node){
     if(nodes.length>=400)fail('GRAPH_LIMIT: 请减小每页记录数')
     node={id:'n'+nodes.length,text:value.slice(0,120),group:n.group,field:n.text,taskId:n.taskId,count:0}
     if(mk)merged.set(mk,node)
     nodes.push(node)
    }
    node.count++;mapped.set(n.key,node.id)
   }
   for(const rule of rules){
    const from=mapped.get(rule.from),to=mapped.get(rule.to)
    if(!from||!to||from===to)continue
    const k=JSON.stringify([from,to,rule.text])
    let edge=edges.get(k)
    if(!edge){if(links.length>=800)fail('GRAPH_LIMIT: 请减小每页记录数');edge={from,to,text:rule.text,count:0};edges.set(k,edge);links.push(edge)}
    edge.count++
   }
  }
 }
 return {nodes,links,processed,skippedLongValues,offset,limit,total:Math.max(0,...sources.map(s=>s.total)),sources:sources.map(({id,taskId,total})=>({id,taskId,total}))}
}
module.exports={normalizeModel,buildGraph}
