const MAX_BYTES=22*1024*1024
const CHUNK_BYTES=180*1024

// Shared bounded, revision-checked result transport for both data manager
// and editor export. A failed transfer never yields a partial file.
async function readResultBytes(native,id){
 let offset=0,revision=null,total=null,output=null
 while(true){
  const page=await native({type:'resultChunk',id,offset,chunkSize:CHUNK_BYTES,...(revision?{revision}:{})})
  if(page.resultId!==id||typeof page.revision!=='string'||!page.revision)throw Error('结果文件读取异常')
  if(revision!==null&&(page.revision!==revision||page.totalBytes!==total))throw Error('RESULT_CHANGED')
  if(!Number.isSafeInteger(page.totalBytes)||page.totalBytes<0||page.totalBytes>MAX_BYTES)throw Error('结果文件读取异常')
  if(output===null){
   revision=page.revision
   total=page.totalBytes
   output=new Uint8Array(total)
  }
  if(typeof page.chunk!=='string'||page.chunk.length>Math.ceil(CHUNK_BYTES/3)*4)throw Error('结果文件读取异常')
  const bytes=Uint8Array.from(atob(page.chunk),c=>c.charCodeAt(0))
  const next=offset+bytes.length
  if(page.offset!==offset||page.nextOffset!==next||next>total||page.done!==(next===total)||(!page.done&&!bytes.length))throw Error('结果文件读取异常')
  output.set(bytes,offset)
  offset=next
  if(page.done)return output
 }
}
module.exports={readResultBytes}
