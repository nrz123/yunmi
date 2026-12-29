import {mediaMessage} from '../media-message.cjs'
import {openPageEditor} from './PageEditor.jsx'
import {combinedHistory,distinctHistoryRows} from './history.cjs'
import {showMedia} from './preview.js'
import nativeClient from '../extension/native-client.js'
import {columns,indexRow,fieldIndex,createFilter,matrix,csv} from './table-model.cjs'
import {readResultBytes} from './result-reader.cjs'
import ExcelJS from 'exceljs'
const native=m=>nativeClient.request(m)
const taskId=new URLSearchParams(location.search).get('task')
const $=id=>document.getElementById(id)
const state={result:null,revision:null,cols:[],selected:new Set(),page:0,historyOffset:0,historyTotal:0,busy:false}
const size=25,historySize=30
function status(message,error=false){$('status').textContent=message;$('status').classList.toggle('error',error)}
function el(tag,text){const node=document.createElement(tag);if(text!=null)node.textContent=String(text);return node}
function button(text,fn){const b=el('button',text);b.type='button';b.onclick=fn;return b}
const emptyRows=[],filter=createFilter()
function filtered(){return filter(state.result?.rows||emptyRows,state.cols,$('search').value,$('field').value)}
function updateButtons(){
 const has=!!state.result,combined=!!state.result?.batches
 for(const input of document.querySelectorAll('#tbody input,#tbody button,#editSave'))input.disabled=state.busy
 for(const id of ['refresh','csv','xlsx','json','delete','deleteResult','prev','next','selectPage','search','field','scope'])$(id).disabled=state.busy||!has
 $('combine').disabled=state.busy||!state.result?.taskId
 $('combine').textContent=combined?'返回单次采集结果':'合并查看同一任务'
 $('distinct').hidden=!combined
 $('distinct').disabled=state.busy||!combined
 $('distinct').textContent=state.allRows?'恢复全部批次行':'隐藏重复行'
 $('delete').disabled=state.busy||combined||!state.selected.size
 if(combined)for(const id of ['deleteResult','selectPage'])$(id).disabled=true
 $('webTemplate').disabled=state.busy||!has||!state.cols.length
 $('analyze').disabled=state.busy||!has||combined
 $('openMedia').disabled=state.busy||!has||!state.hasMedia||combined
 $('historyPrev').disabled=state.busy||state.historyOffset===0
 $('historyNext').disabled=state.busy||state.historyOffset+historySize>=state.historyTotal
 $('reload').disabled=state.busy
 $('history').disabled=state.busy
}
async function action(fn){if(state.busy)return;state.busy=true;updateButtons();try{await fn()}catch(e){status(e.message==='RESULT_CHANGED'?'数据已被其他窗口修改，请刷新后重试':e.message==='RESULT_BUSY'?'数据文件正在编辑，请稍后刷新重试':e.message==='RESULT_NOT_FOUND'?'此采集结果已不存在，请刷新历史记录':e.message||String(e),true)}finally{state.busy=false;updateButtons();updatePagination()}}
async function history(){
 const r=await native({type:'listResults',offset:state.historyOffset,limit:historySize,...(taskId?{taskId}:{})})
 state.historyTotal=r.total
 const select=$('history');select.replaceChildren(new Option('选择历史采集结果',''))
 for(const item of r.results){
  const label=item.error?'无法读取 · '+item.id: item.taskName+(item.partial?' · 未完成':'')+' · '+item.count+' 条 · '+new Date(item.createdAt).toLocaleString()
  const option=new Option(label,item.id);option.disabled=!!item.error;select.add(option)
 }
 if(state.result&&Array.from(select.options).some(o=>o.value===state.result.id))select.value=state.result.id
 $('historyCount').textContent='历史结果 '+r.total+' 次'
}
function setResultId(id){
 const url=new URL(location.href)
 if(id)url.searchParams.set('id',id)
 else url.searchParams.delete('id')
 window.history.replaceState(null,'',url.href)
}
function clearResult(){
 setResultId(null)
 state.allRows=null;state.result=null;state.revision=null;state.hasMedia=false;state.cols=[];state.selected.clear();state.page=0;editing=null
 $('search').value='';$('field').replaceChildren(new Option('所有字段',''));$('history').value=''
 $('resultInfo').textContent='尚未选择结果';$('media').textContent=''
 render()
}
async function load(id){
 status('正在读取完整采集结果…')
 const raw=await readResultBytes(native,id)
 const r=JSON.parse(new TextDecoder().decode(raw))
 if(r.id!==id||!Array.isArray(r.rows)||r.rows.some(row=>!Array.isArray(row)))throw Error('采集结果格式错误')
 const hash=await crypto.subtle.digest('SHA-256',raw)
 state.revision=Array.from(new Uint8Array(hash),x=>x.toString(16).padStart(2,'0')).join('')
 display(r)
 setResultId(id)
 if(Array.from($('history').options).some(o=>o.value===id))$('history').value=id
 status(r.partial?'未完成的采集快照，重跑可能产生重复记录':'已读取 '+r.rows.length+' 条完整数据')
}
function display(r){
 state.allRows=null;state.result=r;state.hasMedia=r.rows.some(row=>row.some(f=>f.asset));state.cols=columns(r.rows);state.selected.clear();state.page=0
 $('search').value='';$('field').replaceChildren(new Option('所有字段',''))
 for(const c of state.cols)$('field').add(new Option(c.label,c.id))
 $('resultInfo').textContent=(r.taskName||'采集结果')+(r.partial?' · 未完成':'')+' · '+r.rows.length+' 条 · '+
  (r.batches ? r.batches.length+' 个批次（只读）' : new Date(r.createdAt).toLocaleString()+' · '+r.id)
 $('media').textContent=r.downloadDir?'媒体目录：'+r.downloadDir:''
 render()
}
async function combine(){
 const current=state.result
 const merged=await combinedHistory(native,current.taskId,(_,count)=>status('正在合并，已读取 '+count+' 条数据'))
 state.singleId=current.id||state.singleId
 state.revision=null
 $('history').value=''
 display(merged)
 status('已合并 '+merged.batches.length+' 个批次，可搜索和导出。编辑、删除、分析或预览媒体请返回单次结果。')
}
function updatePagination(){
 const rows=filtered(),pages=Math.max(1,Math.ceil(rows.length/size))
 $('prev').disabled=state.busy||!state.result||state.page===0
 $('next').disabled=state.busy||!state.result||state.page>=pages-1
}
function render(){
 const rows=filtered(),pages=Math.max(1,Math.ceil(rows.length/size))
 state.page=Math.max(0,Math.min(state.page,pages-1))
 const visible=rows.slice(state.page*size,(state.page+1)*size)
 $('stats').textContent='全部 '+(state.result?.rows.length||0)+' 条 / 匹配 '+rows.length+' 条 / 已选 '+state.selected.size+' 条'
 $('page').textContent='第 '+(state.page+1)+' / '+pages+' 页'
 const head=el('tr');head.append(el('th','选择'),el('th','序号'));for(const c of state.cols)head.append(el('th',c.label))
 $('thead').replaceChildren(head);$('tbody').replaceChildren()
 for(const {row,index} of visible){
  const tr=el('tr'),td=el('td'),check=el('input');check.type='checkbox';check.hidden=!!state.result.batches;check.checked=state.selected.has(index);check.setAttribute('aria-label','选择第 '+(index+1)+' 行')
  check.onchange=()=>{check.checked?state.selected.add(index):state.selected.delete(index);render()}
  td.append(check);tr.append(td,el('td',index+1))
  const lookup=indexRow(row)
  for(const col of state.cols){
   const f=fieldIndex(row,col,lookup),value=f<0?'':String(row[f].value??''),cellTd=el('td')
   const text=el('div',value||'');text.className='cell';text.title=value.slice(0,1000);cellTd.append(text)
   if(f>=0&&row[f].asset){cellTd.append(el('small','已保存媒体'+(row[f].mediaMethod==='mse'?' · MSE 合并':'')+(row[f].mediaBytes?' · '+Math.round(row[f].mediaBytes/1024)+' KB':'')))}
   if(f>=0&&row[f].asset&&!state.result.batches&&/\.(png|gif|jpe?g|webp|mp4|webm|mov|ogv|mp3|m4a|ogg|wav)$/i.test(value)){
    const preview=button('预览媒体',()=>action(async()=>{
     status('正在读取本地媒体…')
     await showMedia(state.result.id,index,f,value)
     status('已读取本地媒体')
    }))
    preview.className='cell-edit';cellTd.append(preview)
   }
   if(f>=0&&row[f].mediaError){const error=el('small','媒体保存失败：'+mediaMessage(row[f].mediaError));error.className='error';cellTd.append(error)}
   if(f>=0&&!state.result.batches){const edit=button('编辑',()=>openEdit(index,f,col.label));edit.className='cell-edit';edit.setAttribute('aria-label','编辑第 '+(index+1)+' 行 '+col.label);cellTd.append(edit)}
   tr.append(cellTd)
  }
  $('tbody').append(tr)
 }
 $('empty').hidden=visible.length>0
 updateButtons();updatePagination()
}
let editing=null
function openEdit(row,field,label){
 if(state.busy)return
 editing={row,field};$('editLabel').textContent='第 '+(row+1)+' 行 · '+label
 $('editValue').value=String(state.result.rows[row][field].value??'')
 $('editDialog').showModal()
}
async function mutate(operation,args){
 const r=await native({type:'editResult',id:state.result.id,revision:state.revision,operation,...args})
 const id=state.result.id
 await load(id);await history();status('已保存修改，当前 '+r.count+' 条数据')
}
function download(blob,name){const url=URL.createObjectURL(blob),a=el('a');a.href=url;a.download=name;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),2000)}
function exportRows(){return $('scope').value==='filtered'?filtered().map(x=>x.row):state.result.rows}
function filename(ext){return 'yunmi-'+(state.result.id||state.result.taskId+'-history')+'.'+ext}
$('webTemplate').onclick=()=>{
 const rows=exportRows()
 if(!rows.length)return status('没有可生成网页的数据，请调整筛选条件',true)
 openPageEditor({rows,cols:state.cols,name:state.result.taskName,download})
}
$('analyze').onclick=()=>{if(state.result)chrome.tabs.create({url:chrome.runtime.getURL('analysis.html')+'?id='+encodeURIComponent(state.result.id)}).catch(e=>status(e.message,true))}
$('reload').onclick=()=>action(history)
$('historyPrev').onclick=()=>action(async()=>{state.historyOffset=Math.max(0,state.historyOffset-historySize);await history()})
$('historyNext').onclick=()=>action(async()=>{state.historyOffset+=historySize;await history()})
$('history').onchange=()=>action(async()=>{
 const id=$('history').value
 if(!id){clearResult();status('请选择历史采集结果');return}
 try{await load(id)}
 catch(error){
  $('history').value=state.result?.id||''
  throw error
 }
})
$('combine').onclick=()=>action(()=>state.result.batches?load(state.singleId):combine())
$('distinct').onclick=()=>action(async()=>{
 const result=state.result
 if(!result?.batches)return
 if(state.allRows){
  result.rows=state.allRows
  state.allRows=null
  status('已恢复全部 '+result.rows.length+' 条记录')
 }else{
  const distinct=distinctHistoryRows(result.rows)
  state.allRows=result.rows
  result.rows=distinct
  status('已隐藏 '+(state.allRows.length-distinct.length)+' 条重复记录，保留最近批次。导出和网页模板使用去重后的数据，原始结果不变。')
 }
 state.page=0
 render()
})
$('refresh').onclick=()=>action(()=>state.result.batches?combine():load(state.result.id))
$('search').oninput=$('field').onchange=()=>{state.page=0;state.selected.clear();render()}
$('prev').onclick=()=>{state.page--;render()}
$('next').onclick=()=>{state.page++;render()}
$('selectPage').onclick=()=>{const visible=filtered().slice(state.page*size,(state.page+1)*size);const all=visible.every(x=>state.selected.has(x.index));for(const x of visible)all?state.selected.delete(x.index):state.selected.add(x.index);render()}
$('openMedia').onclick=()=>action(async()=>{if(!state.result)return;await native({type:'openMediaFolder',id:state.result.id});status('已请求打开媒体文件夹')})
$('deleteResult').onclick=()=>action(async()=>{
 if(!state.result)return
 const {id,rows,taskName,createdAt}=state.result
 const label=taskName||'采集结果'
 if(!confirm('永久删除「'+label+'」本次采集的全部 '+rows.length+' 条数据（'+new Date(createdAt).toLocaleString()+'）？此操作不受搜索筛选影响，且无法撤销。采集任务、其他批次及图片视频文件将保留。建议先导出备份。'))return
 const r=await native({type:'deleteResult',id,revision:state.revision})
 if(r.deleted!==true||r.resultId!==id)throw Error('本地服务未确认删除')
 clearResult()
 state.historyOffset=0
 await history()
 status('已删除整次采集结果'+(state.historyTotal?'，请选择其他历史结果':'，暂无历史采集结果'))
})
$('delete').onclick=()=>action(async()=>{const indices=[...state.selected];if(indices.length&&confirm('永久删除选中的 '+indices.length+' 条记录？建议先导出备份。媒体文件不会删除。'))await mutate('deleteRows',{indices})})
$('editCancel').onclick=()=>$('editDialog').close()
$('editSave').onclick=()=>action(async()=>{if(!editing)return;await mutate('edit',{...editing,value:$('editValue').value});$('editDialog').close();editing=null})
$('csv').onclick=()=>action(async()=>{download(new Blob([csv(exportRows(),state.cols)],{type:'text/csv;charset=utf-8'}),filename('csv'));status('已生成 CSV 导出文件')})
$('json').onclick=()=>action(async()=>{const rows=exportRows();download(new Blob([JSON.stringify({...state.result,rows,assetCount:rows.reduce((n,row)=>n+row.filter(f=>f.asset).length,0)},null,2)],{type:'application/json'}),filename('json'));status('已生成 JSON 导出文件')})
$('xlsx').onclick=()=>action(async()=>{
 const workbook=new ExcelJS.Workbook(),sheet=workbook.addWorksheet('采集数据')
 const data=matrix(exportRows(),state.cols)
 if(state.cols.length>16384||data.length>1048576||data.some(row=>row.some(v=>v.length>32767)))throw Error('数据超出 Excel 单元格或工作表限制，请导出 JSON/CSV')
 sheet.addRows(data)
 if(state.cols.length){sheet.getRow(1).font={bold:true};sheet.views=[{state:'frozen',ySplit:1}];sheet.autoFilter={from:{row:1,column:1},to:{row:1,column:state.cols.length}};sheet.columns.forEach(c=>c.width=26)}
 const bytes=await workbook.xlsx.writeBuffer()
 download(new Blob([bytes],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}),filename('xlsx'));status('已生成 Excel 导出文件')
})
action(async()=>{await history();const id=new URLSearchParams(location.search).get('id')||$('history').options[1]?.value;if(id)await load(id);else status('暂无历史采集结果，请先运行采集任务')})
