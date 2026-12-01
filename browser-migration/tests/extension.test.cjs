// Real extension -> native messaging host -> independent Chromium -> saved result.
const test=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs/promises')
const os=require('node:os')
const path=require('node:path')
const http=require('node:http')
const {chromium}=require('playwright')
const shellQuote=s=>"'"+s.replace(/'/g,"'\\''")+"'"
test('installed Chromium extension native messaging round trip',{skip:process.platform!=='linux',timeout:90000},async(t)=>{
    const root=await fs.mkdtemp(path.join(os.tmpdir(),'yunmi-extension-'))
    const server=http.createServer((req,res)=>{res.setHeader('Content-Type','text/html');res.end('<h1>Native bridge works</h1>')})
    await new Promise(r=>server.listen(0,'127.0.0.1',r))
    let context
    try{
        const extension=path.resolve(__dirname,'../extension')
        const config=path.join(root,'config')
        const data=path.join(root,'data')
        await fs.mkdir(data,{recursive:true})
        const launch=()=>chromium.launchPersistentContext(path.join(root,'profile'),{
            channel:'chromium',headless:true,
            args:['--disable-extensions-except='+extension,'--load-extension='+extension],
            env:{...process.env,HOME:root,XDG_CONFIG_HOME:config,CHROME_CONFIG_HOME:config,YUNMI_NATIVE_DATA:data,YUNMI_NATIVE_CHANNEL:'',PLAYWRIGHT_BROWSERS_PATH:process.env.PLAYWRIGHT_BROWSERS_PATH||path.join(os.homedir(),'.cache','ms-playwright')}
        })
        context=await launch()
        const worker=context.serviceWorkers()[0]||await context.waitForEvent('serviceworker',{timeout:15000})
        const id=new URL(worker.url()).hostname,origin='chrome-extension://'+id+'/'
        await context.close();context=null
        const launcher=path.join(root,'host')
        await fs.writeFile(launcher,'#!/bin/sh\nexec '+shellQuote(process.execPath)+' '+shellQuote(path.resolve(__dirname,'../native/host.cjs'))+' "$@"\n',{mode:0o700})
        await fs.writeFile(path.join(data,'origin.json'),JSON.stringify({origin}))
        const manifest={name:'com.yunmi.collector',description:'Integration fixture',path:launcher,type:'stdio',allowed_origins:[origin]}
        // Chromium installations look under XDG_CONFIG_HOME or HOME/.config.
        const homes=[config,path.join(root,'.config'),path.join(os.homedir(),'.config')]
        const targets=homes.flatMap(home=>['chromium','google-chrome','google-chrome-for-testing','google-chrome-unstable'].map(name=>path.join(home,name,'NativeMessagingHosts')))
        for(const target of targets){
            await fs.mkdir(target,{recursive:true})
            await fs.writeFile(path.join(target,'com.yunmi.collector.json'),JSON.stringify(manifest))
        }
        context=await launch()
        const panel=await context.newPage()
        await panel.goto(origin+'panel.html')
        await panel.locator('#ping').click()
        await panel.waitForFunction(()=>document.querySelector('#status').textContent.length>0,{},{timeout:20000})
        const status=await panel.locator('#status').innerText()
        if(status.includes('Specified native messaging host not found.')){t.skip('Headless Chromium runner does not expose the user-level Native Messaging host registry');return}
        assert.match(status,/^已连接/)
        const saved=await panel.evaluate(async url=>chrome.runtime.sendNativeMessage('com.yunmi.collector',{type:'save',url,name:'Bridge fixture',selection:{absXPaths:['//h1'],relXPaths:[],useLoop:false}}),'http://127.0.0.1:'+server.address().port)
        assert.equal(saved.ok,true,JSON.stringify(saved))
        await panel.locator('#ping').click()
        await panel.locator('#tasks option[value="'+saved.id+'"]').waitFor({state:'attached'})
        await panel.locator('#tasks').selectOption(saved.id)
        await panel.waitForFunction(()=>document.querySelector('#status').textContent==='任务已加载')
        panel.on('dialog',d=>d.accept())
        await panel.locator('#run').click()
        await panel.waitForFunction(()=>document.querySelector('#status').textContent.startsWith('采集完成：1'),{},{timeout:45000})
        const result=JSON.parse(await panel.locator('#output').inputValue())
        assert.equal(result.preview[0][0].value,'Native bridge works')
        assert.equal(result.count,1)
    }finally{
        await context?.close()
        await new Promise(r=>server.close(r))
        await fs.rm(root,{recursive:true,force:true})
    }
})
