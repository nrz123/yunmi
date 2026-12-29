const test=require('node:test')
const assert=require('node:assert/strict')
const http=require('node:http')
const {ChromeAdapter}=require('../chrome-adapter.cjs')
const {run}=require('../run-task.cjs')
const {validatePagination}=require('../pagination.cjs')
const config={xpath:'//button',maxPages:5,timeout:4}
const extract={nodeName:'ExtractDataAction',List:[{key:'value',type:'Text',XPath:'/h2'}]}
const loop=(pagination=config,steps=[extract])=>({
    nodeName:'LoopAction',key:'list',List:[{value:'//article'}],pagination,steps
})
async function fixture(t) {
    const server=http.createServer((req,res)=>{
        res.setHeader('Content-Type','text/html; charset=utf-8')
        if (req.url==='/normal') return res.end('<article><h2>one</h2></article><a href="/end">next</a>')
        if (req.url==='/end') return res.end('<article><h2>two</h2></article>')
        res.end(`<main><article><h2>1</h2></article><article><h2>2</h2></article></main>
          <button onclick="next()">next</button><script>
          let i=0
          function next(){
              i++
              setTimeout(()=>{
                  const items=document.querySelectorAll('h2')
                  const base=location.pathname==='/cycle' ? i%2 : i
                  items[0].textContent=base*2+1
                  items[1].textContent=base*2+2
                  if (i===2 && location.pathname!=='/cycle') document.querySelector('button').disabled=true
              },250)
          }</script>`)
    })
    await new Promise(r=>server.listen(0,'127.0.0.1',r))
    const adapter=new ChromeAdapter()
    t.after(async()=>{await adapter.close();await new Promise(r=>server.close(r))})
    await adapter.start({channel:'',headless:true})
    return {adapter,base:'http://127.0.0.1:'+server.address().port}
}

test('pagination covers delayed SPA lists, normal navigation, last page, cycles, cap and break',{timeout:60000},async t=>{
    const {adapter,base}=await fixture(t)
    const read=async (url,step)=>{
        await adapter.open(base+url,{waitSeconds:0})
        const pages=[]
        const rows=await run([step],adapter,'',[],{onProgress:p=>{if(p.page)pages.push(p.page)}})
        return [pages,rows.map(row=>row[0].value)]
    }
    assert.deepEqual(await read('/',loop()),[[1,2,3],['1','2','3','4','5','6']])
    assert.deepEqual(await read('/cycle',loop()),[[1,2],['1','2','3','4']])
    assert.deepEqual(await read('/normal',loop({...config,xpath:'//a'})),[[1,2],['one','two']])
    assert.deepEqual(await read('/',loop({...config,maxPages:1})),[[1],['1','2']])
    assert.deepEqual(await read('/',loop(config,[extract,{nodeName:'QuitAction',Type:'Break'}])),[[1],['1']])
    await assert.rejects(read('/',loop({...config,xpath:'//h2'})),/多个元素/)
    for (const key of ['timeout','maxPages','xpath']) assert.throws(()=>validatePagination({...config,[key]:0}))
})

test('duplicate data branches are per node, per run and exclude missing and empty values',async()=>{
    const hits=[]
    const adapter={
        xpaths:async()=>['a','b','c','d','e','f','g'],
        extract:async (list,scope)=>[{key:'title',value:({a:'甲',b:'乙',c:'甲',d:'',e:'',f:'乙',g:'甲'})[scope],
            status:scope==='f'?'not_found':'ok'}],
        edit:async (list,xpath)=>{hits.push(xpath);return true}
    }
    const branch=x=>({nodeName:'BranchAction',CheckData:true,steps:[{nodeName:'EditAction',XPath:x}]})
    const task=loop(config,[extract,branch('/first'),branch('/second')])
    delete task.pagination
    for(let i=0;i<2;i++){
        hits.length=0
        const rows=await run([task],adapter)
        assert.deepEqual(hits,['c/first','c/second','g/first','g/second'])
        assert.equal(rows.length,7)
    }
})
