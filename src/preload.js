/* Generated from browser-migration/extension/dom-core.js. */
const { ipcRenderer } = require('electron')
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
let toXPath = XPath => {
    let xs = []
    let s = ''
    XPath.forEach(x => {
        s = x.id ? '//' + x.tagName + '[' + '@id="' + x.id + '"]' : s + '/' + x.tagName + (x.index ? '[' + x.index + ']' : '')
    })
    if (s) xs.push(s)
    return xs.join('')
}
let paused = false
let selects = new Set()
let similarity = new Set()
let absXPaths = []
let loopXPath = []
let relXPaths = []
let useLoop
let equalXPath = (a, b) => {
    if (a.length != b.length) return false
    let equal = true
    for (let i = 0; i < a.length; i++) {
        if (a[i].tagName != b[i].tagName || a[i].index != b[i].index) {
            equal = false
            break
        }
    }
    return equal
}
let initloop = () => {
    loopXPath.length = 0
    if (absXPaths[0]) {
        let len
        for (let j = 0; j < absXPaths[0].length; j++) {
            let { tagName, index, id, className } = absXPaths[0][j]
            for (let i = 0; i < absXPaths.length; i++) {
                let XPath = absXPaths[i]
                if (j == XPath.length) {
                    tagName = undefined
                    break
                }
                tagName = tagName == XPath[j].tagName ? tagName : undefined
                index = index == XPath[j].index ? index : undefined
                id = id == XPath[j].id ? id : undefined
                className = className.filter(c => XPath[j].className.indexOf(c) > -1)
            }
            if (tagName == undefined) break
            if (index == undefined) len = j + 1
            loopXPath.push({ tagName: tagName, index: index, id: id, className: className })
        }
        if (len) loopXPath.length = len
    }
}
let stopevent = e => {
    e.stopPropagation()
    e.preventDefault()
    return false
}
let mouseover = e => {
    if (!paused) {
        let target = e.target
        if (!(target instanceof Element) || target.getRootNode() !== document) return
        if (target && !selects.has(target)) {
            if (!similarity.has(target)) target.cssText = target.style.cssText
            target.style.cssText = target.cssText + 'background-image: radial-gradient(ellipse, rgba(51, 186, 255, 0.5), rgba(71, 180, 234, 0.5));'
        }
        return stopevent(e)
    }
}
let mouseout = e => {
    if (!paused) {
        let target = e.target
        if (!(target instanceof Element) || target.getRootNode() !== document) return
        if (target && !selects.has(target)) {
            target.style.cssText = target.cssText + (similarity.has(target) ? 'background-color:#FFEDED;outline:1px #FF5050 dashed;' : '')
        }
        return stopevent(e)
    }
}
let click = e => {
    if (!paused) {
        let target = e.target
        if (!(target instanceof Element) || target.getRootNode() !== document) return
        stopevent(e)
        if (!selects.has(target)) {
            selects.add(target)
            if (typeof target.cssText !== 'string') target.cssText = target.style.cssText
            target.style.cssText = target.cssText + 'background-color:#E5F5E9;outline:1px #00A23B solid;'
            let XPath = nodeXPath(target)
            if (similarity.has(target)) {
                useLoop = true
                similarity.forEach(node => {
                    node.style.cssText = node.cssText + 'background-color:#E5F5E9;outline:1px #00A23B solid;'
                    selects.add(node)
                })
                similarity.clear()
                let len = loopXPath.length
                absXPaths.forEach(XPath => {
                    XPath.splice(0, len)
                    if (!relXPaths.find(x => equalXPath(XPath, x))) relXPaths.push(XPath)
                })
                absXPaths.length = 0
            } else {
                if (useLoop) {
                    let isloop = XPath.length >= loopXPath.length
                    if (isloop) {
                        for (let i = 0; i < loopXPath.length; i++) {
                            let xn = XPath[i]
                            let ln = loopXPath[i]
                            if (xn.tagName != ln.tagName || (ln.index && ln.index != xn.index) || (!ln.index && ln.className.length > 0 && ln.className.filter(x => xn.className.indexOf(x) > -1).length == 0)) {
                                isloop = false
                                break
                            }
                        }
                    }
                    if (isloop) {
                        XPath.splice(0, loopXPath.length)
                        relXPaths.push(XPath)
                        getNodes(toXPath([...loopXPath, ...XPath])).forEach(node => {
                            if (!selects.has(node)) {
                                selects.add(node)
                                node.cssText = node.style.cssText
                                node.style.cssText = node.cssText + 'background-color:#E5F5E9;outline:1px #00A23B solid;'
                            }
                        })
                    } else {
                        absXPaths.push(XPath)
                    }
                } else {
                    absXPaths.push(XPath)
                    initloop()
                    similarity.forEach(node => node.style.cssText = node.cssText)
                    similarity.clear()
                    absXPaths.forEach(abs => {
                        let rel = abs.slice(loopXPath.length, abs.length)
                        getNodes(toXPath([...loopXPath, ...rel])).forEach(node => {
                            if (!selects.has(node) && !similarity.has(node)) {
                                similarity.add(node)
                                node.cssText = node.style.cssText
                                node.style.cssText = node.cssText + 'background-color:#FFEDED;outline:1px #FF5050 dashed;'
                            }
                        })
                    })
                }
            }
            emit( { absXPaths: absXPaths.map(abs => toXPath(abs)), loopXPath: toXPath(loopXPath), relXPaths: relXPaths.map(rel => toXPath(rel)), useLoop: useLoop })
        }
        return false
    }
}
let clear = () => {
    selects.forEach(x => x.style.cssText = x.cssText)
    selects.clear()
    similarity.forEach(x => x.style.cssText = x.cssText)
    similarity.clear()
    absXPaths.length = 0
    loopXPath.length = 0
    relXPaths.length = 0
    useLoop = undefined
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
    clear()
    removeListener(document)
}

function absolute(node) {
    return nodeXPath(node).map(part => '/' + part.tagName + '[' + part.index + ']').join('')
}
function xpaths(list) {
    return [...new Set(list.flatMap(x => x ? getNodes(x).filter(n => n.nodeType === 1).map(absolute) : []))]
}
function image(node) {
    const canvas = document.createElement('canvas')
    canvas.width = node.naturalWidth || node.videoWidth || 0
    canvas.height = node.naturalHeight || node.videoHeight || 0
    if (!canvas.width || !canvas.height) throw new Error('MEDIA_NOT_READY')
    canvas.getContext('2d').drawImage(node, 0, 0)
    return canvas.toDataURL()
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
                    const node = getNodes(scope + (field.XPath || ''))[0]
                    if (!node) { status = 'not_found'; break }
                    switch(field.type) {
                        case 'Text': value = node.innerText ?? node.textContent; break
                        case 'Html': value = node.outerHTML; break
                        case 'IMG': value = image(node); break
                        case 'VIDEO': {
                            if (node.tagName === 'IMG') value = image(node)
                            else {
                                const src = node.currentSrc || node.src || node.querySelector('source')?.src || ''
                                if (/^https?:/.test(src)) value = src
                                else status = 'unsupported_media'
                            }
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
return {getNodes,nodeXPath,toXPath,xpaths,extract,edit,operate,
    start:()=>setListener(document),stop:()=>clearListener(document),clear}
}
global.YunmiDOM = Object.freeze({create})
})(globalThis)

const dom = globalThis.YunmiDOM.create(data=>ipcRenderer.send('XPath',data))
const decode = value=>value?decodeURIComponent(atob(value)):''
window.runApi = {
    SetListener:dom.start, ClearListener:dom.stop, Clear:dom.clear,
    XPaths:list=>dom.xpaths(JSON.parse(decode(list))),
    Edit:(list,xpath)=>dom.edit(JSON.parse(decode(list)),decode(xpath)),
    Datas:(list,xpath)=>dom.extract(JSON.parse(decode(list)),decode(xpath)),
    Opera:(xpath,events)=>dom.operate(decode(xpath),JSON.parse(decode(events)))
}
ipcRenderer.send('setListener')
window.addEventListener('load',()=>ipcRenderer.send('setListener'))
