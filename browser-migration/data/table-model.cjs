// Stable table schema: field key identifies a column, name is presentation only.
function identity(field){return String(field.key??field.name??'未命名字段')}
function columns(rows){
 const map=new Map()
 for(const row of rows){const seen=new Map();for(const field of row){
  const key=identity(field),occurrence=(seen.get(key)||0)+1;seen.set(key,occurrence)
  const id=JSON.stringify([key,occurrence])
  if(!map.has(id))map.set(id,{id,key,occurrence,label:String(field.name||field.key||'未命名字段')+(occurrence>1?' ('+occurrence+')':'')})
 }}
 return [...map.values()]
}
function fieldIndex(row,column){
 let count=0
 return row.findIndex(f=>identity(f)===column.key&&++count===column.occurrence)
}
function cell(row,column){const i=fieldIndex(row,column);return i<0?'':String(row[i].value??'')}
function filterRows(rows,cols,query='',field=''){
 const q=query.trim().toLocaleLowerCase(),selected=field?cols.filter(c=>c.id===field):cols
 return rows.map((row,index)=>({row,index})).filter(({row})=>!q||selected.some(c=>cell(row,c).toLocaleLowerCase().includes(q)))
}
function matrix(rows,cols){return [cols.map(c=>c.label),...rows.map(row=>cols.map(c=>cell(row,c)))]}
function csv(rows,cols){
 // Prevent spreadsheet formula interpretation while retaining raw data in JSON/XLSX.
 const quote=v=>{let s=String(v??'');if(/^[\s\uFEFF]*[=+@-]/.test(s)||/^[\t\r\n]/.test(s))s="'"+s;return '"'+s.replace(/"/g,'""')+'"'}
 return '\uFEFF'+matrix(rows,cols).map(row=>row.map(quote).join(',')).join('\r\n')
}
module.exports={columns,fieldIndex,cell,filterRows,matrix,csv}
