function normalizeUrl(value){
    let text=String(value||'').trim()
    if(!text||(/^[a-z][a-z0-9+.-]*:\/\//i.test(text)&&!/^https?:\/\//i.test(text)))throw Error('INVALID_URL')
    if(!/^https?:\/\//i.test(text))text='https://'+text
    const url=new URL(text)
    if(!['http:','https:'].includes(url.protocol)||url.username||url.password)throw new Error('INVALID_URL')
    return url.href
}

// Shared by the run confirmation and native runner. Never infer permissions
// from the current tab, a redirect, or a URL returned by the page.
function normalizeCaptureOrigin(value){
    if(!value)return ''
    const u=new URL(String(value).trim())
    if(!['http:','https:'].includes(u.protocol)||u.username||u.password||u.pathname!=='/'||u.search||u.hash)
        throw Error('MSE_ORIGIN_REQUIRED')
    return u.origin
}
function videoOrigin(task){
    let video=false
    const sites=new Set()
    function visit(steps){
        for(const node of steps){
            if(node.nodeName==='ExtractDataAction' && node.List?.some(f=>f.type==='VIDEO'))video=true
            if(node.nodeName==='NavigateAction')for(const item of node.List||[]){
                const value=String(item.value||'').trim()
                if(!value)continue
                try{sites.add(new URL(normalizeUrl(value)).origin)}catch{}
            }
            if(node.steps)visit(node.steps)
        }
    }
    visit(task.steps)
    if(!video)return ''
    return normalizeCaptureOrigin(task.mseOrigin) || (sites.size===1?[...sites][0]:'')
}
module.exports={normalizeUrl,normalizeCaptureOrigin,videoOrigin}
