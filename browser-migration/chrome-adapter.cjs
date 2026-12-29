const {checkPage}=require('./page-state.cjs')
const {retryAfter}=require('./recovery.cjs')
const {chromium} = require('playwright')
const path = require('node:path')
const {normalizeCaptureOrigin,installMseCapture,collectMse}=require('./mse-capture.cjs')
function normalizeUrl(value){
    let text=String(value||'').trim()
    if(!text||(/^[a-z][a-z0-9+.-]*:\/\//i.test(text)&&!/^https?:\/\//i.test(text)))throw Error('INVALID_URL')
    if(!/^https?:\/\//i.test(text))text='https://'+text
    const url=new URL(text)
    if(!['http:','https:'].includes(url.protocol)||url.username||url.password)throw new Error('INVALID_URL')
    return url.href
}
class ChromeAdapter {
    async start({headless=false,channel='chrome',proxy,mseOrigin,profileDir}={}) {
        this.mseOrigin=normalizeCaptureOrigin(mseOrigin)
        const launch={headless}
        if(channel)launch.channel=channel
        if(proxy){
            const url=new URL(proxy)
            if(!['http:','https:','socks5:'].includes(url.protocol))throw new Error('UNSUPPORTED_PROXY_PROTOCOL')
            if(!url.hostname||url.pathname!=='/'&&url.pathname!==''||url.search||url.hash)throw Error('INVALID_PROXY')
            launch.proxy={server:url.protocol+'//'+url.host}
            if(url.username)launch.proxy.username=decodeURIComponent(url.username)
            if(url.password)launch.proxy.password=decodeURIComponent(url.password)
        }
        this.closePromise=null
        this.popupParents=new WeakMap()
        this.persistent=Boolean(profileDir)
        try {
            if(this.persistent){
                this.context=await chromium.launchPersistentContext(profileDir,{...launch,acceptDownloads:true})
            }else{
                this.browser=await chromium.launch(launch)
                this.context=await this.browser.newContext({acceptDownloads:true})
            }
            await this.context.addInitScript({path:path.join(__dirname,'extension/dom-core.js')})
            if(this.mseOrigin)await this.context.addInitScript(installMseCapture,{origin:this.mseOrigin})
            this.page=await this.context.newPage()
            this.page.setDefaultTimeout(15000)
        }catch(e){await this.close().catch(()=>{});throw e}
        return this
    }
    async withNewPage(callback){
        const previous=this.page,before=new Set(this.context.pages())
        const page=await this.context.newPage()
        page.setDefaultTimeout(15000)
        this.page=page
        try{return await callback()}
        finally{
            for(const created of this.context.pages())if(!before.has(created)&&!created.isClosed())await created.close().catch(()=>{})
            this.page=previous
        }
    }
    locator(xpath){if(!xpath)throw new Error('XPATH_REQUIRED');return this.page.locator('xpath='+xpath).first()}
    async waitForElement(xpath,timeout=5000){
        if(!xpath)return false
        try{await this.locator(xpath).waitFor({state:'attached',timeout});return true}
        catch(e){if(e.name==='TimeoutError')return false;throw e}
    }
    async waitForStable(waitSeconds=3){
        const timeout=Number(waitSeconds)
        if(!Number.isFinite(timeout)||timeout<0)throw new Error('INVALID_WAIT')
        if(timeout===0)return
        const ms=Math.min(10000,timeout*1000)
        await this.page.waitForLoadState('networkidle',{timeout:ms}).catch(e=>{if(e.name!=='TimeoutError'&&!/closed|navigat/i.test(e.message))throw e})
    }
    async open(value,{waitSeconds=3,checkStatus=false,checkAccess=false}={}){
        const url=normalizeUrl(value)
        const page=this.page
        // Chrome keeps the previous document for 204 responses and downloads.
        // A non-empty page.url() does not mean this navigation committed.
        let response
        try { response=await page.goto(url,{waitUntil:'domcontentloaded',timeout:60000}) }
        catch(error) {
            if (!page.isClosed() && /net::ERR_ABORTED/.test(error.message))
                throw Object.assign(Error('网址未加载新页面，已取消后续网页操作'),{code:'NO_DOCUMENT'})
            throw error
        }
        const code=response?.status()
        if (code===204 || code===205) throw Object.assign(Error('网页未返回内容'),{code:'NO_DOCUMENT'})
        if (checkStatus && code>=400)
            throw Object.assign(Error('网页返回 HTTP '+code),{code,retryAfter:retryAfter(response.headers()['retry-after'])})
        await this.waitForStable(waitSeconds)
        if (checkAccess) await checkPage(page)
        return page.url()
    }
    async reload(){await this.page.reload({waitUntil:'domcontentloaded',timeout:60000});await this.waitForStable(1)}
    async click(xpath,{button='left',waitSeconds=3}={}){
        const page=this.page,locator=this.locator(xpath)
        await locator.waitFor({state:'visible',timeout:15000})
        const seconds=Number(waitSeconds)
        if(!Number.isFinite(seconds)||seconds<0)throw Error('INVALID_WAIT')
        const ms=Math.min(30000,seconds*1000)
        const nav=ms?page.waitForNavigation({waitUntil:'commit',timeout:ms}).then(()=>true).catch(e=>{if(e.name==='TimeoutError'||/interrupted|closed|detached/i.test(e.message))return false;throw e}):Promise.resolve(false)
        const popup=ms?page.waitForEvent('popup',{timeout:ms}).catch(e=>{if(e.name==='TimeoutError')return null;throw e}):Promise.resolve(null)
        const [navigated,newPage]=await Promise.all([nav,popup,locator.click({button,timeout:15000})])
        if(newPage){
            this.popupParents.set(newPage,page)
            this.page=newPage
            newPage.setDefaultTimeout(15000)
            await newPage.waitForLoadState('domcontentloaded',{timeout:30000}).catch(e=>{if(e.name!=='TimeoutError')throw e})
            await this.waitForStable(1)
            return true
        }
        if(navigated)await this.waitForStable(1)
        return navigated
    }
    async press(xpath,key){await this.locator(xpath).press(key,{timeout:15000})}
    async exists(xpath){if(!xpath)return false;return (await this.page.locator('xpath='+xpath).count())>0}
    async edit(list,xpath){
        if(!(await this.waitForElement(xpath)))throw Error('EDIT_TARGET_MISSING')
        const ok=await this.page.evaluate(({list,xpath})=>YunmiDOM.create().edit(list,xpath),{list,xpath})
        if(!ok)throw new Error('EDIT_TARGET_MISSING')
        return true
    }
    async fill(xpath,text){await this.locator(xpath).fill(String(text),{timeout:15000})}
    async scroll(){await this.page.evaluate(()=>window.scrollBy(0,document.documentElement.clientHeight))}
    async back(){
        const page=this.page,origin=page.url()
        const parent=this.popupParents.get(page)
        const response=await page.goBack({waitUntil:'domcontentloaded',timeout:60000})
        if (!response && page.url()===origin && parent && !parent.isClosed()) {
            await page.close()
            this.page=parent
        }
        await this.waitForStable(1)
    }
    async setCookies(cookies,clear=false){
        if(this.persistent&&(clear||!Array.isArray(cookies)||cookies.length))throw Error('专用会话不允许清空或覆盖 Cookie')
        if(this.persistent)return
        if(!Array.isArray(cookies))throw new Error('COOKIE_LIST_REQUIRED')
        const normalized=cookies.map(c=>{
            if(!c||!c.name)throw new Error('COOKIE_NAME_REQUIRED')
            const url=c.url?new URL(c.url):null
            if(url&&!['http:','https:'].includes(url.protocol))throw new Error('INVALID_COOKIE_URL')
            if(!url&&!c.domain)throw new Error('COOKIE_DOMAIN_REQUIRED')
            const cookie={name:String(c.name),value:String(c.value??''),secure:Boolean(c.secure),httpOnly:Boolean(c.httpOnly),path:c.path||'/'}
            if(c.domain&&!c.hostOnly)cookie.domain=c.domain
            else if(url)cookie.domain=url.hostname
            else cookie.domain=c.domain.replace(/^\./,'')
            const sameSite={strict:'Strict',lax:'Lax',no_restriction:'None',unspecified:undefined}[String(c.sameSite||'').toLowerCase()]
            if(sameSite)cookie.sameSite=sameSite
            if(c.expirationDate!=null&&!c.session)cookie.expires=Number(c.expirationDate)
            return cookie
        })
        if(clear)await this.context.clearCookies()
        if(normalized.length)await this.context.addCookies(normalized)
    }
    async xpaths(list){
        const valid=(list||[]).filter(Boolean)
        if(!valid.length)return []
        const deadline=Date.now()+(this.dynamicWaitMs??15000)
        let result=[]
        do{
            result=await this.page.evaluate(list=>YunmiDOM.create().xpaths(list),valid)
            if(result.length)return result
            if(Date.now()>=deadline)break
            await this.page.waitForTimeout(200)
        }while(!this.page.isClosed())
        return result
    }
    async downloadMedia(value){
        const url=new URL(value)
        if(!['http:','https:','blob:'].includes(url.protocol)||url.username||url.password)throw Error('INVALID_MEDIA_URL')
        if(!this.assetDir)throw Error('MEDIA_OUTPUT_NOT_CONFIGURED')
        const max=100*1024*1024,blobMax=20*1024*1024
        let body,type
        if(url.protocol==='blob:'){
            const captured=await collectMse(this,url.href)
            if(captured)return captured
            // Ordinary document-accessible Blob/File download fallback.
            const data=await this.page.evaluate(async({url,limit})=>{
                let res
                try{res=await fetch(url)}catch{throw Error('BLOB_NOT_DOWNLOADABLE')}
                if(!res.ok)throw Error('BLOB_NOT_DOWNLOADABLE')
                const blob=await res.blob()
                if(blob.size>limit)throw Error('MEDIA_TOO_LARGE')
                if(!blob.size)throw Error('EMPTY_MEDIA')
                const encoded=await new Promise((resolve,reject)=>{
                    const reader=new FileReader()
                    reader.onload=()=>resolve(String(reader.result).split(',')[1])
                    reader.onerror=()=>reject(Error('BLOB_READ_FAILED'))
                    reader.readAsDataURL(blob)
                })
                return {type:blob.type,encoded}
            },{url:url.href,limit:blobMax})
            body=Buffer.from(data.encoded,'base64');type=data.type
        }else{
            if(/\.(m3u8|mpd)$/i.test(url.pathname))throw Error('STREAM_MANIFEST_NOT_SUPPORTED')
            const response=await this.context.request.get(url.href,{timeout:60000,headers:{referer:this.page.url()}})
            try{
                if(!response.ok())throw Error('MEDIA_HTTP_'+response.status())
                if(response.status()===206)throw Error('PARTIAL_MEDIA_RESPONSE')
                const headers=response.headers()
                if(Number(headers['content-length'])>max)throw Error('MEDIA_TOO_LARGE')
                type=(headers['content-type']||'').split(';')[0].trim().toLowerCase()
                if(/mpegurl|dash\+xml/.test(type))throw Error('STREAM_MANIFEST_NOT_SUPPORTED')
                if(type&&!/^(video|audio)\//.test(type)&&type!=='application/octet-stream')throw Error('NOT_MEDIA_CONTENT')
                body=await response.body()
            }finally{await response.dispose().catch(()=>{})}
        }
        if(!body.length)throw Error('EMPTY_MEDIA')
        if(body.length>max)throw Error('MEDIA_TOO_LARGE')
        type=String(type||'').split(';')[0].trim().toLowerCase()
        // A downloadable file may be served as application/octet-stream.
        // Recognize common container signatures, not just file extensions.
        if(!type||type==='application/octet-stream'){
            if(body.length>=12&&body.subarray(4,8).toString()==='ftyp')type='video/mp4'
            else if(body.subarray(0,4).equals(Buffer.from([0x1a,0x45,0xdf,0xa3])))type='video/webm'
            else if(body.subarray(0,4).toString()==='OggS')type='video/ogg'
            else throw Error('NOT_MEDIA_CONTENT')
        }
        if(!/^(video|audio)\//.test(type))throw Error('NOT_MEDIA_CONTENT')
        const crypto=require('node:crypto'),fs=require('node:fs/promises')
        await fs.mkdir(this.assetDir,{recursive:true,mode:0o700})
        const ext=({'video/mp4':'mp4','video/webm':'webm','video/ogg':'ogv','video/quicktime':'mov','video/x-matroska':'mkv','video/x-msvideo':'avi','audio/mpeg':'mp3','audio/mp4':'m4a','audio/ogg':'ogg','audio/webm':'webm','audio/wav':'wav'})[type]
        if(!ext)throw Error('UNSUPPORTED_MEDIA_TYPE')
        const hash=crypto.createHash('sha256').update(body).digest('hex'),name=hash+'.'+ext
        const destination=path.join(this.assetDir,name),tmp=destination+'.'+crypto.randomUUID()+'.tmp'
        try{await fs.writeFile(tmp,body,{mode:0o600,flag:'wx'});await fs.rename(tmp,destination)}
        finally{await fs.rm(tmp,{force:true})}
        return {value:(this.assetPrefix?this.assetPrefix+'/':'')+name,mediaType:type,mediaBytes:body.length}
    }
    async extract(fields,scope=''){
        const selectors=(fields||[]).filter(f=>!['URL','Source','Value','Title','Time'].includes(f.type)).filter(f=>scope||f.XPath)
        if(selectors.length){
            const deadline=Date.now()+(this.dynamicWaitMs??15000)
            do{
                const ready=await this.page.evaluate(({selectors,scope})=>YunmiDOM.create().ready(selectors,scope),{selectors,scope})
                if(ready||Date.now()>=deadline)break
                await this.page.waitForTimeout(200)
            }while(!this.page.isClosed())
        }
        let records=await this.page.evaluate(({fields,scope})=>YunmiDOM.create().extract(fields,scope),{fields,scope})
        const deadline=Date.now()+(this.dynamicWaitMs??15000)
        while(records.some(f=>f.type==='VIDEO'&&f.status==='media_not_ready')&&Date.now()<deadline){
            await this.page.waitForTimeout(200)
            records=await this.page.evaluate(({fields,scope})=>YunmiDOM.create().extract(fields,scope),{fields,scope})
        }
        return records
    }
    async close(){
        if(!this.closePromise)this.closePromise=(async()=>{
            if(this.persistent)await this.context?.close()
            else await this.browser?.close()
        })()
        return this.closePromise
    }
}
module.exports={ChromeAdapter,normalizeUrl}
