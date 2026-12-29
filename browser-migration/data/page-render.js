import {projectRows} from './page-model.cjs'

const allowedTags=new Set(('article section header footer main div h1 h2 h3 h4 h5 h6 p span em strong b i u small '+
    'a time blockquote pre code ul ol li dl dt dd br hr table thead tbody tr td th figure figcaption').split(' '))
const attributes=new Set(['id','class','title','aria-label'])
const style=`
*{box-sizing:border-box}body{background:#f4f6fa;color:#192c42;margin:0 auto;max-width:980px;padding:20px;font:15px/1.65 system-ui,sans-serif;overflow-wrap:anywhere}
h1{font-size:24px;margin:0 0 6px}h2,h3,p{margin:0 0 10px}p,pre,blockquote,td{white-space:pre-wrap}strong,small,dt{color:#526783;font-size:13px}
a{color:#1458af}nav,.record{background:white;border:1px solid #dce4ef;padding:18px;margin-top:14px;border-radius:10px}
nav a{margin-right:8px}nav summary{cursor:pointer;font-weight:bold}nav div{margin:6px 0}.record{border-left:4px solid #3574ba;scroll-margin:10px}
.record:target{border-color:#16867f}.record>small:first-child{float:right;margin-left:12px}
td,th{padding:6px 10px;border:1px solid #dce4ef}table{border-collapse:collapse;max-width:100%}
`
function el(tag,text) {
    const node=document.createElement(tag)
    if (text!=null) node.textContent=text
    return node
}

// Parse only in inert template content. Never mount imported nodes in the
// extension. Reject active elements, CSS, static links and all resource URLs.
function compile({pagehtml,placeholders}) {
    const template=el('template')
    template.innerHTML=pagehtml
    const nodes=[...template.content.querySelectorAll('*')]
    if (!nodes.length || nodes.length>128) throw Error('每条模板需包含 1 至 128 个 HTML 元素')
    for (const node of nodes) {
        if (node.namespaceURI!=='http://www.w3.org/1999/xhtml' || !allowedTags.has(node.localName))
            throw Error('不支持的模板标签 '+node.localName)
        for (const attr of node.attributes) {
            if (!attributes.has(attr.name)) throw Error('不支持模板属性 '+attr.name+'，请通过字段绑定添加链接')
        }
    }
    const targets=placeholders.map(({selector,attribute})=>{
        const matches=[...template.content.querySelectorAll(selector)]
        if (!matches.length) throw Error('未找到模板元素 '+selector)
        if (attribute==='href' && matches.some(n=>n.localName!=='a')) throw Error('网页链接只能绑定到 a 标签')
        return matches.map(n=>nodes.indexOf(n))
    })
    const occupied=new Set()
    targets.forEach((indices,i)=>{
        for (const index of indices) {
            const key=index+'-'+placeholders[i].attribute
            if (occupied.has(key)) throw Error('同一元素的同一属性不能重复绑定')
            occupied.add(key)
            if (placeholders[i].attribute==='textContent' && nodes[index].children.length)
                throw Error('文本请绑定到不含子元素的标签')
        }
    })
    return {size:nodes.length,render(values){
        const fragment=template.content.cloneNode(true)
        const copy=fragment.querySelectorAll('*')
        for (const node of copy) node.removeAttribute('id')
        targets.forEach((indices,i)=>{
            const {attribute}=placeholders[i]
            const value=values[i]
            for (const index of indices) {
                const node=copy[index]
                if (attribute==='textContent') node.textContent=value
                else if (attribute==='href') {
                    if (!value.trim()) continue
                    let url
                    try { url=new URL(value) } catch {}
                    if (!url || !['https:','http:'].includes(url.protocol) || url.username || url.password)
                        throw Error('链接字段仅支持无账号密码的完整 HTTP(S) 地址')
                    node.setAttribute('href',url.href)
                    node.setAttribute('rel','noopener noreferrer')
                    node.setAttribute('target','_blank')
                } else node.setAttribute(attribute,value)
            }
        })
        return fragment
    }}
}

function transform(rows,rules) {
    if (!rules.some(r=>r.length)) return rows
    return new Promise((resolve,reject)=>{
        const worker=new Worker('page-worker.js')
        const finish=(error,result)=>{
            clearTimeout(timer)
            worker.terminate()
            if (error) reject(Error(error))
            else resolve(result)
        }
        const timer=setTimeout(()=>finish('正则处理超时，请简化规则或缩小范围'),2500)
        worker.onmessage=({data})=>finish(data.error,data.rows)
        worker.onerror=()=>finish('无法运行正则处理，请检查插件版本')
        worker.postMessage({rows,rules})
    })
}

function directory(group,rows,i,cols,offset) {
    const box=el('details')
    box.open=true
    box.append(el('summary',group.map(p=>cols.find(c=>c.id===p.column).label).join(' / ')))
    const groups=new Map()
    rows.forEach((row,j)=>{
        const key=JSON.stringify(row.paths[i])
        if (!groups.has(key)) groups.set(key,[])
        groups.get(key).push(j+offset+1)
    })
    for (const [key,indices] of groups) {
        const item=el('div')
        item.append(el('strong',JSON.parse(key).map(v=>v||'（空）').join(' / ')+'  '))
        for (const index of indices) {
            const link=el('a','#'+index)
            link.href='#row-'+index
            item.append(link)
        }
        box.append(item)
    }
    return box
}

export async function renderPage(page,rows,cols,offset=0) {
    if (!rows.length) throw Error('没有符合条件的数据')
    if (rows.length>2000) throw Error('单个网页最多 2000 条，请先筛选')
    const layout=compile(page)
    if (rows.length*layout.size>80000) throw Error('页面过大，请减少模板元素或筛选数据')
    const records=await transform(projectRows(page,rows,cols),page.placeholders.map(p=>p.regs))
    const head=el('head'),body=el('body')
    const charset=el('meta'),policy=el('meta'),viewport=el('meta')
    charset.setAttribute('charset','utf-8')
    policy.httpEquiv='Content-Security-Policy'
    policy.content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'"
    viewport.name='viewport'
    viewport.content='width=device-width,initial-scale=1'
    head.append(charset,policy,viewport,el('title',page.name),el('style',style))
    body.append(el('h1',page.name),el('small','云觅 · '+records.length+' 条记录'))
    if (page.directorys.length) {
        const nav=el('nav')
        page.directorys.forEach((group,i)=>nav.append(directory(group,records,i,cols,offset)))
        body.append(nav)
    }
    let size=body.outerHTML.length
    records.forEach(({values},i)=>{
        const number=offset+i+1
        const item=el('section')
        item.className='record'
        item.id='row-'+number
        item.append(el('small','#'+number),layout.render(values))
        size+=item.outerHTML.length
        if (size>12000000) throw Error('网页内容过大，请先筛选')
        body.append(item)
    })
    return '<!doctype html><html lang="zh-CN">'+head.outerHTML+body.outerHTML+'</html>'
}
