const path = require('node:path')
const os = require('node:os')
const readline = require('node:readline/promises')
const {Writable} = require('node:stream')
const {withSession} = require('./session.cjs')

async function main() {
    if (!process.stdin.isTTY || !process.stdout.isTTY) throw Error('请使用本地交互式终端登录')
    const root = process.env.YUNMI_NATIVE_DATA || path.join(os.homedir(),'.yunmi-native')
    const logout = process.argv.includes('--logout')
    const controller = new AbortController()
    const output = new Writable({write:(_chunk,_encoding,done) => done()})
    const prompt = readline.createInterface({input:process.stdin,output,terminal:true})
    prompt.on('SIGINT', () => controller.abort())
    const ask = async label => {
        process.stdout.write(label+'（不回显）> ')
        try { return await prompt.question('',{signal:controller.signal}) }
        finally { process.stdout.write('\n') }
    }
    try {
        const setup = async () => {
            console.log('请使用自己的 Telegram 应用凭据 https://my.telegram.org/apps 。应用配置和会话仅存放在本机。')
            return {apiId:Number(await ask('api_id')),apiHash:(await ask('api_hash')).trim()}
        }
        const login = {
            type:'user',
            getPhoneNumber:retry => ask((retry?'号码无效，请重新输入':'手机号')+'（含国际区号）'),
            getAuthCode:retry => ask(retry?'验证码无效，请重试':'Telegram 验证码'),
            getPassword:(_hint,retry) => ask(retry?'密码无效，请重试':'两步验证密码'),
            getEmailAddress:() => ask('邮箱地址'),
            getEmailCode:() => ask('邮箱验证码'),
            getName:async () => { throw Error('只支持已有账号，请先在官方客户端注册') },
            confirmOnAnotherDevice:() => console.log('请在已登录的 Telegram 客户端确认登录')
        }
        await withSession(root,async session => {
            if (!logout) return console.log('登录成功，账号 ID '+session.accountId+'。请回到云觅，刷新 Telegram 会话。')
            if (await ask('输入 YES 退出云觅的 Telegram 会话') !== 'YES') return
            await session.invoke({_: 'logOut'})
            console.log('已退出，历史采集结果保留。')
        },{signal:controller.signal,timeout:300000,...(logout?{}:{setup,login})})
    } finally { prompt.close() }
}
main().catch(e => {console.error(e.name === 'AbortError' ? '已取消' : e.message);process.exitCode=1})
