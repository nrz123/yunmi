// Read-only live acceptance test on the public ToScrape sandbox.
const {ChromeAdapter}=require('../chrome-adapter.cjs')
const {run,Workflow}=require('../run-task.cjs')
const {webProgress}=require('../web-progress.cjs')
const fs=require('node:fs')
const assert=require('node:assert/strict')
const report=[]
const cases=[
 {name:'static-books',url:'https://books.toscrape.com/',list:"//article[contains(concat(' ',normalize-space(@class),' '),' product_pod ')]",field:'/h3/a',expected:20},
 {name:'javascript-quotes',url:'https://quotes.toscrape.com/js/',list:"//div[contains(concat(' ',normalize-space(@class),' '),' quote ')]",field:"/span[contains(concat(' ',normalize-space(@class),' '),' text ')]",expected:10},
 {name:'delayed-quotes',url:'https://quotes.toscrape.com/js-delayed/',list:"//div[contains(concat(' ',normalize-space(@class),' '),' quote ')]",field:"/span[contains(concat(' ',normalize-space(@class),' '),' text ')]",expected:10}
]
// Use the public sandbox's real product grid, changing only local DOM IDs.
async function checkIdReuse(adapter){
 const picked=await adapter.page.evaluate(()=>{
  let selection
  const picker=YunmiDOM.create(s=>selection=s)
  const link=document.querySelector('article.product_pod h3 a')
  link.id='ym-test-1309'
  picker.start()
  try{link.click()}finally{picker.stop()}
  return {xpath:selection.absXPaths[0],href:link.href}
 })
 await adapter.reload()
 const same=await adapter.page.evaluate(({xpath,href})=>{
  const [first,other]=document.querySelectorAll('article.product_pod h3 a')
  first.id='ym-test-2471'
  other.id='ym-test-1309'
  const matches=YunmiDOM.create().getNodes(xpath)
  return matches.length===1 && matches[0]===first && first.href===href
 },picked)
 assert.ok(same,'The reused ID redirected the selected product')
 return 'PASS'
}
async function main(){
 const adapter=new ChromeAdapter()
 try{
  await adapter.start({headless:true,channel:'chrome'})
  console.log('browser-version='+adapter.browser.version())
  async function check(spec,reload=false){
   const row={name:reload?'refresh-'+spec.name:spec.name,url:spec.url,expected:spec.expected}
   report.push(row)
   const start=Date.now()
   try{
    if(reload) await adapter.reload()
    else await adapter.open(spec.url)
    row.domReadyMs=Date.now()-start
    row.countAtDomReady=await adapter.page.locator('xpath='+spec.list).count()
    if(spec.pagination?.mode==='scroll'){
     // Separate an automatic scroll chain from multiple responses to one event.
     await adapter.page.evaluate(()=>{
      window.scrollTrace=[]
      window.addEventListener('scroll',()=>{
       if(window.scrollTrace.length<30)window.scrollTrace.push([Math.round(performance.now()),Math.round(scrollY),document.scrollingElement.scrollHeight])
      },{passive:true})
     })
    }
    const steps=[{nodeName:'LoopAction',pagination:spec.pagination,List:[{value:spec.list}],steps:[{nodeName:'ExtractDataAction',List:[{key:'field',type:'Text',XPath:spec.field}]}]}]
    const records=await run(steps,adapter,'',[],{onProgress:p=>{
     if(p.scrollRound)(row.scrollBatches??=[]).push(p.added)
    }})
    if(row.scrollBatches)row.scrollTrace=await adapter.page.evaluate(()=>window.scrollTrace)
    row.elapsedMs=Date.now()-start
    if(spec.name==='static-books')row.dynamicIdReuse=await checkIdReuse(adapter)
    row.count=records.length
    row.nonempty=records.filter(r=>r[0]?.value?.trim()).length
    row.unique=new Set(records.map(r=>r[0]?.value)).size
    row.status=row.count===spec.expected&&row.nonempty===spec.expected&&row.unique===spec.expected?'PASS':'FAIL'
   }catch(e){row.elapsedMs=Date.now()-start;row.status='ERROR';row.error=String(e).slice(0,1000)}
   console.log(JSON.stringify(row))
   fs.writeFileSync('live-migration-results.json',JSON.stringify(report,null,2))
  }
  for(const spec of cases)await check(spec)
  if(report[2].status==='PASS')await check(cases[2],true)
  await check({...cases[0],name:'books-two-pages',expected:40,
      pagination:{xpath:'//li[@class="next"]/a',maxPages:2,timeout:15}})
  const scroll={...cases[1],name:'scroll-quotes',url:'https://quotes.toscrape.com/scroll',expected:30,
      pagination:{mode:'scroll',distance:'bottom',containerXPath:'',keyAttribute:'',maxPages:3,timeout:15}}
  // Repeat with warm caches. Animation and network timings can be different.
  for(const name of ['scroll-quotes','repeat-scroll-quotes']){
   await check({...scroll,name})
   assert.deepEqual(report.at(-1).scrollBatches,[10,10,10])
  }
  // Stop on page two, then restore the cursor in a fresh Chromium context.
  const spec=cases[0]
  const steps=[{nodeName:'NavigateAction',List:[{value:spec.url}],steps:[
    {nodeName:'LoopAction',List:[{value:spec.list}],pagination:{xpath:'//li[@class="next"]/a',maxPages:2,timeout:15},
     steps:[{nodeName:'ExtractDataAction',List:[{key:'field',type:'Text',XPath:spec.field}]}]}
  ]}]
  const controller=new AbortController(),web=webProgress('live')
  let reads=0
  const first=new Workflow(adapter,{web,signal:controller.signal,onProgress:p=>{
   if(p.nodeName==='ExtractDataAction' && ++reads===26)controller.abort()
  }})
  await assert.rejects(first.execute(steps),/TASK_CANCELLED/)
  assert.equal(first.rows.length,25)
  const saved=JSON.parse(JSON.stringify({webResume:web.cursor,rows:first.rows}))
  await adapter.close()
  await adapter.start({headless:true,channel:'chrome'})
  let added=0
  const rows=await run(steps,adapter,'',[],{web:webProgress('live',saved),onProgress:p=>{
   if(p.nodeName==='ExtractDataAction')added++
  }})
  const unique=new Set(rows.map(r=>r[0].value)).size
  const success=added===15 && rows.length===40 && unique===40 && rows.every(r=>r[0].value.trim())
  const outcome={name:'resume-books',saved:25,added,count:rows.length,unique,status:success?'PASS':'FAIL'}
  console.log(JSON.stringify(outcome))
  report.push(outcome)
  // Exercise Chrome's production codecs on our own local, unencrypted fixture.
  await require('./mse-mp4.cjs').verifyMp4('chrome')
  const media={name:'local-mse-h264-aac',pages:2,decodedFramesPerPage:30,verifiedToneHz:220,status:'PASS'}
  console.log(JSON.stringify(media))
  report.push(media)
  fs.writeFileSync('live-migration-results.json',JSON.stringify(report,null,2))
  assert.ok(report.length===9&&report.every(r=>r.status==='PASS'),'Live test did not satisfy expected counts; inspect report')
 }finally{await adapter.close()}
}
main().catch(e=>{console.error(e);fs.writeFileSync('live-migration-results.json',JSON.stringify(report,null,2));process.exitCode=1})
