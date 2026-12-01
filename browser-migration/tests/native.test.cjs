const test=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs/promises')
const path=require('node:path')
const os=require('node:os')
const {spawn}=require('node:child_process')
const http=require('node:http')
const {makeTask}=require('../extension/task-builder.js')
const origin='chrome-extension://'+'a'.repeat(32)+'/'
function send(root,msg,caller=origin){
    return new Promise((resolve,reject)=>{
        const p=spawn(process.execPath,[path.join(__dirname,'../native/host.cjs'),caller],{env:{...process.env,YUNMI_NATIVE_DATA:root,YUNMI_NATIVE_CHANNEL:''}})
        let buffer=Buffer.alloc(0),messages=[],err=''
        const timer=setTimeout(()=>{p.kill();reject(new Error('native test timeout'))},45000)
        p.stdout.on('data',chunk=>{
            buffer=Buffer.concat([buffer,chunk])
            while(buffer.length>=4){
                const n=buffer.readUInt32LE(0)
                if(buffer.length<n+4)break
                messages.push(JSON.parse(buffer.subarray(4,n+4).toString('utf8')))
                buffer=buffer.subarray(n+4)
            }
        });p.stderr.on('data',d=>err+=d)
        p.on('error',e=>{clearTimeout(timer);reject(e)})
        p.on('close',code=>{clearTimeout(timer);try{
            assert.equal(code,0,err)
            const result=messages.filter(m=>m.type!=='progress').at(-1)
            assert.ok(result,err||'native host returned no final message')
            resolve(result)
        }catch(e){reject(e)}})
        const body=Buffer.from(JSON.stringify(msg)),len=Buffer.alloc(4);len.writeUInt32LE(body.length)
        p.stdin.write(len.subarray(0,2));p.stdin.write(len.subarray(2));p.stdin.write(body)
    })
}
test('selection generates legacy task without dropping mixed or ambiguous fields',()=>{
    const s={useLoop:true,loopXPath:'//article',relXPaths:['/h2'],absXPaths:[]}
    assert.equal(makeTask('https://example.com',s).step.steps[0].steps[0].nodeName,'LoopAction')
    assert.throws(()=>makeTask('file:///etc/passwd',s))
    assert.throws(()=>makeTask('https://example.com',{...s,absXPaths:['//p']}))
    assert.throws(()=>makeTask('https://example.com',{...s,relXPaths:['//h2']}))
})
test('native protocol: authorize, save, list, load, run actual browser, persist result',async()=>{
    const root=await fs.mkdtemp(path.join(os.tmpdir(),'yunmi-native-'))
    const server=http.createServer((req,res)=>{res.setHeader('Content-Type','text/html');res.end('<article><h2>Alpha</h2></article><article><h2>Beta</h2></article>')})
    await new Promise(r=>server.listen(0,'127.0.0.1',r))
    try{
        await fs.writeFile(path.join(root,'origin.json'),JSON.stringify({origin}))
        assert.equal((await send(root,{type:'ping'},'bad')).error,'ORIGIN_NOT_ALLOWED')
        assert.equal((await send(root,{type:'ping'})).ok,true)
        assert.equal((await send(root,{type:'unknown'})).error,'UNKNOWN_COMMAND')
        assert.equal((await send(root,{type:'load',id:'../test'})).error,'INVALID_ID')
        const result=await send(root,{type:'save',url:'http://127.0.0.1:'+server.address().port,name:'fixture',selection:{useLoop:true,loopXPath:'//article',relXPaths:['/h2'],absXPaths:[]}})
        assert.equal(result.ok,true,JSON.stringify(result))
        assert.equal((await send(root,{type:'list'})).tasks[0].id,result.id)
        assert.equal((await send(root,{type:'load',id:result.id})).task.steps[0].nodeName,'NavigateAction')
        const saved=await send(root,{type:'saveWorkflow',id:result.id,name:'Edited fixture',task:result.task})
        assert.equal(saved.ok,true,JSON.stringify(saved))
        assert.equal((await send(root,{type:'load',id:result.id})).name,'Edited fixture')
        assert.equal((await send(root,{type:'saveWorkflow',task:{steps:[{key:'a',nodeName:'Unknown'}]}})).error,'INVALID_NODE')
        const run=await send(root,{type:'run',id:result.id})
        assert.equal(run.ok,true,JSON.stringify(run));assert.equal(run.count,2)
        assert.deepEqual(run.preview.map(row=>row[0].value),['Alpha','Beta'])
        assert.equal((await send(root,{type:'result',id:run.resultId})).count,2)
        const page=await send(root,{type:'resultPage',id:run.resultId,offset:1,limit:1})
        assert.equal(page.rows.length,1)
        assert.equal(page.rows[0][0].value,'Beta')
        const chunk=await send(root,{type:'resultChunk',id:run.resultId,offset:0,chunkSize:1024})
        assert.equal(Buffer.from(chunk.chunk,'base64').toString('utf8').includes('Alpha'),true)
        assert.equal(chunk.nextOffset>0,true)
        const persisted=JSON.parse(await fs.readFile(path.join(root,run.resultId+'-result.json'),'utf8'))
        assert.equal(persisted.rows.length,2)
    }finally{await new Promise(r=>server.close(r));await fs.rm(root,{recursive:true,force:true})}
})
