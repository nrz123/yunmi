const test=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs/promises')
const path=require('node:path')
const os=require('node:os')
const {randomUUID}=require('node:crypto')
const {chromium}=require('playwright')
const {columns}=require('../data/table-model.cjs')
const {normalizePage,directories,projectRows}=require('../data/page-model.cjs')

const field=(key,name,value)=>({key,name,value,type:'Text'})
const rows=Array.from({length:14},(_,i)=>[
    field('telegram.chat','会话名称',i%2?'甲组':'乙组'),
    field('telegram.type','类型',i%3?'text':'photo'),
    field('telegram.text','正文','消息 '+i+' <script>bad()</script>'),
    field('site','网址','https://example.org/'+i)
])
const legacy={
    name:'消息列表',
    pagehtml:'<article><a class="jump"><span></span></a></article>',
    placeholders:JSON.stringify([
        {selector:'.jump',attribute:'href',column:'site'},
        {selector:'.jump > span',column:'telegram.text',regs:[{source:'消息',target:'记录'}]}
    ]),
    directorys:JSON.stringify([[{column:'telegram.chat'},{column:'类型'}]])
}

test('old web template, cascading choices, duplicated keys and unknown binding validation',()=>{
    const dataset=[...rows,[field('site','网址','one'),field('site','网址','two')]]
    const cols=columns(dataset)
    const page=normalizePage(legacy,columns(rows))
    const {matches,menus}=directories(dataset,cols,page.directorys,[['甲组','text']])
    assert.equal(matches.length,5)
    assert.equal(menus[1].values.length,2)
    assert.equal(directories(dataset,cols,page.directorys,[['']]).matches.length,1)
    page.placeholders[0].column=cols.at(-1).id
    assert.equal(projectRows(page,dataset.slice(-1),cols)[0].values[0],'two')
    assert.throws(()=>normalizePage({...legacy,placeholders:[{selector:'p',column:'site',attribute:'onclick'}]},cols),/仅支持/)
    assert.throws(()=>normalizePage({...legacy,placeholders:[{selector:'p:has(a)',column:'site'}]},cols),/请选择/)
    page.placeholders[0].column='unbound'
    assert.throws(()=>projectRows(page,rows,cols),/重新绑定/)
})

async function manager(t) {
    const root=await fs.mkdtemp(path.join(os.tmpdir(),'yunmi-webpages-'))
    process.env.YUNMI_NATIVE_DATA=root
    const {dispatch}=require('../native/host.cjs')
    const taskId=randomUUID(),id=randomUUID()
    const result={taskId,id,taskName:'网页与消息',createdAt:'2026-01-01T00:00:00Z',rows}
    await fs.writeFile(path.join(root,id+'-result.json'),JSON.stringify(result))
    const second=randomUUID()
    await fs.writeFile(path.join(root,second+'-result.json'),JSON.stringify({...result,id:second,createdAt:'2026-01-02T00:00:00Z'}))
    const browser=await chromium.launch()
    t.after(async()=>{await browser.close();await fs.rm(root,{recursive:true,force:true})})
    const page=await browser.newPage({viewport:{width:1240,height:850}})
    const errors=[],requests=[]
    page.on('pageerror',e=>errors.push(e.message))
    page.on('dialog',d=>d.accept())
    page.setDefaultTimeout(9000)
    await page.exposeFunction('fixtureNative',m=>dispatch(m))
    await page.addInitScript(()=>{
        window.chrome=window.chrome||{}
        window.chrome.runtime={connectNative(){
            let send
            return {disconnect(){},onMessage:{addListener(fn){send=fn}},onDisconnect:{addListener(){}},
                postMessage(m){window.fixtureNative(m).then(r=>send({ok:true,...r}),e=>send({ok:false,error:e.message}))}}
        }}
    })
    await page.route('**/*',route=>{
        const url=new URL(route.request().url()),name=url.pathname.slice(1)
        if(url.origin!=='http://localhost'||!['data.html','data-bundle.js','data.css','page-worker.js'].includes(name)){
            requests.push(url.href)
            return route.abort()
        }
        return route.fulfill({path:path.resolve(__dirname,'../extension',name),
            contentType:name.endsWith('html')?'text/html; charset=utf-8':name.endsWith('css')?'text/css':'application/javascript'})
    })
    await page.goto('http://localhost/data.html?id='+id)
    await page.locator('#tbody tr').first().waitFor()
    const click=name=>page.getByRole('dialog').getByRole('button',{name,exact:true}).click()
    const load=async data=>{
        await page.locator('.page-editor [type=file]').setInputFiles({name:'old.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(data))})
    }
    const download=async name=>{
        const [item]=await Promise.all([page.waitForEvent('download'),click(name)])
        return fs.readFile(await item.path(),'utf8')
    }
    return {page,browser,errors,requests,click,load,download}
}

test('data manager previews, filters, saves and exports sanitized HTML and legacy templates',{timeout:60000},async t=>{
    const {page,browser,errors,requests,click,load,download}=await manager(t)
    await page.locator('#webTemplate').click()
    const frame=page.frameLocator('.page-editor iframe')
    await frame.locator('.record').first().waitFor()
    assert.equal(await frame.locator('.record').count(),10)
    await click('下一页')
    await frame.locator('#row-14').waitFor()
    assert.equal(await frame.locator('.record').count(),4)
    await load(legacy)
    await frame.getByText('记录 0 <script>bad()</script>',{exact:true}).waitFor()
    await page.getByLabel('筛选目录 1 第 1 级').selectOption({label:'甲组'})
    await page.getByLabel('筛选目录 1 第 2 级').selectOption({label:'text'})
    await frame.getByText('云觅 · 5 条记录').waitFor()
    await click('保存模板')
    const json=await download('导出模板')
    assert.equal(JSON.parse(json).name,'消息列表')
    assert.ok(!json.includes('甲组')&&!json.includes('bad()'))
    const html=await download('导出离线网页')
    assert.ok(!html.includes('乙组')&&!html.includes('<script>'))
    const offline=await browser.newPage()
    await offline.setContent(html)
    assert.equal(await offline.locator('.record').count(),5)
    assert.equal(await offline.locator('a.jump').first().getAttribute('href'),'https://example.org/1')
    assert.equal(await offline.locator('nav a').last().getAttribute('href'),'#row-5')
    await offline.locator('nav a').last().click()
    await offline.locator('.record:target').waitFor()
    await click('关闭')
    await page.locator('#combine').click()
    await page.waitForFunction(()=>document.querySelector('#status').textContent.startsWith('已合并'))
    assert.ok((await page.locator('#stats').textContent()).includes('全部 28 条'))
    await page.locator('#distinct').click()
    assert.ok((await page.locator('#stats').textContent()).includes('全部 14 条'))
    assert.ok((await page.locator('#tbody').textContent()).includes('2026-01-02'))
    await page.locator('#distinct').click()
    assert.ok((await page.locator('#stats').textContent()).includes('全部 28 条'))
    await page.locator('#distinct').click()
    await page.locator('#search').fill('消息 13 ')
    await page.locator('#scope').selectOption('filtered')
    await page.locator('#webTemplate').click()
    await page.getByLabel('本机网页模板').selectOption('消息列表')
    await frame.getByText('记录 13 <script>bad()</script>',{exact:true}).waitFor()
    assert.equal(await frame.locator('.record').count(),1)
    await click('删除模板')
    assert.equal(await page.getByLabel('本机网页模板').locator('option').count(),1)
    await page.getByLabel('单条记录 HTML').fill('<script>bad()</script><img src="https://example.org/track">')
    await page.getByText(/不支持的模板标签/).waitFor()
    assert.ok(await page.getByText('导出离线网页').isDisabled())
    await load({...legacy,placeholders:[{selector:'a',column:'telegram.text',attribute:'href'}]})
    await page.getByText(/链接字段仅支持/).waitFor()
    await load({...legacy,placeholders:[{selector:'span',column:'telegram.text',regs:[{source:'('}]}]})
    await page.getByText(/正则处理失败/).waitFor()
    assert.deepEqual(errors,[])
    assert.deepEqual(requests,[])
})
