// Original addWeb records can carry JSON strings or arrays. Keep a single
// portable format. Never serialize result rows, sample values or local IDs.
const {cell,indexRow} = require('./table-model.cjs')
const attrs = ['textContent','title','href','aria-label']
const selectorPattern = /^[.#]?[\w-]+(?:[.#][\w-]+)*(?:[ >]+[.#]?[\w-]+(?:[.#][\w-]+)*){0,5}$/
function list(value,max) {
    const entries = typeof value === 'string' ? JSON.parse(value) : value
    if (!Array.isArray(entries) || entries.length > max) throw Error('模板列表格式有误或超过 '+max+' 项')
    return entries
}
function string(value,max,empty=false) {
    if (typeof value !== 'string' || value.length > max || (!empty && !value.trim()))
        throw Error('请检查模板的名称、内容及字段，字符上限为 '+max)
    return value
}
function normalizePage(raw,cols) {
    function resolve(value) {
        const key = string(value,512)
        const exact = cols.find(c=>c.id === key)
        if (exact) return exact.id
        const matches = cols.filter(c=>c.key === key || c.label === key)
        // Preserve unbound keys so imported cloud templates can be rebound.
        return matches.length === 1 ? matches[0].id : key
    }
    const placeholders = list(raw.placeholders,32).map(item=>{
        const selector = string(item.selector,128).trim()
        if (!selectorPattern.test(selector)) throw Error('请选择标签、类名或 ID，可用空格或 > 连接')
        let attribute = item.attribute || 'textContent'
        if (['text','innerText','innerHTML'].includes(attribute)) attribute='textContent'
        if (!attrs.includes(attribute)) throw Error('仅支持文本、标题、无障碍标签和网页链接')
        const regs = list(item.regs ?? [],8).map(r=>({
            source:string(r.source ?? '',256,true),target:string(r.target ?? '',256,true)
        }))
        return {selector,attribute,column:resolve(item.column),regs}
    })
    if (!placeholders.length) throw Error('请至少绑定一个字段')
    const directorys = list(raw.directorys ?? [],4).map(group=>{
        const levels = list(group,4).map(item=>({column:resolve(item.column)}))
        if (!levels.length) throw Error('请设置目录字段')
        return levels
    })
    return {name:string(raw.name,100).trim(),pagehtml:string(raw.pagehtml,12000),placeholders,directorys}
}
function defaultPage(name,cols) {
    const priority=['telegram.chat','telegram.time','telegram.text','telegram.type']
    const data = cols.filter(c=>!c.key.startsWith('yunmi.'))
    const candidates = [...priority.map(k=>data.find(c=>c.key===k)).filter(Boolean),
        ...data.filter(c=>!c.key.startsWith('telegram.')), ...data]
    const selected = [...new Set(candidates)].slice(0,8)
    const escape = s=>s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
    const lines = selected.map((c,i)=>'  <div><strong>'+escape(c.label.slice(0,100))+'</strong><p class="field-'+i+'"></p></div>')
    return {name:(name||'采集结果').slice(0,100),pagehtml:['<article>',...lines,'</article>'].join('\n'),
        placeholders:selected.map((c,i)=>({selector:'.field-'+i,attribute:'textContent',column:c.id,regs:[]})),
        directorys:[]}
}
// Each directory is an independent cascading filter. A null choice is "all",
// distinct from an actual empty field. Do not persist selected data values.
function directories(rows,cols,groups,choices) {
    const byId = new Map(cols.map(c=>[c.id,c]))
    const menus = []
    let matches = rows
    groups.forEach((group,i)=>{
        let subset=rows
        group.forEach(({column},j)=>{
            const col=byId.get(column)
            if (!col) throw Error('请重新绑定目录字段')
            const values=[...new Set(subset.map(row=>cell(row,col)))].sort((a,b)=>a.localeCompare(b,'zh-CN'))
            if (values.length > 1000) throw Error('目录选项超过 1000，请换用分类字段或缩小数据范围')
            const selected=choices[i]?.[j]
            const active=values.includes(selected) ? selected : null
            menus.push({i,j,label:col.label,values,active})
            if (active!==null) {
                subset=subset.filter(row=>cell(row,col)===active)
                matches=matches.filter(row=>cell(row,col)===active)
            }
        })
    })
    return {matches,menus}
}
function projectRows(page,rows,cols) {
    const byId = new Map(cols.map(c=>[c.id,c]))
    const column = key=>{
        const col=byId.get(key)
        if (!col) throw Error('模板字段与当前数据不匹配，请重新绑定')
        return col
    }
    const fields=page.placeholders.map(p=>column(p.column))
    const paths=page.directorys.map(group=>group.map(p=>column(p.column)))
    let length=0
    return rows.map(row=>{
        const index=indexRow(row)
        const read=col=>{
            const value=cell(row,col,index)
            length+=value.length
            if (value.length>100000 || length>6000000) throw Error('模板字段过长，请缩小数据范围')
            return value
        }
        return {values:fields.map(read),paths:paths.map(group=>group.map(read))}
    })
}
module.exports={attrs,normalizePage,defaultPage,directories,projectRows}
