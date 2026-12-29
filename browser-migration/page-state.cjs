// Only inspect page-level signals. A link to "log in", a comment form or
// text about verification in an article is not evidence of an access wall.
async function checkPage(page) {
    const reason=await page.evaluate(()=>{
        const visible=selector=>Array.from(document.querySelectorAll(selector)).find(el=>{
            const style=getComputedStyle(el)
            return el.getClientRects().length && style.visibility!=='hidden' && style.opacity!=='0'
        })
        const title=document.title.trim()
        const heading=visible('h1,[role="heading"][aria-level="1"]')?.innerText.trim()||''
        const matches=re=>re.test(title)||re.test(heading)
        if (matches(/^(just a moment|verify (that )?you are human|security check|captcha|人机验证|请完成安全验证|安全验证|访问验证)(?:$|[\s.!…|。！-])/i)
            && (visible('iframe[src*="captcha"],iframe[src*="challenges."],input[name*="captcha"],[data-sitekey],#challenge-running')
                || /^(verify (that )?you are human|请完成安全验证|人机验证)$/i.test(heading))) return 'verify'
        if (visible('input[type="password"]') &&
            (matches(/^(sign in|log ?in|请先登录|登录|用户登录|账号登录)(?:$|[\s|·—-])/i) ||
                /\/(sign[-_]?in|log[-_]?in)(\/|$)/i.test(location.pathname))) return 'login'
        if (matches(/^(403[ :_-]*)?(access denied|forbidden|访问被拒绝|无权访问)(?:$|[\s.!|。！-])/i)
            && !visible('article')) return 'denied'
        if (matches(/^(503[ :_-]*)?(service unavailable|temporarily unavailable|系统维护中|服务暂不可用)$/i)
            && !visible('article')) return 'unavailable'
    })
    if (!reason) return
    const messages={
        verify:'网页需要人工验证，请在授权浏览器中完成验证后再继续',
        login:'网页需要登录，请检查专用会话后再继续',
        denied:'网页拒绝访问，请检查访问权限',
        unavailable:'网站暂时不可用'
    }
    throw Object.assign(Error(messages[reason]),{code:reason==='unavailable'?503:'WEB_ACCESS',reason})
}
module.exports={checkPage}
