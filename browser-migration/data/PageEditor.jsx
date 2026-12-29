import React,{useEffect,useMemo,useRef,useState} from 'react'
import {createRoot} from 'react-dom/client'
import {attrs,normalizePage,defaultPage,directories} from './page-model.cjs'
import {renderPage} from './page-render.js'

const prefix='yunmi.page.v1.'
const captions=['文本','鼠标提示','网页链接','无障碍标签']
const pageSize=10
function savedPages() {
    return Object.keys(localStorage).filter(k=>k.startsWith(prefix)).map(k=>k.slice(prefix.length)).sort()
}
function Column({cols,value,onChange,label}) {
    return <select aria-label={label} value={value} onChange={e=>onChange(e.target.value)}>
        {!cols.some(c=>c.id===value) && <option value={value}>请重新绑定 · {value}</option>}
        {cols.map(c=><option key={c.id} value={c.id}>{c.label}</option>)}
    </select>
}

function Rules({rules,change}) {
    function move(index,delta) {
        const next=[...rules]
        next.splice(index+delta,0,...next.splice(index,1))
        change(next)
    }
    return <details>
        <summary>正则替换 · {rules.length} 条</summary>
        {rules.map(({source,target},i)=>{
            const patch=p=>change(rules.map((r,j)=>j===i?{...r,...p}:r))
            return <div className="rule-line" key={i}>
                <input placeholder="匹配表达式" aria-label="匹配表达式" maxLength={256} value={source} onChange={e=>patch({source:e.target.value})}/>
                <input placeholder="替换为" aria-label="替换为" maxLength={256} value={target} onChange={e=>patch({target:e.target.value})}/>
                <button aria-label="上移规则" disabled={!i} onClick={()=>move(i,-1)}>↑</button>
                <button aria-label="下移规则" disabled={i===rules.length-1} onClick={()=>move(i,1)}>↓</button>
                <button aria-label="删除规则" onClick={()=>change(rules.filter((_,j)=>j!==i))}>×</button>
            </div>
        })}
        <button disabled={rules.length>=8} onClick={()=>change([...rules,{source:'',target:''}])}>添加规则</button>
    </details>
}

function PageEditor({rows,cols,name,download,close}) {
    const [draft,setDraft]=useState(()=>defaultPage(name,cols))
    const [list,setList]=useState(savedPages)
    const [saved,setSaved]=useState('')
    const [choices,setChoices]=useState([])
    const [index,setIndex]=useState(0)
    const [preview,setPreview]=useState('')
    const [error,setError]=useState('')
    const [info,setInfo]=useState('')
    const [busy,setBusy]=useState(false)
    const file=useRef()
    const {placeholders,directorys}=draft
    const {matches,menus,problem}=useMemo(()=>{
        try {return directories(rows,cols,directorys,choices)}
        catch (e) {return {matches:[],menus:[],problem:e.message}}
    },[directorys,choices])
    const pages=Math.max(1,Math.ceil(matches.length/pageSize))
    function update(patch) {
        if (patch.directorys) {setChoices([]);setIndex(0)}
        setDraft({...draft,...patch})
        setInfo('')
    }
    function bind(i,patch) {
        update({placeholders:placeholders.map((p,j)=>i===j?{...p,...patch}:p)})
    }
    function group(i,levels) {
        const next=[...directorys]
        if (levels.length) next[i]=levels
        else next.splice(i,1)
        update({directorys:next})
    }
    function select(i,j,value) {
        const next=[...choices]
        next[i]=[...(next[i]||[])]
        next[i][j]=value
        next[i].length=j+1
        setChoices(next)
        setIndex(0)
    }
    // Each change invalidates in-flight renders, even if the previous worker
    // returns after a newer, simpler preview has already completed.
    useEffect(()=>{
        let active=true
        setPreview('')
        setError('')
        if (problem || !matches.length) return
        const timer=setTimeout(async()=>{
            try {
                const page=normalizePage(draft,cols)
                const start=index*pageSize
                const html=await renderPage(page,matches.slice(start,start+pageSize),cols,start)
                if (active) setPreview(html)
            } catch (e) {if (active) setError(e.message)}
        },220)
        return ()=>{active=false;clearTimeout(timer)}
    },[draft,index,matches,problem])
    async function act(fn) {
        setInfo('')
        setBusy(true)
        try {await fn()}
        catch (e) {setInfo('操作失败，'+e.message)}
        finally {setBusy(false)}
    }
    function load(raw,key='') {
        const doc=normalizePage(raw,cols)
        setSaved(key)
        setChoices([])
        setIndex(0)
        setDraft(doc)
    }
    function save() {
        const doc=normalizePage(draft,cols)
        const key=prefix+doc.name
        if (localStorage.getItem(key)!==null && !confirm('覆盖本机同名模板「'+doc.name+'」？')) return
        localStorage.setItem(key,JSON.stringify(doc))
        setList(savedPages())
        setSaved(doc.name)
        setInfo('已保存模板，未保存数据行')
    }
    function remove() {
        if (!saved || !confirm('删除本机模板「'+saved+'」？采集结果将保留。')) return
        localStorage.removeItem(prefix+saved)
        setList(savedPages())
        setSaved('')
        setInfo('已删除模板，当前草稿仍可编辑')
    }
    async function publish() {
        const page=normalizePage(draft,cols)
        const html=await renderPage(page,matches,cols)
        download(new Blob([html],{type:'text/html;charset=utf-8'}),'yunmi-page.html')
        setInfo('已导出 '+matches.length+' 条，请妥善保管含采集内容的网页')
    }
    return <>
        <div className="page-top">
            <h2>网页模板</h2>
            <strong>{rows.length} 条来源 · {matches.length} 条匹配</strong>
            <button className="publish" disabled={!preview||busy} onClick={()=>act(publish)}>导出离线网页</button>
            <button onClick={close} disabled={busy}>关闭</button>
        </div>
        <fieldset disabled={busy} className="page-work">
            <div className="page-config">
                <div className="toolbar">
                    <select aria-label="本机网页模板" value={saved} onChange={e=>{
                        const key=e.target.value
                        act(()=>load(key?JSON.parse(localStorage.getItem(prefix+key)):defaultPage(name,cols),key))
                    }}>
                        <option value="">默认模板</option>
                        {list.map(key=><option key={key}>{key}</option>)}
                    </select>
                    <button onClick={()=>act(save)}>保存模板</button>
                    <button disabled={!saved} onClick={()=>act(remove)}>删除模板</button>
                    <button onClick={()=>file.current.click()}>导入模板</button>
                    <input hidden type="file" accept=".json" ref={file} onChange={e=>{
                        const item=e.target.files[0]
                        e.target.value=''
                        if (item) act(async()=>{
                            if (item.size>512*1024) throw Error('模板文件不能超过 512 KiB')
                            load(JSON.parse(await item.text()))
                            setInfo('已导入草稿，保存后可在本机复用')
                        })
                    }}/>
                    <button onClick={()=>act(()=>download(new Blob([JSON.stringify(normalizePage(draft,cols),null,2)],
                        {type:'application/json'}),'yunmi-template.json'))}>导出模板</button>
                    <button onClick={()=>act(()=>load(defaultPage(name,cols)))}>重置草稿</button>
                </div>
                <label>网页标题与模板名称<input maxLength={100} value={draft.name} onChange={e=>update({name:e.target.value})}/></label>
                <label>单条记录 HTML<textarea spellCheck={false} maxLength={12000} value={draft.pagehtml}
                    onChange={e=>update({pagehtml:e.target.value})}/></label>
                <p>每条记录重复一次。用标签名、.类名 或 #ID 绑定字段。链接请绑定到 a 标签。</p>
                <h3>字段绑定</h3>
                {placeholders.map((p,i)=><div key={i} className="binding">
                    <div className="binding-line">
                        <input aria-label={'元素选择器 '+(i+1)} value={p.selector} maxLength={128} onChange={e=>bind(i,{selector:e.target.value})}/>
                        <select aria-label={'属性 '+(i+1)} value={p.attribute} onChange={e=>bind(i,{attribute:e.target.value})}>
                            {attrs.map((a,k)=><option key={a} value={a}>{captions[k]}</option>)}
                        </select>
                        <Column label={'字段 '+(i+1)} cols={cols} value={p.column} onChange={column=>bind(i,{column})}/>
                        <button aria-label={'移除绑定 '+(i+1)} onClick={()=>update({placeholders:placeholders.filter((_,j)=>j!==i)})}>×</button>
                    </div>
                    <Rules rules={p.regs} change={regs=>bind(i,{regs})}/>
                </div>)}
                <button disabled={placeholders.length>=32} onClick={()=>update({placeholders:[...placeholders,
                    {selector:'',column:cols[0].id,attribute:'textContent',regs:[]}]})}>添加绑定</button>
                <h3>目录设置</h3>
                <p>每组可逐级筛选。导出的目录链接可跳转到对应记录。</p>
                {directorys.map((levels,i)=><div key={i} className="binding toolbar">
                    <strong>目录 {i+1}</strong>
                    {levels.map(({column},j)=><span key={j}>
                        <Column cols={cols} label={'目录 '+(i+1)+' 第 '+(j+1)+' 级'} value={column}
                            onChange={key=>group(i,levels.map((l,k)=>j===k?{column:key}:l))}/>
                        <button aria-label="删除目录层级" onClick={()=>group(i,levels.filter((_,k)=>k!==j))}>×</button>
                    </span>)}
                    <button disabled={levels.length>=4} onClick={()=>group(i,[...levels,{column:cols[0].id}])}>添加下级</button>
                    <button onClick={()=>group(i,[])}>删除目录</button>
                </div>)}
                <button disabled={directorys.length>=4} onClick={()=>group(directorys.length,[{column:cols[0].id}])}>添加目录</button>
            </div>
            <div className="page-preview">
                <div className="toolbar">
                    <strong>分页预览</strong>
                    <button disabled={!index} onClick={()=>setIndex(index-1)}>上一页</button>
                    <span>{index+1} / {pages}</span>
                    <button disabled={index+1>=pages} onClick={()=>setIndex(index+1)}>下一页</button>
                </div>
                {!!menus.length && <div className="toolbar">
                    {menus.map(({i,j,label,values,active})=><label key={i+'-'+j}>{label}
                        <select aria-label={'筛选目录 '+(i+1)+' 第 '+(j+1)+' 级'} value={values.indexOf(active)}
                            onChange={e=>select(i,j,values[Number(e.target.value)]??null)}>
                            <option value="-1">全部</option>
                            {values.map((v,n)=><option key={n} value={n}>{v.slice(0,100)||'（空）'}</option>)}
                        </select>
                    </label>)}
                    <button onClick={()=>{setChoices([]);setIndex(0)}}>清空目录筛选</button>
                </div>}
                <p>每页预览 {pageSize} 条。导出包含全部匹配记录，最多 2000 条，媒体仅显示路径。</p>
                <div role="status" className={problem||error||info.startsWith('操作失败')?'error':''}>
                    {(info.startsWith('操作失败') && info) || problem || error || info || (!matches.length?'没有匹配数据':!preview?'生成预览中…':'')}
                </div>
                {preview && <iframe title="网页预览" sandbox="" srcDoc={preview}/>}
            </div>
        </fieldset>
    </>
}

export function openPageEditor(options) {
    const dialog=document.createElement('dialog')
    dialog.className='page-editor'
    document.body.append(dialog)
    const root=createRoot(dialog)
    dialog.onclose=()=>{root.unmount();dialog.remove()}
    root.render(<PageEditor {...options} close={()=>dialog.close()}/>)
    dialog.showModal()
}
