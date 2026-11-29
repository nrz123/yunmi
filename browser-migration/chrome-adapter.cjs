const {chromium} = require('playwright')
const path = require('node:path')
class ChromeAdapter {
    async start({headless=false,channel='chrome'}={}) {
        this.browser=await chromium.launch({headless,...(channel?{channel}:{})})
        try {
            this.context=await this.browser.newContext()
            await this.context.addInitScript({path:path.join(__dirname,'extension/dom-core.js')})
            this.page=await this.context.newPage()
            this.page.setDefaultTimeout(30000)
        }catch(e){await this.browser.close();throw e}
        return this
    }
    async open(url) {
        const parsed=new URL(url)
        if(!['http:','https:'].includes(parsed.protocol))throw new Error('Unsupported URL scheme')
        const response=await this.page.goto(url,{waitUntil:'domcontentloaded',timeout:60000})
        if(response&&response.status()>=400)throw new Error('HTTP '+response.status())
    }
    async reload(){await this.page.reload({waitUntil:'domcontentloaded',timeout:60000})}
    locator(xpath){if(!xpath)throw new Error('XPath required');return this.page.locator('xpath='+xpath)}
    async waitForElement(xpath,timeout=30000){await this.locator(xpath).waitFor({state:'attached',timeout})}
    async click(xpath,{button='left',waitSeconds=0}={}){
        const oldUrl=this.page.url()
        let navigated=false
        const listener=frame=>{if(frame===this.page.mainFrame())navigated=true}
        this.page.on('framenavigated',listener)
        try{
            await this.locator(xpath).click({button})
            if(!navigated&&waitSeconds>0){
                const ms=Math.min(60000,Math.max(0,Number(waitSeconds)*1000))
                if(ms)await this.page.waitForEvent('framenavigated',{predicate:f=>f===this.page.mainFrame(),timeout:ms}).catch(e=>{if(e.name!=='TimeoutError')throw e})
            }
            return navigated||this.page.url()!==oldUrl
        }finally{this.page.off('framenavigated',listener)}
    }
    async press(xpath,key){await this.locator(xpath).press(key)}
    async exists(xpath){return Boolean(await this.locator(xpath).count())}
    async edit(list,xpath){
        await this.waitForElement(xpath)
        const ok=await this.page.evaluate(({list,xpath})=>YunmiDOM.create().edit(list,xpath),{list,xpath})
        if(!ok)throw new Error('EDIT_TARGET_MISSING')
    }
    async scroll(){await this.page.evaluate(()=>window.scrollBy(0,document.documentElement.clientHeight))}
    async back(){await this.page.goBack({waitUntil:'domcontentloaded',timeout:60000})}
    async setCookies(cookies,clear=false){
        if(!Array.isArray(cookies))throw new Error('COOKIE_LIST_REQUIRED')
        const normalized=cookies.map(c=>{
            const url=c.url?new URL(c.url):null
            if(url&&!['http:','https:'].includes(url.protocol))throw new Error('INVALID_COOKIE_URL')
            if(!url&&!c.domain)throw new Error('COOKIE_DOMAIN_REQUIRED')
            const sameSite={strict:'Strict',lax:'Lax',no_restriction:'None',unspecified:undefined}[String(c.sameSite||'').toLowerCase()]
            const cookie={name:String(c.name),value:String(c.value),secure:Boolean(c.secure),httpOnly:Boolean(c.httpOnly)}
            if(c.domain&&!c.hostOnly){cookie.domain=c.domain;cookie.path=c.path||'/'}
            else if(url){cookie.domain=url.hostname;cookie.path=c.path||'/'}
            else {cookie.domain=c.domain.replace(/^\./,'');cookie.path=c.path||'/'}
            if(c.expirationDate!=null&&!c.session)cookie.expires=Number(c.expirationDate)
            if(sameSite)cookie.sameSite=sameSite
            return cookie
        })
        if(clear)await this.context.clearCookies()
        if(normalized.length)await this.context.addCookies(normalized)
    }
    async fill(xpath,text){await this.locator(xpath).fill(String(text))}
    async xpaths(list){
        for(const xpath of list)if(xpath)await this.locator(xpath).first().waitFor({state:'attached',timeout:30000})
        return this.page.evaluate(list=>YunmiDOM.create().xpaths(list),list)
    }
    async extract(fields,scope='') {
        const nonDom=new Set(['URL','Source','Value','Title','Time'])
        for(const field of fields)if(!nonDom.has(field.type)){
            await this.waitForElement(scope+(field.XPath||''))
        }
        const rows=await this.page.evaluate(({fields,scope})=>YunmiDOM.create().extract(fields,scope),{fields,scope})
        if(rows.some(r=>r.status!=='ok'))throw new Error('EXTRACTION_FAILED: '+JSON.stringify(rows.map(({key,status,error})=>({key,status,error}))))
        return rows
    }
    async close(){await this.browser?.close()}
}
module.exports={ChromeAdapter}
