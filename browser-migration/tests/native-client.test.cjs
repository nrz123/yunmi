const test=require('node:test')
const assert=require('node:assert/strict')
const {request}=require('../extension/native-client.js')
function mock(){
 const listeners=()=>{const f=[];return {addListener:cb=>f.push(cb),emit:v=>f.forEach(cb=>cb(v))}}
 const port={onMessage:listeners(),onDisconnect:listeners(),sent:[],closed:0,postMessage(m){this.sent.push(m)},disconnect(){this.closed++;this.onDisconnect.emit()}}
 return {port,runtime:{connectNative:name=>{assert.equal(name,'com.yunmi.collector');return port}}}
}
test('progress frames must not finish or disconnect a running task',async()=>{
 const {port,runtime}=mock(),progress=[]
 let resolved=false
 const promise=request({type:'run',id:'fixture'},{runtime,onProgress:p=>progress.push(p)}).then(r=>{resolved=true;return r})
 port.onMessage.emit({ok:true,type:'progress',progress:{nodeName:'NavigateAction',completed:1}})
 port.onMessage.emit({ok:true,type:'progress',progress:{nodeName:'ExtractDataAction',completed:2}})
 await Promise.resolve()
 assert.equal(resolved,false);assert.equal(port.closed,0);assert.equal(progress.length,2)
 const result={ok:true,count:2,resultId:'fixture-result',preview:[[{value:'Alpha'}],[{value:'Beta'}]]}
 port.onMessage.emit(result)
 assert.deepEqual(await promise,result);assert.equal(port.closed,1)
})
test('zero rows is a valid final result',async()=>{
 const {port,runtime}=mock(),p=request({type:'run'},{runtime})
 const r={ok:true,count:0,resultId:'empty-result',preview:[]};port.onMessage.emit(r)
 assert.deepEqual(await p,r)
})
test('malformed success cannot display undefined result fields',async()=>{
 const {port,runtime}=mock(),p=request({type:'run'},{runtime})
 port.onMessage.emit({ok:true})
 await assert.rejects(p,/结果不完整/);assert.equal(port.closed,1)
})
test('disconnect after progress is a failure, not success',async()=>{
 const {port,runtime}=mock(),p=request({type:'run'},{runtime})
 port.onMessage.emit({ok:true,type:'progress',progress:{completed:1}})
 port.onDisconnect.emit()
 await assert.rejects(p,/最终结果前断开/)
})
test('native error and cancellation remain failures',async()=>{
 const a=mock(),p=request({type:'run'},{runtime:a.runtime})
 a.port.onMessage.emit({ok:false,error:'TASK_TIMEOUT'})
 await assert.rejects(p,/TASK_TIMEOUT/)
 const b=mock(),controller=new AbortController(),q=request({type:'run'},{runtime:b.runtime,signal:controller.signal})
 controller.abort();await assert.rejects(q,/TASK_CANCELLED/);assert.equal(b.port.closed,1)
})
test('ordinary ping replies still resolve',async()=>{
 const {port,runtime}=mock(),p=request({type:'ping'},{runtime})
 port.onMessage.emit({ok:true,version:'0.4.0'})
 assert.equal((await p).version,'0.4.0')
})
test('stop on a cancellable host leaves the port open until the snapshot is written',async()=>{
 const {port,runtime}=mock(),controller=new AbortController()
 const p=request({type:'run'},{runtime,signal:controller.signal})
 port.onMessage.emit({ok:true,type:'progress',progress:{cancellable:true}})
 controller.abort()
 assert.equal(port.closed,0)
 assert.deepEqual(port.sent,[{type:'run'},{type:'cancel'}])
 port.onMessage.emit({ok:false,error:'TASK_CANCELLED'})
 await assert.rejects(p,/TASK_CANCELLED/)
 assert.equal(port.closed,1)
})

test('oversized UTF-8 workflow messages are rejected before opening a native port',async()=>{
 const {runtime}=mock()
 await assert.rejects(request({type:'saveWorkflow',task:{value:'例'.repeat(90000)}},{runtime}),/256 KiB/)
})
