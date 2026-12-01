// Field keys identify columns; duplicate keys retain their occurrence order.
function identity(field){
 return String(field.key??field.name??'未命名字段')
}
function indexRow(row){
 const index=new Map()
 row.forEach((field,i)=>{
  const key=identity(field)
  if(!index.has(key))index.set(key,[])
  index.get(key).push(i)
 })
 return index
}
function columns(rows){
 const map=new Map()
 for(const row of rows){
  const seen=new Map()
  for(const field of row){
   const key=identity(field),occurrence=(seen.get(key)||0)+1
   seen.set(key,occurrence)
   const id=JSON.stringify([key,occurrence])
   if(!map.has(id)){
    const label=String(field.name||field.key||'未命名字段')+(occurrence>1?' ('+occurrence+')':'')
    map.set(id,{id,key,occurrence,label})
   }
  }
 }
 return [...map.values()]
}
function fieldIndex(row,column,index){
 if(index)return index.get(column.key)?.[column.occurrence-1]??-1
 let count=0
 return row.findIndex(f=>identity(f)===column.key&&++count===column.occurrence)
}
function cell(row,column,index){
 const i=fieldIndex(row,column,index)
 return i<0?'':String(row[i].value??'')
}
function filterRows(rows,cols,query='',field=''){
 const q=query.trim().toLocaleLowerCase()
 const selected=field?cols.filter(c=>c.id===field):cols
 const matches=[]
 rows.forEach((row,index)=>{
  if(!q){matches.push({row,index});return}
  // A single-column query can stop at its matching field; multi-column
  // queries share one index instead of scanning the row for each column.
  const lookup=selected.length>1?indexRow(row):undefined
  if(selected.some(c=>cell(row,c,lookup).toLocaleLowerCase().includes(q)))matches.push({row,index})
 })
 return matches
}
// The data manager replaces rows after every mutation. Cache only the latest
// filter for that immutable snapshot; never reuse it for a different dataset.
function createFilter(){
 let last=null
 return (rows,cols,query='',field='')=>{
  if(last&&last.rows===rows&&last.cols===cols&&last.query===query&&last.field===field)return last.result
  const result=filterRows(rows,cols,query,field)
  last={rows,cols,query,field,result}
  return result
 }
}
function matrix(rows,cols){
 return [cols.map(c=>c.label),...rows.map(row=>{
  const index=indexRow(row)
  return cols.map(c=>cell(row,c,index))
 })]
}
function csv(rows,cols){
 // Prevent spreadsheet formula interpretation while retaining raw data in JSON/XLSX.
 const quote=v=>{
  let s=String(v??'')
  if(/^[\s\uFEFF]*[=+@-]/.test(s)||/^[\t\r\n]/.test(s))s="'"+s
  return '"'+s.replace(/"/g,'""')+'"'
 }
 return '\uFEFF'+matrix(rows,cols).map(row=>row.map(quote).join(',')).join('\r\n')
}
module.exports={columns,indexRow,fieldIndex,cell,filterRows,createFilter,matrix,csv}
