/* Shared DOM implementation, no privileged browser APIs or browser identity changes. */
(function (global) {
'use strict'
function create(emit = () => {}) {
const getNodes = xpath => {
    let result = document.evaluate(xpath, document, null, XPathResult.ORDERED_NODE_SNAPSHOT_TYPE, null)
    let arr = []
    for (var i = 0; i < result.snapshotLength; i++) {
        arr.push(result.snapshotItem(i))
    }
    return arr
}
let nodeXPath = node => {
    let XPath = []
    for (let p = node; p != document; p = p.parentNode) {
        let children = p.parentNode.children
        let index = 1
        for (let i = 0; i < children.length; i++) {
            if (children[i] == p) break
            if (children[i].tagName == p.tagName) index++
        }
        const { tagName, id, className } = p
        XPath.unshift({ tagName: tagName, index: index, id: id, className: typeof (className) == 'string' ? className.split(' ').filter(x => x) : [] })
    }
    return XPath
}
// IDs are valid anchors only before a generalized (repeated) segment.
// Relative field paths must never restart from a descendant's unique ID.
function literal(value) {
    const s=String(value)
    if(!s.includes("'"))return "'"+s+"'"
    if(!s.includes('"'))return '"'+s+'"'
    return 'concat('+s.split("'").map(v=>"'"+v+"'").join(',"\'",')+')'
}
function segment(x,withClass=false){
    let s='/'+x.tagName+(x.index?'['+x.index+']':'')
    if(withClass&&!x.index)for(const c of x.className||[]){
        s+='[contains(concat(" ",normalize-space(@class)," "),'+literal(' '+c+' ')+')]'
    }
    return s
}
function toXPath(path){
    let s='', generalized=false
    for(const x of path){
        if(!x.index)generalized=true
        if(x.id&&!generalized)s='//'+x.tagName+'[@id='+literal(x.id)+']'
        else s+=segment(x,true)
    }
    return s
}
const relativeXPath=path=>path.map(x=>segment(x)).join('')
let paused = false
let selects = new Set()
let similarity = new Set()
let absXPaths = []
let loopXPath = []
let relXPaths = []
let useLoop = false
const originals=new Map()
// Construct the style on a detached element. Mutating node.style directly
// can cause Chromium's lazy CSSOM synchronization to leave an empty attribute
// after removeAttribute, especially after repeated hover transitions.
function styleOf(attr){
    const style=document.createElement('span').style
    style.cssText=attr??''
    return style
}
function paint(node,kind){
    const attr=node.getAttribute('style'),s=styleOf(attr)
    let record=originals.get(node)
    if(!record){
        record={attr,last:attr,changed:false,properties:new Map()}
        originals.set(node,record)
    }else if(attr!==record.last)record.changed=true
    const put=(name,value)=>{
        const current=[s.getPropertyValue(name),s.getPropertyPriority(name)]
        let p=record.properties.get(name)
        if(!p||current[0]!==p.applied[0]||current[1]!==p.applied[1]){
            p={before:current,applied:current}
            record.properties.set(name,p)
        }
        s.setProperty(name,value,'important')
        p.applied=[s.getPropertyValue(name),s.getPropertyPriority(name)]
    }
    if(kind==='hover'){
        put('background-image','radial-gradient(ellipse, rgba(51, 186, 255, 0.5), rgba(71, 180, 234, 0.5))')
    }else{
        put('background-image','none')
        put('background-color',kind==='similar'?'#FFEDED':'#E5F5E9')
        put('outline-width','1px')
        put('outline-style',kind==='similar'?'dashed':'solid')
        put('outline-color',kind==='similar'?'#FF5050':'#00A23B')
    }
    node.setAttribute('style',s.cssText)
    record.last=node.getAttribute('style')
}
function restore(node){
    const record=originals.get(node)
    if(!record)return
    originals.delete(node)
    const attr=node.getAttribute('style')
    if(!record.changed&&attr===record.last){
        if(record.attr===null)node.removeAttribute('style')
        else node.setAttribute('style',record.attr)
        return
    }
    // Preserve unrelated inline-style changes made by the website itself.
    const s=styleOf(attr)
    for(const [name,p] of record.properties){
        if(s.getPropertyValue(name)===p.applied[0]&&s.getPropertyPriority(name)===p.applied[1]){
            if(p.before[0])s.setProperty(name,p.before[0],p.before[1])
            else s.removeProperty(name)
        }
    }
    if(!s.cssText&&record.attr===null)node.removeAttribute('style')
    else node.setAttribute('style',s.cssText)
}
const equalXPath=(a,b)=>a.length===b.length&&a.every((x,i)=>x.tagName===b[i].tagName&&x.index===b[i].index)
function initloop(){
    loopXPath=[]
    if(absXPaths.length<2)return
    let len=0
    for(let j=0;j<absXPaths[0].length;j++){
        const parts=absXPaths.map(p=>p[j])
        if(parts.some(x=>!x||x.tagName!==parts[0].tagName))break
        const first=parts[0]
        const index=parts.every(x=>x.index===first.index)?first.index:undefined
        const id=parts.every(x=>x.id===first.id)?first.id:undefined
        const className=first.className.filter(c=>parts.every(x=>x.className.includes(c)))
        if(index===undefined)len=j+1
        loopXPath.push({tagName:first.tagName,index,id,className})
    }
    // No repeated structural position was demonstrated.
    loopXPath.length=len
}
// Learn only structural markers shared by at least two example rows.
const markers=['data-testid','data-field','itemprop','class']
function matchesIn(row,{tag,attribute,value}) {
    return Array.from(row.getElementsByTagName(tag)).filter(node=>
        attribute==='class'?node.classList.contains(value):node.getAttribute(attribute)===value)
}
function fieldHints(rows,paths) {
    if (rows.length<2) return []
    rows=rows.slice(0,8)
    return paths.map(path=>{
        if (!path) return null
        const sample=rows.map(row=>document.evaluate('.'+path,row,null,XPathResult.FIRST_ORDERED_NODE_TYPE,null).singleNodeValue)
        if (sample.some(el=>!el)) return null
        const first=sample[0],tag=first.tagName
        for (const attribute of markers) {
            const values=attribute==='class'?[...first.classList].slice(0,6):[first.getAttribute(attribute)]
            for (const value of values) {
                if (!value || value.length>96) continue
                const hint={path,tag,attribute,value}
                if (rows.every((row,i)=>{
                    const found=matchesIn(row,hint)
                    return found.length===1 && found[0]===sample[i]
                })) return hint
            }
        }
        return null
    })
}
// A second selection made after saving the first column has a document
// XPath. Translate it in the live DOM before appending it to an existing row.
function inRows(list,selection) {
    const rows=new Set(list.flatMap(path=>getNodes(path)))
    if (!rows.size) throw Error('当前元素列表未匹配到行，请检查网页和列表设置')
    if (selection.useLoop) {
        const selected=getNodes(selection.loopXPath)
        if (rows.size!==selected.length || selected.some(row=>!rows.has(row)))
            throw Error('选中的元素属于另一组列表，请先选择上级网页节点')
        return selection
    }
    const paths=new Set()
    for (const xpath of selection.absXPaths) {
        const matches=getNodes(xpath)
        if (matches.length!==1) throw Error('选中元素已变化，请重新选择')
        const node=matches[0]
        let row=node
        while(row&&!rows.has(row)) row=row.parentElement
        if(!row) throw Error('选中元素不在当前列表内，请选择上级网页节点后再添加')
        paths.add(relativeXPath(nodeXPath(node).slice(nodeXPath(row).length)))
    }
    const relXPaths=[...paths]
    return {useLoop:true,relXPaths,fieldHints:fieldHints([...rows],relXPaths)}
}
function emitSelection(){
    emit({
        absXPaths:absXPaths.map(toXPath),
        loopXPath:toXPath(loopXPath),
        relXPaths:relXPaths.map(relativeXPath),
        fieldHints:useLoop?fieldHints(getNodes(toXPath(loopXPath)),relXPaths.map(relativeXPath)):[],
        useLoop,
        similarityCount:similarity.size
    })
}
function addSelected(node){
    selects.add(node)
    paint(node,'selected')
}
function collectSimilar(){
    for(const node of similarity)restore(node)
    similarity.clear()
    initloop()
    if(!loopXPath.length)return
    const prefix=toXPath(loopXPath)
    for(const abs of absXPaths){
        const rel=relativeXPath(abs.slice(loopXPath.length))
        for(const node of getNodes(prefix+rel)){
            if(node instanceof Element&&!selects.has(node)&&!similarity.has(node)){
                similarity.add(node)
                paint(node,'similar')
            }
        }
    }
}
function selectSimilar(){
    if(!similarity.size||!loopXPath.length)return false
    useLoop=true
    for(const node of similarity)addSelected(node)
    similarity.clear()
    for(const abs of absXPaths){
        const rel=abs.slice(loopXPath.length)
        if(!relXPaths.some(x=>equalXPath(x,rel)))relXPaths.push(rel)
    }
    absXPaths=[]
    emitSelection()
    return true
}
function stopevent(e){
    e.stopPropagation()
    e.preventDefault()
    return false
}
function targetOf(e){
    const node=e.target
    return node instanceof Element&&node.getRootNode()===document?node:null
}
function mouseover(e){
    if(paused)return
    const target=targetOf(e)
    if(!target)return
    if(!selects.has(target)&&!similarity.has(target))paint(target,'hover')
    return stopevent(e)
}
function mouseout(e){
    if(paused)return
    const target=targetOf(e)
    if(!target)return
    if(!selects.has(target)&&!similarity.has(target))restore(target)
    return stopevent(e)
}
function click(e){
    if(paused)return
    const target=targetOf(e)
    if(!target)return
    stopevent(e)
    if(selects.has(target))return false
    if(similarity.has(target)){
        selectSimilar()
        return false
    }
    const xpath=nodeXPath(target)
    addSelected(target)
    if(useLoop){
        const prefix=toXPath(loopXPath)
        const roots=getNodes(prefix)
        const row=roots.find(n=>n===target||n.contains(target))
        if(row){
            const rel=xpath.slice(nodeXPath(row).length)
            if(!relXPaths.some(x=>equalXPath(x,rel)))relXPaths.push(rel)
            for(const node of getNodes(prefix+relativeXPath(rel)))if(node instanceof Element)addSelected(node)
        }else absXPaths.push(xpath)
    }else{
        absXPaths.push(xpath)
        collectSimilar()
    }
    emitSelection()
    return false
}
function clear(){
    for(const node of originals.keys())restore(node)
    selects.clear()
    similarity.clear()
    absXPaths=[]
    loopXPath=[]
    relXPaths=[]
    useLoop=false
}
let setListener = document => {
    document.removeEventListener('mouseover', mouseover, true)
    document.removeEventListener('mouseout', mouseout, true)
    document.removeEventListener('click', click, true)
    document.addEventListener('mouseover', mouseover, true)
    document.addEventListener('mouseout', mouseout, true)
    document.addEventListener('click', click, true)
}
let removeListener = document => {
    document.removeEventListener('mouseover', mouseover, true)
    document.removeEventListener('mouseout', mouseout, true)
    document.removeEventListener('click', click, true)
}
let clearListener = document => {
    removeListener(document)
    clear()
}

function listEntries(list) {
    const nodes=new Set()
    for (const xpath of list) {
        if (!xpath) continue
        for (const node of getNodes(xpath)) if (node.nodeType===1) nodes.add(node)
    }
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
    return Array.from(nodes,node=>({node,path:path(node)}))
}
function xpaths(list) {
    return listEntries(list).map(entry=>entry.path)
}
function image(node) {
    const canvas = document.createElement('canvas')
    canvas.width = node.naturalWidth || node.videoWidth || 0
    canvas.height = node.naturalHeight || node.videoHeight || 0
    if (!canvas.width || !canvas.height) throw new Error('MEDIA_NOT_READY')
    canvas.getContext('2d').drawImage(node, 0, 0)
    return canvas.toDataURL()
}
// A click often lands on a poster or playback control layered above <video>.
// Stay within the selected row, and never pick the first of several players.
function mediaTarget(node,scope='') {
    const direct=node.closest('video,audio')
    if(direct)return {media:direct}
    const link=node.closest('a[href]')
    if(link && /\.(mp4|m4v|webm|mov|ogv|mkv|avi|mp3|wav|m4a|ogg|m3u8|mpd)$/i.test(link.pathname))return {media:link}
    const row=scope?getNodes(scope)[0]:null
    let box=node
    for(let depth=0;box&&depth<=5;depth++,box=box.parentElement){
        if(depth && box.matches('body,html,main'))break
        const candidates=box.querySelectorAll('video,audio')
        if(candidates.length>1)return {status:'ambiguous_media'}
        if(candidates.length===1){
            const media=candidates[0]
            if(!depth || /player|video|media/i.test(box.id+' '+box.getAttribute('class')) || box.matches('figure,[data-player]'))
                return {media}
            const a=node.getBoundingClientRect(),b=media.getBoundingClientRect()
            const x=a.left+a.width/2,y=a.top+a.height/2
            if(a.width && a.height && x>=b.left && x<b.right && y>=b.top && y<b.bottom)return {media}
        }
        if(box===row)break
    }
    return {status:node.matches('img')?'not_video':'media_not_ready'}
}
function videoPaths(paths){
    // SVG controls are in a different namespace from HTML. Use the actual
    // clicked element while it is still connected, then save the player path.
    const clicked=[...selects]
    return [...new Set(paths.map((xpath,index)=>{
        const selected=clicked[index]
        const node=selected?.isConnected && absXPaths[index] && toXPath(absXPaths[index])===xpath
            ? selected : getNodes(xpath)[0]
        if(!node)throw Error('选中元素已变化，请重新选择播放器')
        const {media,status}=mediaTarget(node)
        if(status==='ambiguous_media')throw Error('匹配到多个播放器，请直接选择目标视频')
        if(status==='not_video')throw Error('只找到了图片，请先打开视频，再选择播放器')
        return media && media!==node ? toXPath(nodeXPath(media)) : xpath
    }))]
}
function videoSource(node,scope){
    const {media,status}=mediaTarget(node,scope)
    if(!media)return {status}
    if(media.mediaKeys || media.srcObject)return {status:'unsupported_media'}
    const attr=(el,key)=>el?.getAttribute(key)?.trim()
    const sources=[...media.querySelectorAll('source')]
    const child=sources.find(s=>attr(s,'src')&&(!s.type||media.canPlayType(s.type)))
        ||sources.find(s=>attr(s,'src')||attr(s,'data-src'))
    // Resolving an empty src property would yield the HTML document URL.
    const current=media.currentSrc && (media.currentSrc!==location.href||attr(media,'src')) ? media.currentSrc : ''
    const src=media.matches('a')?media.href:(node.matches('source')&&attr(node,'src')) ||
        current || attr(media,'src') || attr(child,'src') || attr(media,'data-src') || attr(child,'data-src')
    if(!src)return {status:'media_not_ready'}
    const url=new URL(src,document.baseURI)
    if(!['https:','http:','blob:'].includes(url.protocol)||url.username||url.password)return {status:'unsupported_media'}
    return {status:'ok',value:url.href}
}
function locate(field,scope) {
    const primary=getNodes(scope+(field.XPath||''))[0]
    const hint=field.hint
    if (!scope || !hint || hint.path!==field.XPath || field.out || field.type==='VIDEO' ||
        !markers.includes(hint.attribute) || !/^[A-Z][A-Z0-9-]*$/.test(hint.tag) ||
        typeof hint.value!=='string' || !hint.value || hint.value.length>96) return {node:primary}
    const row=getNodes(scope)[0]
    if (!row) return {}
    const found=matchesIn(row,hint)
    if (found.length!==1) return {ambiguous:found.length>1}
    return {node:found[0],relocated:found[0]!==primary}
}
function ready(fields,scope) {
    return fields.every(field=>{
        try {
            const match=locate(field,scope)
            return match.node || match.ambiguous
        } catch { return true }
    })
}
function extract(fields, scope = '') {
    return fields.map(field => {
        let value = '', status = 'ok'
        try {
            switch(field.type) {
                case 'URL': value = location.href; break
                case 'Source': value = document.documentElement.outerHTML; break
                case 'Title': value = document.title; break
                case 'Time': value = Date(); break
                case 'Value': value = field.value; break
                default: {
                    const {node,ambiguous,relocated}=locate(field,scope)
                    if (!node) { status=ambiguous?'ambiguous':'not_found'; break }
                    if (relocated) field={...field,relocated:true}
                    switch(field.type) {
                        case 'Text': value = node.innerText ?? node.textContent; break
                        case 'Html': value = node.outerHTML; break
                        case 'IMG': value = image(node); break
                        case 'VIDEO': {
                            const result=videoSource(node,scope)
                            status=result.status
                            value=result.value||''
                            break
                        }
                        default: value = node.getAttribute(field.type); break
                    }
                }
            }
        } catch(error) { status = 'error'; return {...field,value:'',valueType:'value',status,error:String(error.message||error)} }
        return {...field,value:typeof value==='string'?value:'',valueType:'value',status}
    })
}
function edit(list, xpath) {
    const node = getNodes(xpath)[0]
    if (!node) return false
    const allowed = new Set(['value','checked','selected','disabled','readOnly','textContent','innerText','scrollTop','scrollLeft'])
    for (const item of list) {
        if (!allowed.has(item.name)) throw new Error('UNSUPPORTED_EDIT: '+item.name)
        node[item.name] = item.value
    }
    return true
}
function fill(xpath,value,enter=false){
    const node=getNodes(xpath)[0]
    if(!node)throw Error('元素不存在')
    if(node.disabled||node.readOnly)throw Error('元素不可编辑')
    const text=String(value??'')
    paused=true
    try{
        node.focus()
        if(node instanceof HTMLInputElement||node instanceof HTMLTextAreaElement){
            const proto=node instanceof HTMLInputElement?HTMLInputElement.prototype:HTMLTextAreaElement.prototype
            Object.getOwnPropertyDescriptor(proto,'value').set.call(node,text)
        }else if(node.isContentEditable)node.textContent=text
        else throw Error('当前元素不是文本输入框')
        node.dispatchEvent(new Event('input',{bubbles:true}))
        node.dispatchEvent(new Event('change',{bubbles:true}))
        if(enter){
            const options={key:'Enter',code:'Enter',bubbles:true,cancelable:true}
            if(node.dispatchEvent(new KeyboardEvent('keydown',options))&&node.dispatchEvent(new KeyboardEvent('keypress',options))&&node instanceof HTMLInputElement&&node.form)node.form.requestSubmit()
            node.dispatchEvent(new KeyboardEvent('keyup',options))
        }
        return true
    }finally{paused=false}
}
function operate(xpath, events) {
    const node = getNodes(xpath)[0]
    if (!node) return false
    paused = true
    try {
        node.dispatchEvent(new Event('focus',{bubbles:false}))
        for (const event of events) node.dispatchEvent(new MouseEvent(event,{bubbles:true,cancelable:true}))
        node.focus?.()
        return true
    } finally {paused=false}
}
return {getNodes,nodeXPath,toXPath,listEntries,xpaths,inRows,videoPaths,ready,extract,edit,operate,fill,
    start:()=>setListener(document),stop:()=>clearListener(document),clear,selectSimilar}
}
global.YunmiDOM = Object.freeze({create})
})(globalThis)
