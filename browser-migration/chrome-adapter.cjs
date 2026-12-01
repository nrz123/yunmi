const {chromium} = require('playwright')
const path = require('node:path')
function normalizeUrl(value){
    let text=String(value||'').trim()
    if(!text||(/^[a-z][a-z0-9+.-]*:\/\//i.test(text)&&!/^https?:\/\//i.test(text)))throw Error('INVALID_URL')
    if(!/^https?:\/\//i.test(text))text='https://'+text
    const url=new URL(text)
    if(!['http:','https:'].includes(url.protocol)||url.username||url.password)throw new Error('INVALID_URL')
    return url.href
}
class ChromeAdapter {
    async start({headless=false,channel='chrome',proxy}={}) {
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
        this.browser=await chromium.launch(launch)
        try {
            this.context=await this.browser.newContext({acceptDownloads:true})
            await this.context.addInitScript({path:path.join(__dirname,'extension/dom-core.js')})
            this.page=await this.context.newPage()
            this.page.setDefaultTimeout(15000)
        }catch(e){await this.browser.close();throw e}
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
    async open(value,{waitSeconds=3}={}){
        const url=normalizeUrl(value)
        const page=this.page
        try{await page.goto(url,{waitUntil:'domcontentloaded',timeout:60000})}
        catch(e){
            if(page.isClosed()||!page.url()||page.url()==='about:blank')throw e
            if(!/ERR_ABORTED|Navigation interrupted|frame was detached/i.test(e.message))throw e
        }
        await this.waitForStable(waitSeconds)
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
        await locator.click({button,timeout:15000})
        const [navigated,newPage]=await Promise.all([nav,popup])
        if(newPage){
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
        await this.page.goBack({waitUntil:'domcontentloaded',timeout:60000}).catch(e=>{if(!/Timeout|interrupted/i.test(e.message))throw e})
        await this.waitForStable(1)
    }
    async setCookies(cookies,clear=false){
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
        if(!['http:','https:'].includes(url.protocol)||url.username||url.password)throw new Error('INVALID_MEDIA_URL')
        if(!this.assetDir)throw new Error('MEDIA_OUTPUT_NOT_CONFIGURED')
        const response=await this.context.request.get(url.href,{timeout:60000,headers:{referer:this.page.url()}})
        if(!response.ok())throw new Error('MEDIA_HTTP_'+response.status())
        const type=(response.headers()['content-type']||'').split(';')[0].toLowerCase()
        if(!/^(video|audio)\//.test(type))throw new Error('NOT_MEDIA_CONTENT')
        const body=await response.body()
        if(body.length>100*1024*1024)throw new Error('MEDIA_TOO_LARGE')
        const crypto=require('node:crypto'),fs=require('node:fs/promises')
        await fs.mkdir(this.assetDir,{recursive:true,mode:0o700})
        const ext=({ 'video/mp4':'mp4','video/webm':'webm','video/ogg':'ogv','audio/mpeg':'mp3','audio/mp4':'m4a','audio/ogg':'ogg','audio/wav':'wav' })[type]||(path.extname(url.pathname).slice(1).match(/^[a-z0-9]{1,8}$/i)?.[0])||'bin'
        const hash=crypto.createHash('sha256').update(body).digest('hex')
        const name=hash+'.'+ext
        await fs.writeFile(path.join(this.assetDir,name),body,{flag:'wx'}).catch(e=>{if(e.code!=='EEXIST')throw e})
        return (this.assetPrefix?this.assetPrefix+'/':'')+name
    }
    async extract(fields,scope=''){
        const selectors=(fields||[]).filter(f=>!['URL','Source','Value','Title','Time'].includes(f.type)).map(f=>scope+(f.XPath||'')).filter(Boolean)
        if(selectors.length){
            const deadline=Date.now()+(this.dynamicWaitMs??15000)
            do{
                const ready=await this.page.evaluate(paths=>paths.every(x=>{try{return document.evaluate(x,document,null,XPathResult.FIRST_ORDERED_NODE_TYPE,null).singleNodeValue!==null}catch{return true}}),selectors)
                if(ready||Date.now()>=deadline)break
                await this.page.waitForTimeout(200)
            }while(!this.page.isClosed())
        }
        return this.page.evaluate(({fields,scope})=>YunmiDOM.create().extract(fields,scope),{fields,scope})
    }
    async close(){await this.browser?.close()}
}
module.exports={ChromeAdapter,normalizeUrl}
