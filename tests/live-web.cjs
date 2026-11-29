// Live public scraping sandbox, low-volume read-only integration.
const {app,BrowserWindow} = require('electron')
const {Run} = require('../src/run.js')
const path = require('node:path')
const fs = require('node:fs')
const assert = require('node:assert/strict')
const sleep = ms => new Promise(r => setTimeout(r,ms))
const report = []
let win
async function main() {
    win = new BrowserWindow({show:false,webPreferences:{
        preload:path.resolve(__dirname,'../src/preload.js'),
        sandbox:true,contextIsolation:false,nodeIntegration:false,webSecurity:true
    }})
    win.webContents.setWindowOpenHandler(()=>({action:'deny'}))
    const run = new Run({steps:[]},'', 'live-test')
    run.log = () => {}
    run.view = {webContents:win.webContents}
    const count = selector => run.exec('document.querySelectorAll('+JSON.stringify(selector)+').length')
    async function navigate(url, reload=false) {
        const start=Date.now()
        const ready=run.waitFinish(10)
        let navigationError
        if(reload) win.webContents.reload()
        else win.loadURL(url).catch(e=>{navigationError=e.message})
        const status=await ready
        if(status!=null) throw new Error('navigation: '+status+' '+(navigationError||''))
        return {start,readyMs:Date.now()-start}
    }
    async function extract(xpath) {
        run.data=[]
        await run.run({nodeName:'ExtractDataAction',List:[{key:'field',name:'field',type:'Text',XPath:xpath}]})
        return run.data.find(d=>d.key==='field')?.value||''
    }
    async function scenario(name,url,selector,xpath,expected,reload=false) {
        const row={name,url,expected,reload}
        report.push(row)
        try {
            const {start,readyMs}=await navigate(url,reload)
            row.pageReadyMs=readyMs
            row.initialCount=await count(selector)
            row.initialExtractNonempty=Boolean((await extract(xpath)).trim())
            // Observation only: polling belongs to this test harness, not the production engine.
            const deadline=Date.now()+25000
            let observed=row.initialCount
            while(observed<expected && Date.now()<deadline) {
                await sleep(500)
                observed=await count(selector)
            }
            row.finalCount=observed
            row.dataReadyMs=Date.now()-start
            row.finalExtractNonempty=Boolean((await extract(xpath)).trim())
            row.readinessPass=row.initialCount===expected&&row.initialExtractNonempty
            row.eventualPass=observed===expected&&row.finalExtractNonempty
            row.status=row.readinessPass&&row.eventualPass?'PASS':row.eventualPass?'EARLY_READ':'FAIL'
        } catch(e) {row.status='ERROR';row.error=String(e)}
        console.log(JSON.stringify(row))
    }
    const books='https://books.toscrape.com/'
    const quotes='https://quotes.toscrape.com/js/'
    const delayed='https://quotes.toscrape.com/js-delayed/?delay=10000'
    await scenario('static-books',books,'article.product_pod',"(//article[contains(@class,'product_pod')]//h3/a)[1]",20)
    await scenario('javascript-quotes',quotes,'.quote',"(//div[contains(concat(' ',normalize-space(@class),' '),' quote ')]//span[contains(@class,'text')])[1]",10)
    await scenario('delayed-quotes',delayed,'.quote',"(//div[contains(concat(' ',normalize-space(@class),' '),' quote ')]//span[contains(@class,'text')])[1]",10)
    if(report[2].eventualPass) await scenario('controlled-refresh',delayed,'.quote',"(//div[contains(concat(' ',normalize-space(@class),' '),' quote ')]//span[contains(@class,'text')])[1]",10,true)
    fs.writeFileSync('live-results.json',JSON.stringify(report,null,2))
    assert.ok(report.length===4&&report.every(r=>r.status==='PASS'),'Live checks failed or exposed early read; see live-results.json')
}
app.whenReady().then(main).then(()=>{win.destroy();app.exit(0)},e=>{
    console.error(e)
    fs.writeFileSync('live-results.json',JSON.stringify(report,null,2))
    if(win&&!win.isDestroyed())win.destroy()
    app.exit(1)
})
