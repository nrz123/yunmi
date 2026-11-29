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
    async click(xpath){await this.locator(xpath).click()}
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
