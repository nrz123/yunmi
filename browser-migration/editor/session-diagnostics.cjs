// Counts only, never return cookie names, values, URL query strings or tokens.
// Called only after an explicit current-page session addition returned zero.
async function diagnoseEmptySession(api,{tabId,url,storeId,permissions,build,manifest}){
 const result={build,manifest,host:new URL(url).hostname,permissions,ordinaryCookieCount:0,documentVisibleCount:null,partitionedCount:null}
 try{
  const [frame]=await api.scripting.executeScript({target:{tabId,frameIds:[0]},func:()=>{
   try{return document.cookie.split(';').filter(x=>x.trim()).length}catch{return null}
  }})
  if(Number.isInteger(frame?.result))result.documentVisibleCount=frame.result
 }catch{}
 // Ask only about the actual top-level document partition, never enumerate
 // other partitions. Counts are diagnostic only; replay is not implemented.
 try{
  if(typeof api.cookies.getPartitionKey==='function'){
   const response=await api.cookies.getPartitionKey({tabId,frameId:0})
   const partitionKey=response?.partitionKey||response
   if(typeof partitionKey?.topLevelSite==='string'&&partitionKey.hasCrossSiteAncestor!==true){
    const rows=await api.cookies.getAll({url,storeId,partitionKey})
    result.partitionedCount=rows.filter(c=>c.partitionKey).length
   }
  }
 }catch{}
 return result
}
module.exports={diagnoseEmptySession}
