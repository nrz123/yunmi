const test=require('node:test')
const assert=require('node:assert/strict')
const {run}=require('../run-task.cjs')
const {ChromeAdapter}=require('../chrome-adapter.cjs')
const {validatePagination}=require('../pagination.cjs')
const config={mode:'scroll',maxPages:7,timeout:2,distance:'bottom',containerXPath:'',keyAttribute:''}
const step=(patch={},extra=[])=>({
    nodeName:'LoopAction',key:'list',List:[{value:'//article'}],pagination:{...config,...patch},
    steps:[{nodeName:'ExtractDataAction',List:[{key:'text',type:'Text',XPath:''},{key:'id',type:'data-id',XPath:''}]},...extra]
})
async function fixture(t,html) {
    const adapter=new ChromeAdapter()
    await adapter.start({channel:'',headless:true})
    t.after(()=>adapter.close())
    const page=adapter.page
    await page.route('http://localhost/**',r=>r.fulfill({contentType:'text/html; charset=utf-8',body:html}))
    await page.setViewportSize({width:500,height:300})
    await adapter.open('http://localhost/',{waitSeconds:0})
    return adapter
}
const feed=`<style>article{height:200px}</style>
<main><article data-id="1">A</article><article data-id="2">B</article></main>
<script>
  let n=2
  window.onscroll=()=>{
    if(scrollY+innerHeight<document.body.scrollHeight-5 || n>=6)return
    const main=document.querySelector('main')
    setTimeout(()=>{
      n+=2
      main.innerHTML+='<article data-id="'+(n-1)+'">A</article><article data-id="'+n+'">B</article>'
    },240)
  }
</script>`
test('scrolling an append-only page tolerates full rerenders, repeated labels and idle end',{timeout:30000},async t=>{
    const a=await fixture(t,feed),progress=[]
    const rows=await run([step()],a,'',[],{onProgress:p=>{if(p.scrollRound)progress.push(p.added)}})
    assert.deepEqual(rows.map(r=>r[1].value),['1','2','3','4','5','6'])
    assert.deepEqual(progress,[2,2,2])
})
test('scrolling respects cap, break and cancellation',{timeout:30000},async t=>{
    const a=await fixture(t,feed)
    const controller=new AbortController()
    assert.equal((await run([step({},[{nodeName:'QuitAction',Type:'Break'}])],a)).length,1)
    assert.equal(await a.page.evaluate(()=>window.scrollY),0)
    const rows=await run([step({maxPages:2})],a)
    assert.equal(rows.length,4)
    const runUntilCancelled=run([step()],a,'',[],{signal:controller.signal})
    const cancelled=assert.rejects(runUntilCancelled,/TASK_CANCELLED/)
    await a.page.waitForFunction(()=>document.scrollingElement.style.overflowAnchor==='none')
    controller.abort()
    await cancelled
    assert.equal(await a.page.evaluate(()=>document.scrollingElement.hasAttribute('style')),false)
})
test('nested scroll area, recycled rows, stable IDs and overlapping windows',{timeout:30000},async t=>{
    const a=await fixture(t,`<style>body{margin:0}main{height:100px;overflow:auto}section{height:340px}article{height:40px}</style>
    <main><section><article data-id="0">same</article><article data-id="1">same</article><article data-id="2">same</article></section></main>
    <script>
    const main=document.querySelector('main')
    main.onscroll=()=>document.querySelectorAll('article').forEach((row,i)=>row.dataset.id=Math.floor(main.scrollTop/40)+i)
    </script>`)
    const patch={containerXPath:'//main',keyAttribute:'data-id',distance:'screen',maxPages:4}
    const rows=await run([step(patch)],a)
    assert.deepEqual(rows.map(row=>row[1].value),['0','1','2','3','4','5','6','7','8'])
    assert.equal(await a.page.evaluate(()=>window.scrollY),0)
    await assert.rejects(run([step({...patch,keyAttribute:'data-missing'})],a),/缺少唯一标识/)
    await assert.rejects(run([step({...patch,containerXPath:'//article'})],a),/滚动区域必须/)
    await a.page.evaluate(()=>document.querySelectorAll('article').forEach(n=>n.dataset.id='42'))
    await assert.rejects(run([step(patch)],a),/重复的唯一标识/)
})
test('invalid scroll options are rejected',()=>{
    for (const patch of [{mode:'foo'},{keyAttribute:'class'},{containerXPath:3},{distance:'jump'},{maxPages:0},{timeout:61}])
        assert.throws(()=>validatePagination({...config,...patch}))
})
test('new rows above a tall footer do not trigger a cascade of scroll events',{timeout:30000},async t=>{
    const a=await fixture(t,`<!doctype html><html style="overflow-anchor:auto !important">
      <style>article{height:200px}footer{height:340px}</style>
      <main><article>1</article><article>2</article></main><footer>loading</footer>
      <script>
      let n=2
      window.onscroll=()=>{
        if(scrollY+innerHeight<document.body.scrollHeight-5 || n>=12)return
        setTimeout(()=>{
          n+=2
          document.querySelector('main').insertAdjacentHTML('beforeend',
            '<article>'+(n-1)+'</article><article>'+n+'</article>')
        },45)
      }
      </script></html>`)
    const progress=[]
    const rows=await run([step({maxPages:3})],a,'',[],{onProgress:p=>{if(p.scrollRound)progress.push(p.added)}})
    assert.deepEqual(progress,[2,2,2])
    assert.deepEqual(rows.map(row=>row[0].value),['1','2','3','4','5','6'])
    assert.deepEqual(await a.page.evaluate(()=>{
        const style=document.scrollingElement.style
        return [style.overflowAnchor,style.getPropertyPriority('overflow-anchor')]
    }),['auto','important'])
})
test('waits for a shrinking loading indicator before scrolling to the next bottom',{timeout:30000},async t=>{
    const a=await fixture(t,`<!doctype html>
      <style>article{height:200px}footer{height:0}</style>
      <main><article>1</article><article>2</article></main><footer></footer>
      <script>
      let n=2
      window.earlyMoves=0
      window.onscroll=()=>{
        if(scrollY+innerHeight<document.body.scrollHeight-5 || n>=12)return
        const footer=document.querySelector('footer')
        if(footer.offsetHeight)window.earlyMoves++
        n+=2
        document.querySelector('main').insertAdjacentHTML('beforeend',
          '<article>'+(n-1)+'</article><article>'+n+'</article>')
        if(n===4)footer.animate([{height:'240px'},{height:'0px'}],600)
      }
      </script>`)
    const rows=await run([step({maxPages:3,timeout:4})],a)
    assert.equal(await a.page.evaluate(()=>window.earlyMoves),0)
    assert.deepEqual(rows.map(row=>row[0].value),['1','2','3','4','5','6'])
})
