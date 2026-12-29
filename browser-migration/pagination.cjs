// Optional pagination for an existing top-level element list. A new URL
// alone does not prove a delayed list has changed, so compare the rows too.
const {checkPage}=require('./page-state.cjs')
const {createHash}=require('node:crypto')
const {validateScroll,scrollList}=require('./scroll-list.cjs')

function validatePagination(config) {
    if (!config || ![undefined,'next','scroll'].includes(config.mode)) throw Error('不支持的翻页方式')
    if (config.mode==='scroll') validateScroll(config)
    else if (typeof config.xpath!=='string' || !config.xpath.trim() || config.xpath.length>2048)
        throw Error('请配置下一页按钮的 XPath')
    if (!Number.isInteger(config.maxPages) || config.maxPages<1 || config.maxPages>100)
        throw Error('采集页数应为 1 至 100')
    if (!Number.isInteger(config.timeout) || config.timeout<1 || config.timeout>60)
        throw Error('翻页等待上限应为 1 至 60 秒')
}

async function snapshot(page,list) {
    const {targets,values}=await page.evaluate(list=>{
        const dom=YunmiDOM.create()
        const entries=dom.listEntries(list)
        const targets=entries.map(entry=>entry.path)
        const values=entries.map(({node})=>{
            const link=node.matches('a')?node:node.querySelector('a')
            const img=node.matches('img')?node:node.querySelector('img')
            return [node.getAttribute('data-id')||node.id,(node.innerText??node.textContent).trim(),link?.href,img?.src]
        })
        return {targets,values}
    },list)
    const signature=createHash('sha256').update(JSON.stringify(values)).digest('hex')
    return {targets,signature}
}

async function advance(page,list,config,previous,signal,replay) {
    const next=page.locator('xpath='+config.xpath)
    const count=await next.count()
    if (!count) return null
    if (count>1) throw Error('下一页匹配多个元素，请缩小 XPath 范围')
    if (!await next.isVisible() || !await next.isEnabled()) return null
    if (await next.evaluate(el=>Boolean(el.closest('[disabled],[aria-disabled="true"],.disabled')))) return null
    if (await next.evaluate(el=>el.closest('a')?.target==='_blank')) throw Error('自动翻页仅支持在当前标签页打开下一页')
    signal?.throwIfAborted()
    const timeout=config.timeout*1000
    if (replay) {
        // Rediscover ordinary next-page links in the current document. Never
        // repeat a script, button click, form submit or cross-site redirect.
        const url=await next.evaluate(el=>{
            const anchor=el.closest('a[href]')
            if (!anchor || anchor.hasAttribute('onclick') || anchor.hasAttribute('download') ||
                anchor.origin!==location.origin || anchor.username || anchor.password) return null
            const href=new URL(anchor.href)
            if (!/^https?:$/.test(href.protocol) || href.href.split('#')[0]===location.href.split('#')[0]) return null
            return href.href
        })
        if (!url) throw Error('无法安全重放脚本或按钮翻页，已保留断点。请检查任务后选择从头运行')
        const response=await page.goto(url,{timeout,waitUntil:'domcontentloaded'})
        if (response?.status()>=400 || new URL(page.url()).origin!==new URL(url).origin)
            throw Error('无法恢复原列表页面，已保留断点')
    } else await next.click({timeout})
    const end=Date.now()+timeout
    let candidate
    while (Date.now()<end) {
        if (signal?.aborted) throw Error('TASK_CANCELLED')
        await page.waitForTimeout(150)
        let current
        try { current=await snapshot(page,list) }
        catch (e) {
            if (/Execution context was destroyed|Cannot find context/.test(e.message)) continue
            throw e
        }
        if (!current.targets.length || current.signature===previous) {candidate=null;continue}
        if (candidate===current.signature) { await checkPage(page);return current }
        candidate=current.signature
    }
    await checkPage(page)
    return 'stalled'
}

async function* pages(adapter,list,config,signal,onPage,onStop=()=>{},web) {
    if (config===undefined) {
        const targets=await adapter.xpaths(list)
        if (!web) { yield targets; return }
        await checkPage(adapter.page)
        if (!targets.length) return
        const current=await snapshot(adapter.page,list)
        yield current.targets.slice(web.batch(1,current.signature,current.targets.length))
        return
    }
    validatePagination(config)
    if (config.mode==='scroll') {
        yield* scrollList(adapter,list,config,signal,onPage,onStop,web)
        return
    }
    const page=adapter.page
    const seen=new Set()
    const initial=await adapter.xpaths(list)
    if (web) await checkPage(page)
    if (!initial.length) return
    let current=await snapshot(page,list)
    for (let n=1;current && current.targets.length;n++) {
        if (seen.has(current.signature)) return onStop('repeatedPage')
        seen.add(current.signature)
        onPage(n)
        const skip=web?.batch(n,current.signature,current.targets.length)||0
        yield current.targets.slice(skip)
        if (n===config.maxPages) return
        if (page!==adapter.page) throw Error('子流程已切换页面，请在翻页前返回列表')
        // A partly read page cannot have triggered its next action yet.
        const replay=n<web?.replayThrough || (n===web?.replayThrough && skip===current.targets.length)
        current=await advance(page,list,config,current.signature,signal,replay)
        if (current==='stalled') return onStop('stalledList')
    }
}

module.exports={pages,validatePagination}
