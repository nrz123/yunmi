// Real MV3 alarms and storage, isolated profile and simulated TDLib transport.
const test=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs/promises')
const os=require('node:os')
const path=require('node:path')
const {chromium}=require('playwright')
test('two real alarm rounds with the editor closed',{timeout:150000},async t=>{
    const root=await fs.mkdtemp(path.join(os.tmpdir(),'yunmi-alarm-'))
    const extension=path.join(root,'extension')
    let ctx
    t.after(async()=>{await ctx?.close();await fs.rm(root,{recursive:true,force:true})})
    await fs.cp(path.resolve(__dirname,'../extension'),extension,{recursive:true})
    const sw=path.join(extension,'background.js')
    const mock=`
    chrome.runtime.connectNative=()=>{
        let reply
        return {disconnect(){},onDisconnect:{addListener(){}},onMessage:{addListener(fn){reply=fn}},
          postMessage:async m=>{
            if(m.type!=='run'||m.telegramScheduleRevision!=='fixed')throw Error('unexpected task')
            const {ticks=[]}=await chrome.storage.session.get('ticks')
            ticks.push(Date.now())
            await chrome.storage.session.set({ticks})
            reply({ok:true,count:4,resultId:'simulated',preview:[]})
          }}
    }
    `
    await fs.writeFile(sw,mock+await fs.readFile(sw,'utf8'))
    ctx=await chromium.launchPersistentContext(path.join(root,'profile'),{
        channel:'chromium',headless:true,args:['--disable-extensions-except='+extension,'--load-extension='+extension]
    })
    const worker=ctx.serviceWorkers()[0]||await ctx.waitForEvent('serviceworker',{timeout:20000})
    const editor=new URL('editor.html',worker.url()).href
    const page=await ctx.newPage()
    await page.goto(editor)
    const answer=await page.evaluate(()=>chrome.runtime.sendMessage({
        type:'yunmiSchedule',action:'start',name:'Timer test',schedule:{minutes:1,rounds:2},
        request:{type:'run',id:'fixture',telegramScheduleRevision:'fixed',confirmTelegram:[{chatIds:['123']}]}
    }))
    assert.equal(answer.ok,true)
    await page.waitForFunction(async()=>(await chrome.storage.session.get('yunmiSchedule')).yunmiSchedule?.phase==='waiting')
    await page.close()
    // Keep only the default blank browser tab. No editor timer is alive.
    await new Promise(resolve=>setTimeout(resolve,63000))
    const reopened=await ctx.newPage()
    await reopened.goto(editor)
    await reopened.locator('.schedule-status').filter({hasText:'已完成'}).waitFor({timeout:30000})
    const {ticks,yunmiSchedule}=await reopened.evaluate(()=>chrome.storage.session.get(null))
    assert.equal(ticks.length,2)
    assert.ok(ticks[1]-ticks[0]>=59000)
    assert.equal(yunmiSchedule.count,8)
    assert.equal(yunmiSchedule.request,undefined)
})
