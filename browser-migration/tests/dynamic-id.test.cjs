const test=require('node:test')
const assert=require('node:assert/strict')
const {ChromeAdapter}=require('../chrome-adapter.cjs')
const {makeTask}=require('../extension/task-builder.js')
const {run}=require('../run-task.cjs')

async function fixture(t,render){
    const a=await new ChromeAdapter().start({headless:true,channel:''})
    t.after(()=>a.close())
    let version=0
    await a.context.route('http://localhost/**',r=>r.fulfill({contentType:'text/html; charset=utf-8',body:render(++version)}))
    await a.open('http://localhost/',{waitSeconds:0})
    return a
}

function select(a,...selectors){
    return a.page.evaluate(selectors=>{
        let result
        const picker=YunmiDOM.create(data=>result=data)
        picker.start()
        for(const selector of selectors)document.querySelector(selector).click()
        if(selectors.length>1)picker.selectSimilar()
        picker.stop()
        return result
    },selectors)
}

test('reused IDs never redirect a picked click or form input across reloads',async t=>{
    const a=await fixture(t,n=>'<main id="box-'+n+'">'+
        (n===1?'':'<button id="el-id-437-1" onclick="window.wrong=true">删除</button><input id=":r1:">')+
        '<button id="el-id-437-'+n+'" data-testid="save" onclick="window.saved=true">保存</button>'+
        '<input id=":r'+n+':" name="query" value="private">'+
        '<b class="price css-'+n+'abc" id="row-'+n+'">'+n+'</b></main>')
    const [button]=(await select(a,'[data-testid]')).absXPaths
    const [input]=(await select(a,'[name=query]')).absXPaths
    const [field]=(await select(a,'b')).absXPaths
    assert.doesNotMatch([button,input,field].join(','),/@id|private|css-/)
    for(let i=2;i<=4;i++){
        await a.page.reload()
        await a.fill(input,'hello')
        await a.click(button,{waitSeconds:0})
        assert.deepEqual(await a.page.evaluate(()=>[window.saved,!!window.wrong,...Array.from(document.querySelectorAll('input'),e=>e.value)]),[true,false,'','hello'])
        assert.equal((await a.extract([{type:'Text',XPath:field}]))[0].value,String(i))
    }
    await a.page.evaluate(()=>document.body.insertAdjacentHTML('afterbegin','<button data-testid="save">other</button>'))
    assert.equal(await a.exists(button),false)
    assert.equal(await a.page.evaluate(x=>YunmiDOM.create().operate(x,['click']),button),false)
    assert.equal(await a.exists("//button[@id='el-id-437-1']"),true)
})

test('scoped attributes, quotes, button labels and an ID-only structural fallback',async t=>{
    const a=await fixture(t,n=>'<form data-qa="header"><input name="same"></form>'+
        '<form id="wrapper-'+n+'" data-qa="search">'+(n===1?'':'<input>')+'<input id="v'+n+'" name="same"></form>'+
        '<button aria-label="He said &quot;it&#39;s fine&quot;">ok</button><button>下一页</button>'+
        '<section id="container-'+n+'"><span id="'+(n===1?'abcxyz':'mnovpq')+'">result</span></section>')
    const [input]=(await select(a,'[data-qa=search] input')).absXPaths
    const [quoted]=(await select(a,'button[aria-label]')).absXPaths
    const [next]=(await select(a,'button:not([aria-label])')).absXPaths
    const [plain]=(await select(a,'span')).absXPaths
    await a.page.reload()
    assert.equal(await a.locator(input).getAttribute('id'),'v2')
    assert.match(quoted,/concat/)
    assert.equal(await a.locator(quoted).textContent(),'ok')
    assert.equal(await a.locator(next).textContent(),'下一页')
    assert.equal(await a.locator(plain).textContent(),'result')
    assert.doesNotMatch(plain,/@id/)
})

test('list and relative fields survive rotating container IDs and generated classes without collecting ads',async t=>{
    const a=await fixture(t,n=>(n>1?'<main><article class="card">other</article></main>':'')+
        '<main id=":r'+n+':" data-testid="catalog">'+
        ['one','two','three'].map((s,i)=>'<article class="card css-z'+n+'" id="row-'+n+'-'+i+'"><span id="text-'+n+'-'+i+'" data-field="title">'+s+'</span></article>').join('')+
        '<article class="ad"><span>advert</span></article></main>')
    const picked=await select(a,'article:nth-child(1) span','article:nth-child(2) span')
    assert.ok(picked.useLoop)
    assert.doesNotMatch(picked.loopXPath,/@id|css-z/)
    assert.doesNotMatch(picked.relXPaths[0],/@id|\/\//)
    const task=makeTask('http://localhost/',picked).step
    task.steps[0].WaitSeconds=0
    const rows=await run(JSON.parse(JSON.stringify(task.steps)),a)
    assert.deepEqual(rows.map(row=>row[0].value),['one','two','three'])
})
