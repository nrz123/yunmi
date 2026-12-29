const {createHash}=require('node:crypto')

function validateScroll(config) {
    if (typeof config.containerXPath!=='string' || config.containerXPath.length>2048)
        throw Error('请检查滚动区域 XPath，整页滚动时留空')
    if (!['bottom','screen'].includes(config.distance)) throw Error('滚动方式无效')
    if (typeof config.keyAttribute!=='string' ||
        (config.keyAttribute && !/^(?:id|href|aria-posinset|data-[a-z0-9._:-]{1,80})$/i.test(config.keyAttribute)))
        throw Error('唯一标识应为 id、href、aria-posinset 或 data-* 属性名')
}

// Re-evaluate the actual row paths after every scroll. Virtual lists can
// rebind an existing DOM node to an entirely different record.
async function snapshot(page,list,{keyAttribute,containerXPath}) {
    const {rows,bottom,top}=await page.evaluate(({list,keyAttribute,xpath})=>{
        const dom=YunmiDOM.create()
        const nodes=new Set()
        for (const xpath of list) {
            if (!xpath) continue
            for (const node of dom.getNodes(xpath)) if (node.nodeType===1) nodes.add(node)
        }
        if (nodes.size>10000) throw Error('滚动列表过长，请缩小范围')
        const records=[]
        // Cache sibling positions for the current DOM snapshot only.
        const positions=new Map(),paths=new Map()
        function path(node) {
            if (!node) return ''
            if (paths.has(node)) return paths.get(node)
            const parent=node.parentElement
            if (parent && !positions.has(node)) {
                const counts=new Map()
                for (const child of parent.children) {
                    const n=(counts.get(child.tagName)||0)+1
                    counts.set(child.tagName,n)
                    positions.set(child,n)
                }
            }
            const result=path(parent)+'/'+node.tagName+'['+(positions.get(node)||1)+']'
            paths.set(node,result)
            return result
        }
        const occurrences=new Map()
        for (const node of nodes) {
            const text=(node.innerText??node.textContent).trim()
            const link=node.matches('a')?node:node.querySelector('a')
            const img=node.matches('img')?node:node.querySelector('img')
            const content=[text,link?.href,text?'':img?.src]
            const key=keyAttribute ? node.getAttribute(keyAttribute)?.trim() : JSON.stringify(content)
            if (!key) throw Error('列表项缺少唯一标识属性 '+keyAttribute)
            const occurrence=(occurrences.get(key)||0)+1
            if (keyAttribute && occurrence>1) throw Error('列表中存在重复的唯一标识，请更换属性')
            occurrences.set(key,occurrence)
            records.push({path:path(node),key,occurrence,content:keyAttribute?content:null})
        }
        const scroller=xpath?dom.getNodes(xpath)[0]:document.scrollingElement
        const bottom=scroller ? scroller.scrollHeight-scroller.clientHeight : null
        return {rows:records,bottom,top:scroller?.scrollTop}
    },{list,keyAttribute,xpath:containerXPath.trim()})
    const signature=createHash('sha256').update(JSON.stringify(rows)).digest('hex')
    return {signature,rows,bottom,top}
}

async function move(page,{containerXPath,distance}) {
    return page.evaluateHandle(({xpath,distance})=>{
        const matches=xpath ? YunmiDOM.create().getNodes(xpath) : [document.scrollingElement]
        if (matches.length!==1 || !(matches[0] instanceof Element))
            throw Error('滚动区域必须匹配一个元素，整页滚动时留空')
        const node=matches[0]
        const old=node.scrollTop
        const step=Math.max(1,Math.floor(node.clientHeight*0.8))
        const top=distance==='screen'?old+step:node.scrollHeight
        // If the viewport is anchored on a footer, inserting rows above
        // it can scroll to the new bottom and start another load by itself.
        const style=node.style
        const hadStyle=node.hasAttribute('style')
        const value=style.getPropertyValue('overflow-anchor')
        const priority=style.getPropertyPriority('overflow-anchor')
        const restore=()=>{
            if (style.overflowAnchor!=='none' || style.getPropertyPriority('overflow-anchor')!=='important') return
            style.setProperty('overflow-anchor',value,priority)
            if (!hadStyle && !node.getAttribute('style')) node.removeAttribute('style')
        }
        style.setProperty('overflow-anchor','none','important')
        try {
            node.scrollTo({top,behavior:'instant'})
            return {restore,canContinue:node.scrollTop>old && node.scrollTop+node.clientHeight<node.scrollHeight-1}
        } catch(error) {
            restore()
            throw error
        }
    },{xpath:containerXPath.trim(),distance})
}

function check(signal) {
    if (signal?.aborted) throw Error('TASK_CANCELLED')
}

async function waitForRows(page,list,config,current,signal) {
    check(signal)
    const movement=await move(page,config)
    try {
        const canContinue=await movement.evaluate(state=>state.canContinue)
        return await settleRows(page,list,config,current,signal,canContinue)
    } finally {
        // A navigation or cancellation may have disposed the original document.
        await movement.evaluate(state=>state.restore()).catch(()=>{})
        await movement.dispose().catch(()=>{})
    }
}

async function settleRows(page,list,config,current,signal,canContinue) {
    const end=Date.now()+config.timeout*1000
    let candidate
    // A screen can lie wholly inside the already rendered portion. Continue
    // moving in this case, but wait the full idle timeout at the bottom.
    const early=Date.now()+450
    while (Date.now()<end) {
        await page.waitForTimeout(150)
        check(signal)
        const next=await snapshot(page,list,config)
        if (!next.rows.length || next.signature===current.signature) {
            candidate=null
            if (canContinue && next.rows.length && Date.now()>=early) return next
            continue
        }
        // The rows may already be in place while a loading indicator is
        // shrinking. Scrolling before it settles lets the browser clamp the
        // offset to each new bottom and repeatedly fire the site's handler.
        if (next.bottom!==null && next.signature===candidate?.signature && next.bottom===candidate.bottom)
            return next
        candidate=next
    }
    if (candidate) return 'stalled'
    return null
}

async function* scrollList(adapter,list,config,signal,onPage,onStop) {
    const windows=new Set()
    const page=adapter.page
    const seen=new Map()
    check(signal)
    if (!(await adapter.xpaths(list)).length) return
    let current=await snapshot(page,list,config)
    for (let round=1;current;round++) {
        check(signal)
        const added=[]
        for (const {path,key,occurrence} of current.rows) {
            if (occurrence<=(seen.get(key)||0)) continue
            seen.set(key,occurrence)
            added.push(path)
        }
        // Overlap is expected when stepping through a long, pre-rendered list.
        // A return to the same rows AND position without new IDs is a cycle.
        const windowKey=current.top+'|'+current.bottom+'|'+current.signature
        if (!added.length && windows.has(windowKey)) return onStop('repeatedPage')
        windows.add(windowKey)
        onPage(round,{scrollRound:round,added:added.length})
        if (added.length) yield added
        if (round>=config.maxPages) return
        if (adapter.page!==page) throw Error('子流程已切换页面，请在滚动前返回列表')
        current=await waitForRows(page,list,config,current,signal)
        if (current==='stalled') return onStop('stalledList')
    }
}

module.exports={validateScroll,scrollList}
