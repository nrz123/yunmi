const test=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs/promises')
const path=require('node:path')
const os=require('node:os')
const {spawn}=require('node:child_process')
const http=require('node:http')
const {makeTask}=require('../extension/task-builder.js')
const origin='chrome-extension://'+'a'.repeat(32)+'/'
function send(root,msg,caller=origin,stopAt){
    return new Promise((resolve,reject)=>{
        const p=spawn(process.execPath,[path.join(__dirname,'../native/host.cjs'),caller],{env:{...process.env,YUNMI_NATIVE_DATA:root,YUNMI_NATIVE_CHANNEL:''}})
        let buffer=Buffer.alloc(0),messages=[],err=''
        const timer=setTimeout(()=>{p.kill();reject(new Error('native test timeout'))},45000)
        p.stdout.on('data',chunk=>{
            buffer=Buffer.concat([buffer,chunk])
            while(buffer.length>=4){
                const n=buffer.readUInt32LE(0)
                if(buffer.length<n+4)break
                const message=JSON.parse(buffer.subarray(4,n+4).toString('utf8'))
                messages.push(message)
                if(stopAt && stopAt(message.progress)){
                    stopAt=null
                    const frame=Buffer.from(JSON.stringify({type:'cancel'}))
                    const header=Buffer.alloc(4)
                    header.writeUInt32LE(frame.length)
                    p.stdin.write(Buffer.concat([header,frame]))
                }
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
        assert.equal(typeof chunk.revision,'string')
        assert.equal((await send(root,{type:'resultChunk',id:run.resultId,offset:0,revision:'invalid'})).error,'RESULT_CHANGED')
        assert.equal((await send(root,{type:'resultChunk',id:run.resultId,offset:999999999})).error,'INVALID_OFFSET')
        const renamed=await send(root,{type:'renameTask',id:result.id,name:'Renamed fixture'})
        assert.equal(renamed.name,'Renamed fixture')
        const copied=await send(root,{type:'copyTask',id:result.id})
        assert.notEqual(copied.id,result.id)
        assert.deepEqual((await send(root,{type:'load',id:copied.id})).task,result.task)
        assert.equal((await send(root,{type:'list',query:'Renamed',limit:1})).total,2)
        assert.equal((await send(root,{type:'listResults',taskId:result.id})).total,1)
        assert.equal((await send(root,{type:'deleteTask',id:result.id})).deleted,true)
        assert.equal((await send(root,{type:'list'})).total,1)
        assert.equal((await send(root,{type:'result',id:run.resultId})).count,2)
        assert.equal((await send(root,{type:'deleteTask',id:'../bad'})).error,'INVALID_ID')
        const persisted=JSON.parse(await fs.readFile(path.join(root,run.resultId+'-result.json'),'utf8'))
        assert.equal(persisted.rows.length,2)
    }finally{await new Promise(r=>server.close(r));await fs.rm(root,{recursive:true,force:true})}
})


test('persistent dedicated profile retains normal site login across browser restarts and task runs',{timeout:90000},async()=>{
    const {ChromeAdapter}=require('../chrome-adapter.cjs')
    const {acquireProfile}=require('../native/profiles.cjs')
    const root=await fs.mkdtemp(path.join(os.tmpdir(),'yunmi-profile-'))
    const server=http.createServer((req,res)=>{
        if(req.url==='/login'){
            // Synthetic login: the local fixture issues its own normal persistent cookie.
            res.setHeader('Set-Cookie','fixture_session=authorized; Max-Age=3600; Path=/; HttpOnly; SameSite=Lax')
            res.end('<script>localStorage.setItem("fixture","stored")</script><h1>Login complete</h1>')
        }else{
            res.end('<h1>'+(/(?:^|; )fixture_session=authorized(?:;|$)/.test(req.headers.cookie||'')?'Signed in':'Anonymous')+'</h1>')
        }
    })
    await new Promise(r=>server.listen(0,'127.0.0.1',r))
    const url='http://127.0.0.1:'+server.address().port
    const adapter=new ChromeAdapter()
    let lease=null
    try{
        await fs.writeFile(path.join(root,'origin.json'),JSON.stringify({origin}))
        const created=await send(root,{type:'profileCreate',name:'Fixture profile'})
        assert.equal(created.ok,true,JSON.stringify(created))
        const id=created.profile.id
        assert.equal((await send(root,{type:'profileList'})).profiles[0].id,id)
        assert.equal((await send(root,{type:'profileOpen',id:'../bad',url})).error,'INVALID_PROFILE_ID')
        lease=await acquireProfile(root,id)
        await assert.rejects(acquireProfile(root,id),/正在使用/)
        assert.equal((await send(root,{type:'profileList'})).profiles[0].busy,true)
        await adapter.start({headless:true,channel:'',profileDir:lease.profileDir})
        await adapter.open(url+'/login',{waitSeconds:0})
        assert.equal(await adapter.page.locator('h1').innerText(),'Login complete')
        assert.equal(await adapter.page.evaluate(()=>localStorage.getItem('fixture')),'stored')
        await assert.rejects(adapter.setCookies([],true),/不允许/)
        await adapter.close()
        await lease.release();lease=null
        const profileTask={profileId:id,headless:true,steps:[{nodeName:'CookieAction',key:'cookie',List:[],steps:[{nodeName:'NavigateAction',key:'nav',WaitSeconds:0,List:[{value:url}],steps:[{nodeName:'ExtractDataAction',key:'data',List:[{key:'text',name:'状态',type:'Text',XPath:'//h1'}]}]}]}]}
        const blocked=structuredClone(profileTask);blocked.steps[0].Clear=true
        assert.match((await send(root,{type:'saveWorkflow',task:blocked,name:'blocked'})).error,/不能清空/)
        const saved=await send(root,{type:'saveWorkflow',task:profileTask,name:'Profile task'})
        assert.equal(saved.ok,true,JSON.stringify(saved))
        assert.match((await send(root,{type:'run',id:saved.id})).error,/明确确认/)
        for(let i=0;i<2;i++){
            const result=await send(root,{type:'run',id:saved.id,confirmProfileId:id})
            assert.equal(result.ok,true,JSON.stringify(result))
            assert.equal(result.count,1)
            assert.equal(result.preview[0][0].value,'Signed in')
        }
        assert.equal((await send(root,{type:'profileList'})).profiles[0].busy,false)
        const verify=new ChromeAdapter()
        lease=await acquireProfile(root,id)
        try{
            await verify.start({headless:true,channel:'',profileDir:lease.profileDir})
            await verify.open(url,{waitSeconds:0})
            assert.equal(await verify.page.evaluate(()=>localStorage.getItem('fixture')),'stored')
        }finally{await verify.close();await lease.release();lease=null}
        const ordinary=await send(root,{type:'saveWorkflow',task:{...profileTask,profileId:undefined,steps:[{...profileTask.steps[0],List:[[]]}]},name:'Ordinary task'})
        const anonymous=await send(root,{type:'run',id:ordinary.id})
        assert.equal(anonymous.ok,true,JSON.stringify(anonymous))
        assert.equal(anonymous.preview[0][0].value,'Anonymous')
    }finally{
        await adapter.close().catch(()=>{})
        await lease?.release()
        await new Promise(r=>server.close(r))
        await fs.rm(root,{recursive:true,force:true})
    }
})

test('stop during a long wait saves the current row before acknowledging cancellation',{timeout:60000},async t=>{
    const root=await fs.mkdtemp(path.join(os.tmpdir(),'yunmi-cancel-'))
    t.after(()=>fs.rm(root,{recursive:true,force:true}))
    await fs.writeFile(path.join(root,'origin.json'),JSON.stringify({origin}))
    const server=http.createServer((req,res)=>res.end('<h1>saved before stop</h1>'))
    await new Promise(r=>server.listen(0,'127.0.0.1',r))
    t.after(()=>server.close())
    const url='http://127.0.0.1:'+server.address().port
    const task=makeTask(url,{useLoop:false,absXPaths:['//h1']}).step
    task.steps.push({nodeName:'WaitAction',LoopTime:2,WaitSeconds:60,key:'wait',steps:[]})
    const saved=await send(root,{type:'saveWorkflow',task})
    const result=await send(root,{type:'run',id:saved.id},origin,p=>p?.nodeName==='WaitAction')
    assert.equal(result.ok,false)
    assert.equal(result.error,'TASK_CANCELLED')
    const history=await send(root,{type:'listResults',taskId:saved.id})
    assert.equal(history.total,1)
    assert.equal(history.results[0].partial,true)
    const page=await send(root,{type:'resultPage',id:history.results[0].id})
    assert.equal(page.rows[0][0].value,'saved before stop')
})
