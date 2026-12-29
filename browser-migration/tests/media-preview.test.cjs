const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const path = require('node:path')
const os = require('node:os')
const {randomUUID, createHash} = require('node:crypto')
const {previewMedia} = require('../native/media-preview.cjs')

test('local media preview verifies the task, hash and cell, then streams bounded frames',async t=>{
    const home=await fs.mkdtemp(path.join(os.tmpdir(),'yunmi-asset-'))
    t.after(()=>fs.rm(home,{recursive:true,force:true}))
    const data=Buffer.alloc(500000,8)
    const taskId=randomUUID(), digest=createHash('sha256').update(data).digest('hex')
    const expected='Downloads/Yunmi/'+taskId+'/'+digest+'.mp4'
    const file=path.join(home,expected)
    await fs.mkdir(path.dirname(file),{recursive:true})
    await fs.writeFile(file,data)
    const cell={asset:true,value:expected}, result={taskId,rows:[[cell]]}
    const args={row:0,field:0,expected}, chunks=[]
    const options={onProgress:({chunk})=>{assert.ok(chunk.length<256*1024);chunks.push(Buffer.from(chunk,'base64'))}}
    assert.equal((await previewMedia(home,result,args,options)).mime,'video/mp4')
    assert.ok(chunks.length>1)
    assert.deepEqual(Buffer.concat(chunks),data)
    await assert.rejects(previewMedia(home,{...result,taskId:randomUUID()},args,options),/文件夹/)
    await assert.rejects(previewMedia(home,result,{...args,expected:'../app.json'},options),/RESULT_CHANGED/)
    await fs.writeFile(file,'modified')
    await assert.rejects(previewMedia(home,result,args,options),/已更改/)
    cell.asset=false
    await assert.rejects(previewMedia(home,result,args,options),/RESULT_CHANGED/)
})
