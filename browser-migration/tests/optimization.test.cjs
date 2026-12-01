const test=require('node:test'),assert=require('node:assert/strict')
const {columns,indexRow,fieldIndex,cell,createFilter,filterRows,matrix}=require('../data/table-model.cjs')
const {readResultBytes}=require('../data/result-reader.cjs')
test('indexed cells match linear lookup for reordered, missing, duplicate and unusual keys',()=>{
 const rows=[[{key:'__proto__',value:0},{key:'b',value:'B'},{key:'b',value:'second'}],[{key:'b',value:'B2'},{key:'__proto__',value:false}],[{name:'名称',value:'中文'}],[]]
 const cols=columns(rows)
 for(const row of rows){
  const index=indexRow(row)
  for(const col of cols){
   assert.equal(fieldIndex(row,col,index),fieldIndex(row,col))
   assert.equal(cell(row,col,index),cell(row,col))
  }
 }
 assert.deepEqual(matrix(rows,cols),[cols.map(c=>c.label),...rows.map(row=>cols.map(c=>cell(row,c)))])
 for(const query of ['b','false','中文','', 'missing'])for(const field of ['',...cols.map(c=>c.id)]){
  const selected=field?cols.filter(c=>c.id===field):cols
  const baseline=rows.map((row,index)=>({row,index})).filter(({row})=>!query||selected.some(c=>cell(row,c).toLocaleLowerCase().includes(query)))
  assert.deepEqual(filterRows(rows,cols,query,field),baseline)
 }
 const filter=createFilter(),first=filter(rows,cols,'B')
 assert.equal(filter(rows,cols,'B'),first)
 assert.notEqual(filter(rows,cols,'中文'),first)
 assert.notEqual(filter([...rows],cols,'B'),first)
})
test('result reader reconstructs multi-chunk UTF-8 bytes and rejects inconsistent snapshots',async()=>{
 const raw=Buffer.from(JSON.stringify({id:'fixture',rows:[[{value:'中'.repeat(80000)}]]}))
 function source(mutate=()=>{}){
  let calls=0
  return async m=>{
   const chunk=raw.subarray(m.offset,m.offset+m.chunkSize),nextOffset=m.offset+chunk.length
   const response={resultId:m.id,revision:'r1',offset:m.offset,nextOffset,totalBytes:raw.length,done:nextOffset===raw.length,chunk:chunk.toString('base64')}
   mutate(response,++calls)
   return response
  }
 }
 assert.deepEqual(Buffer.from(await readResultBytes(source(),'fixture')),raw)
 await assert.rejects(readResultBytes(source((r,i)=>{if(i===2)r.revision='r2'}),'fixture'),/RESULT_CHANGED/)
 await assert.rejects(readResultBytes(source(r=>{r.done=true}),'fixture'),/结果文件读取异常/)
 await assert.rejects(readResultBytes(source(r=>{r.totalBytes=23*1024*1024}),'fixture'),/结果文件读取异常/)
 await assert.rejects(readResultBytes(source(r=>{r.resultId='other'}),'fixture'),/结果文件读取异常/)
 await assert.rejects(readResultBytes(source(r=>{r.nextOffset++}),'fixture'),/结果文件读取异常/)
})
