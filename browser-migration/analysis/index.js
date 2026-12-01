import nativeClient from '../extension/native-client.js'
import {normalizeModel} from './graph.cjs'
const $=id=>document.getElementById(id)
const native=m=>nativeClient.request(m,{timeoutMs:30000})
const el=(tag,text)=>{const n=document.createElement(tag);if(text!=null)n.textContent=String(text);return n}
const btn=(text,fn)=>{const b=el('button',text);b.onclick=fn;return b}
const blank=()=>({name:'新建分析模板',nodes:[],links:[],sources:[]})
let model=blank(),saved=null,revision=null,sourceData=new Map(),graph=null,offset=0,modelOffset=0,historyOffset=0,modelTotal=0,historyTotal=0,busy=false,regexKey=null,dirty=false
function status(t,error=false){$('status').textContent=t;$('status').classList.toggle('error',error)}
function options(select,items,placeholder){const value=select.value;select.replaceChildren(new Option(placeholder,''),...items.map(([v,t])=>new Option(t,v)));if(Array.from(select.options).some(o=>o.value===value))select.value=value}
function buttons(){for(const b of document.querySelectorAll('button,input,select'))b.disabled=busy
 $('delete').disabled=busy||!saved;$('load').disabled=busy||!$('models').value;$('exportGraph').disabled=busy||!graph
 $('prev').disabled=busy||!graph||offset===0;$('next').disabled=busy||!graph||offset+graph.limit>=graph.total
 $('modelPrev').disabled=busy||modelOffset===0;$('modelNext').disabled=busy||modelOffset+50>=modelTotal
 $('historyPrev').disabled=busy||historyOffset===0;$('historyNext').disabled=busy||historyOffset+50>=historyTotal
}
async function action(fn){if(busy)return;busy=true;buttons();try{await fn()}catch(e){status(e.message||String(e),true)}finally{busy=false;buttons()}}
function discard(){return !dirty||confirm('放弃当前未保存的模板修改？')}
function invalidate(){graph=null;offset=0;dirty=true;renderGraph();buttons()}
function change(){invalidate();render()}
async function modelList(){const r=await native({type:'analysisList',offset:modelOffset,limit:50});modelTotal=r.total;options($('models'),r.models.filter(x=>!x.error).map(x=>[x.id,x.name]),'选择分析模板');if(saved&&Array.from($('models').options).some(o=>o.value===saved))$('models').value=saved}
async function history(){const r=await native({type:'listResults',offset:historyOffset,limit:50});historyTotal=r.total;options($('history'),r.results.filter(x=>!x.error).map(x=>[x.id,x.taskName+' · '+x.count+' 条 · '+new Date(x.createdAt).toLocaleString()]),'选择历史结果')}
async function loadSources(){sourceData=new Map();for(const id of model.sources){try{sourceData.set(id,await native({type:'analysisColumns',id}))}catch(e){sourceData.set(id,{id,error:e.message})}}}
function selectedField(){const s=sourceData.get($('source').value),c=s?.columns?.find(x=>x.id===$('field').value);if(!c)throw Error('请先选择数据源和字段');return {taskId:s.taskId,column:c.key,occurrence:c.occurrence,text:c.label}}
function renderFields(){const s=sourceData.get($('source').value);options($('field'),(s?.columns||[]).map(c=>[c.id,c.label]),'选择字段')}
function render(){
 $('name').value=model.name
 $('sources').replaceChildren()
 for(const id of model.sources){
  const s=sourceData.get(id),r=el('div');r.className='source-row';r.append(el('span',s?.error?'来源不可用：'+id:s?.taskName+' · '+s?.count+' 条'),btn('移除来源',()=>{model.sources=model.sources.filter(x=>x!==id);sourceData.delete(id);change()}));$('sources').append(r)
 }
 options($('source'),[...sourceData.values()].filter(s=>!s.error).map(s=>[s.id,s.taskName+' · '+s.id.slice(0,8)]),'选择来源')
 if(!$('source').value&&$('source').options.length>1)$('source').selectedIndex=1
 renderFields();$('nodes').replaceChildren()
 const nodeLabel=n=>n.text+' · '+n.taskId.slice(0,8)
 for(const n of model.nodes){
  const row=el('div');row.className='node-row';row.dataset.key=n.key;row.append(el('strong',n.text+' · '+n.column+' (#'+n.occurrence+') · '+n.taskId.slice(0,8)))
  const name=el('input');name.value=n.text;name.maxLength=160;name.setAttribute('aria-label','字段显示名称');name.onchange=()=>{n.text=name.value;change()}
  const group=el('input');group.value=n.group;group.maxLength=160;group.placeholder='合并组（可空）';group.setAttribute('aria-label','合并组');group.onchange=()=>{n.group=group.value;change()}
  row.append(name,group,btn('正则规则 ('+n.regs.length+')',()=>{regexKey=n.key;$('regexText').value=JSON.stringify(n.regs,null,2);$('regexError').textContent='';$('regexDialog').showModal()}),btn('绑定到当前字段',()=>{try{Object.assign(n,selectedField());change()}catch(e){status(e.message,true)}}),btn('删除字段',()=>{model.nodes=model.nodes.filter(x=>x!==n);model.links=model.links.filter(l=>l.from!==n.key&&l.to!==n.key);change()}))
  $('nodes').append(row)
 }
 const nodeOptions=model.nodes.map(n=>[n.key,nodeLabel(n)])
 options($('from'),nodeOptions,'起点字段');options($('to'),nodeOptions,'终点字段')
 $('links').replaceChildren()
 for(const l of model.links){
  const row=el('div');row.className='link-row';row.append(el('span',(model.nodes.find(n=>n.key===l.from)?.text||'?')+' → '+l.text+' → '+(model.nodes.find(n=>n.key===l.to)?.text||'?')),btn('删除关系',()=>{model.links=model.links.filter(x=>x!==l);change()}));$('links').append(row)
 }
 buttons()
}
function svg(tag,attrs={},text){const n=document.createElementNS('http://www.w3.org/2000/svg',tag);for(const [k,v] of Object.entries(attrs))n.setAttribute(k,String(v));if(text!=null)n.textContent=text;return n}
function renderGraph(){
 $('graph').replaceChildren();$('edges').replaceChildren();$('detail').textContent=''
 if(!graph){$('stats').textContent='尚未生成关系图';$('page').textContent='';return}
 $('stats').textContent=graph.nodes.length+' 个节点 / '+graph.links.length+' 条关系 / '+graph.processed+' 条源记录'+(graph.skippedLongValues?' / 跳过 '+graph.skippedLongValues+' 个超长字段':'')
 $('page').textContent='第 '+(Math.floor(offset/graph.limit)+1)+' / '+Math.max(1,Math.ceil(graph.total/graph.limit))+' 页（各来源分别分页）'
 const count=graph.nodes.length,cols=Math.min(8,Math.max(2,Math.ceil(Math.sqrt(count||1)))),width=cols*180,height=Math.max(180,Math.ceil(count/cols)*90+40)
 const s=svg('svg',{width,height,viewBox:'0 0 '+width+' '+height,role:'img','aria-label':'采集数据关系图'})
 const defs=svg('defs'),arrow=svg('marker',{id:'arrow',viewBox:'0 0 10 10',refX:9,refY:5,markerWidth:6,markerHeight:6,orient:'auto-start-reverse'});arrow.append(svg('path',{d:'M0 0 L10 5 L0 10 z',fill:'#71849c'}));defs.append(arrow);s.append(defs)
 const positions=new Map(graph.nodes.map((n,i)=>[n.id,{...n,x:90+i%cols*180,y:50+Math.floor(i/cols)*90}]))
 const directedPairs=new Set(graph.links.map(l=>JSON.stringify([l.from,l.to])))
 for(const l of graph.links){
  const a=positions.get(l.from),b=positions.get(l.to),dx=b.x-a.x,dy=b.y-a.y,d=Math.hypot(dx,dy)||1
  // Intersect the actual node rectangle rather than drawing arrowheads
  // inside it. Draw reverse edges on opposite sides for readability.
  const scale=Math.min(70/Math.max(1e-9,Math.abs(dx)),19/Math.max(1e-9,Math.abs(dy)))
  const ax=a.x+dx*scale,ay=a.y+dy*scale,bx=b.x-dx*scale,by=b.y-dy*scale
  const reverse=directedPairs.has(JSON.stringify([l.to,l.from]))
  const bend=reverse?22:0,cx=(ax+bx)/2-dy/d*bend,cy=(ay+by)/2+dx/d*bend
  s.append(svg('path',{d:'M'+ax+' '+ay+' Q'+cx+' '+cy+' '+bx+' '+by,fill:'none',stroke:'#71849c','stroke-width':Math.min(4,1+Math.log2(l.count)),'marker-end':'url(#arrow)'}),svg('text',{x:(ax+bx+2*cx)/4,y:(ay+by+2*cy)/4-4,'text-anchor':'middle',class:'edge-label'},l.text.slice(0,14)+(l.count>1?' ×'+l.count:'')))
  const tr=el('tr');tr.append(el('td',a.text),el('td',l.text),el('td',b.text),el('td',l.count));$('edges').append(tr)
 }
 for(const n of positions.values()){
  const g=svg('g',{transform:'translate('+n.x+' '+n.y+')',tabindex:0,role:'button','aria-label':n.text})
  const tint=n.group?'#dceafe':'#fff'
  g.append(svg('title',{},n.text+' · '+n.field+' · '+n.count+' 次'),svg('rect',{x:-70,y:-19,width:140,height:38,rx:9,fill:tint,stroke:'#7c94b6'}),svg('text',{x:0,y:-1,'text-anchor':'middle',class:'node-label'},n.text.length>12?n.text.slice(0,12)+'…':n.text),svg('text',{x:0,y:13,'text-anchor':'middle',fill:'#64748b'},n.count+' 次'))
  const detail=()=>{$('detail').textContent=n.text+' · 字段 '+n.field+' · 合并组 '+(n.group||'无')+' · 出现 '+n.count+' 次'}
  g.addEventListener('click',detail);g.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();detail()}});s.append(g)
 }
 $('graph').append(s)
}
async function generate(next){model.name=$('name').value;const r=await native({type:'analysisGraph',model:normalizeModel(model),offset:next,limit:Number($('pageSize').value)});graph=r.graph;offset=next;renderGraph();status('关系图已生成')}
function download(value,name){const url=URL.createObjectURL(new Blob([JSON.stringify(value,null,2)],{type:'application/json'})),a=el('a');a.href=url;a.download=name;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),2000)}
$('name').oninput=()=>{model.name=$('name').value;dirty=true}
$('models').onchange=buttons
$('source').onchange=renderFields
$('refresh').onclick=()=>action(history)
$('historyPrev').onclick=()=>action(async()=>{historyOffset=Math.max(0,historyOffset-50);await history()})
$('historyNext').onclick=()=>action(async()=>{historyOffset+=50;await history()})
$('modelPrev').onclick=()=>action(async()=>{modelOffset=Math.max(0,modelOffset-50);await modelList()})
$('modelNext').onclick=()=>action(async()=>{modelOffset+=50;await modelList()})
$('addSource').onclick=()=>action(async()=>{const id=$('history').value;if(!id)throw Error('请选择历史采集结果');if(model.sources.includes(id))throw Error('已添加此来源');if(model.sources.length>=4)throw Error('最多四个来源');const s=await native({type:'analysisColumns',id});model.sources.push(id);sourceData.set(id,s);change();$('source').value=id;renderFields();status('已添加来源')})
$('addNode').onclick=()=>action(async()=>{if(model.nodes.length>=24)throw Error('最多24个字段节点');model.nodes.push({key:crypto.randomUUID(),...selectedField(),group:'',regs:[]});change()})
$('addLink').onclick=()=>action(async()=>{const l={from:$('from').value,to:$('to').value,text:$('relation').value||'关系'};normalizeModel({...model,links:[...model.links,l]});model.links.push(l);change()})
$('new').onclick=()=>action(async()=>{if(!discard())return;model=blank();saved=null;revision=null;sourceData.clear();invalidate();dirty=false;render();status('已新建模板')})
$('load').onclick=()=>action(async()=>{if(!discard())return;const r=await native({type:'analysisLoad',id:$('models').value});model=normalizeModel(r.item);saved=r.item.id;revision=r.revision;await loadSources();invalidate();dirty=false;render();status('已打开模板')})
$('save').onclick=()=>action(async()=>{model.name=$('name').value;const r=await native({type:'analysisSave',id:saved,revision,model:normalizeModel(model)});saved=r.item.id;revision=r.revision;model=normalizeModel(r.item);dirty=false;modelOffset=0;await modelList();render();status('已保存分析模板')})
$('delete').onclick=()=>action(async()=>{if(!saved||!confirm('删除当前分析模板？不会删除采集数据。'))return;await native({type:'analysisDelete',id:saved,revision});model=blank();saved=null;revision=null;sourceData.clear();invalidate();dirty=false;modelOffset=0;await modelList();render();status('已删除分析模板')})
$('exportModel').onclick=()=>action(async()=>download(normalizeModel(model),'yunmi-analysis.json'))
$('importModel').onchange=()=>action(async()=>{const f=$('importModel').files?.[0];try{if(!f||!discard())return;if(f.size>128*1024)throw Error('模板文件过大');model=normalizeModel(JSON.parse(await f.text()));saved=null;revision=null;await loadSources();invalidate();render();status('已导入模板；旧版云端字段须重新绑定本地来源')}finally{$('importModel').value=''}})
$('regexCancel').onclick=()=>$('regexDialog').close()
$('regexSave').onclick=()=>{try{const n=model.nodes.find(n=>n.key===regexKey),regs=JSON.parse($('regexText').value);const normalized=normalizeModel({...model,nodes:model.nodes.map(x=>x===n?{...x,regs}:x)});n.regs=normalized.nodes.find(x=>x.key===n.key).regs;$('regexDialog').close();change()}catch(e){$('regexError').textContent=e.message}}
$('pageSize').onchange=()=>{graph=null;offset=0;renderGraph();buttons()}
$('generate').onclick=()=>action(()=>generate(0))
$('prev').onclick=()=>action(()=>generate(Math.max(0,offset-graph.limit)))
$('next').onclick=()=>action(()=>generate(offset+graph.limit))
$('exportGraph').onclick=()=>{if(graph)download(graph,'yunmi-relations.json')}
action(async()=>{await modelList();await history();const id=new URLSearchParams(location.search).get('id');if(id){const s=await native({type:'analysisColumns',id});model.sources.push(id);sourceData.set(id,s);dirty=true}render();status('请选择数据来源和字段')})
