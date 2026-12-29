const test=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs/promises')
const os=require('node:os')
const path=require('node:path')
const {spawn,spawnSync,execFileSync}=require('node:child_process')
const id='aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
const origin='chrome-extension://'+id+'/'
function parseFrames(buffer){
    const messages=[]
    while(buffer.length>=4){
        const n=buffer.readUInt32LE(0)
        if(buffer.length<n+4)break
        messages.push(JSON.parse(buffer.subarray(4,n+4).toString('utf8')))
        buffer=buffer.subarray(n+4)
    }
    return {messages,remaining:buffer}
}
test('Windows native host registration and .cmd launcher round trip',{skip:process.platform!=='win32',timeout:60000},async()=>{
    const home=await fs.mkdtemp(path.join(os.tmpdir(),'yunmi-win-host-'))
    const data=path.join(home,'native-data')
    const registry='HKCU\\Software\\Google\\Chrome\\NativeMessagingHosts\\com.yunmi.collector'
    let child
    try{
        await fs.mkdir(data,{recursive:true})
        await fs.writeFile(path.join(data,'origin.json'),JSON.stringify({origin}))
        const registration=spawnSync(process.execPath,[path.join(__dirname,'../native/register.cjs'),id,'chrome'],{encoding:'utf8',env:{...process.env,USERPROFILE:home,HOME:home}})
        assert.equal(registration.status,0,registration.stderr||registration.stdout)
        const hostRoot=path.join(home,'.yunmi-native')
        const manifest=JSON.parse(await fs.readFile(path.join(hostRoot,'com.yunmi.collector.json'),'utf8'))
        assert.equal(manifest.allowed_origins[0],origin)
        assert.equal(path.extname(manifest.path),'.cmd')
        assert.match(await fs.readFile(manifest.path,'utf8'),/host\.cjs/)
        const query=execFileSync('reg.exe',['QUERY',registry],{encoding:'utf8'})
        assert.match(query,/REG_SZ/)
        child=spawn('cmd.exe',['/d','/c','call '+manifest.path+' '+origin],{env:{...process.env,YUNMI_NATIVE_DATA:data}})
        let buffer=Buffer.alloc(0),messages=[],stderr=''
        child.stdout.on('data',chunk=>{buffer=Buffer.concat([buffer,chunk]);const parsed=parseFrames(buffer);messages.push(...parsed.messages);buffer=parsed.remaining})
        child.stderr.on('data',chunk=>stderr+=chunk)
        const done=new Promise((resolve,reject)=>{child.once('error',reject);child.once('close',code=>code===0?resolve():reject(Error('host exit '+code+' '+stderr)))})
        const body=Buffer.from(JSON.stringify({type:'ping'})),header=Buffer.alloc(4);header.writeUInt32LE(body.length)
        child.stdin.write(Buffer.concat([header,body]))
        await done
        assert.equal(messages.at(-1)?.ok,true,JSON.stringify(messages))
        assert.equal(messages.at(-1)?.version,require('../package.json').version)
    }finally{
        if(child&&!child.killed)child.kill()
        spawnSync('reg.exe',['DELETE',registry,'/f'],{stdio:'ignore'})
        await fs.rm(home,{recursive:true,force:true})
    }
})
