// TDLib is optional. Only the local login command accepts authentication input.
const fs = require('node:fs/promises')
const path = require('node:path')
const crypto = require('node:crypto')
const {temporary}=require('../recovery.cjs')
const loginHint = '请在 browser-migration 目录运行 npm run telegram:login，再刷新会话'
let tdl

function library() {
    if (tdl) return tdl
    try {
        const lib = require('tdl')
        lib.configure({tdjson:require('prebuilt-tdlib').getTdjson(), verbosityLevel:0})
        lib.init()
        tdl = lib
        return lib
    } catch {
        throw Error('TDLib 未安装或不支持当前平台，请运行 npm install --include=optional')
    }
}

async function settings(dir, setup) {
    const file = path.join(dir, 'app.json')
    let value
    try { value = JSON.parse(await fs.readFile(file, 'utf8')) }
    catch (e) {
        if (e.code !== 'ENOENT') throw Error('无法读取本地 Telegram 配置')
        if (!setup) throw Error(loginHint)
        const {apiId, apiHash} = await setup()
        if (!Number.isSafeInteger(apiId) || apiId < 1 || apiId > 2147483647 || !/^[a-f\d]{32}$/i.test(apiHash))
            throw Error('请检查 api_id 和 api_hash 格式')
        value = {apiId, apiHash, databaseEncryptionKey:crypto.randomBytes(32).toString('base64')}
        await fs.writeFile(file, JSON.stringify(value), {mode:0o600, flag:'wx'})
    }
    return value
}

function createClient(dir, config) {
    return library().createClient({
        apiId:config.apiId, apiHash:config.apiHash,
        databaseEncryptionKey:config.databaseEncryptionKey,
        databaseDirectory:path.join(dir,'db'), filesDirectory:path.join(dir,'files'),
        tdlibParameters:{application_version:require('../package.json').version, device_model:'Yunmi',
            system_language_code:'zh', use_message_database:true, use_secret_chats:false}
    })
}

function translate(error) {
    const code = error?.code
    if (code === 401) return Object.assign(Error(loginHint),{code})
    if (code === 429) {
        const seconds=error.retryAfter || Number(/(?:retry after |FLOOD_WAIT_)(\d+)/i.exec(error.message)?.[1])
        return Object.assign(Error('Telegram 请求过于频繁，请稍后重试'),{code,retryAfter:seconds})
    }
    if (code === 403 || code === 404) return Object.assign(Error('Telegram 会话不存在或账号无权访问'),{code})
    if (/API_ID_INVALID/.test(error?.message)) return Error('Telegram 应用凭据无效，请检查本地 app.json')
    if (error?._ === 'error' || typeof code === 'number')
        return Object.assign(Error('Telegram 请求失败，错误码 '+code),{code,temporary:temporary(error)})
    return error
}

async function withSession(root, callback, {signal, setup, login, timeout=60000, flushOnCancel=false}={}) {
    const dir = path.join(root,'telegram')
    await fs.mkdir(dir,{recursive:true,mode:0o700})
    if (!(await fs.lstat(dir)).isDirectory()) throw Error('无效的 Telegram 会话目录')
    const config = await settings(dir,setup)
    if (signal?.aborted) throw Error('TASK_CANCELLED')
    const lock = path.join(dir,'in-use.lock')
    const handle = await fs.open(lock,'wx',0o600).catch(e => {
        if (e.code === 'EEXIST') throw Error('Telegram 会话正在使用，请等待当前操作结束')
        throw e
    })
    let client, timer, abort
    try {
        client = createClient(dir,config)
        const interrupted = new Promise((_,reject) => {
            abort = () => reject(Error('TASK_CANCELLED'))
            signal?.addEventListener('abort',abort,{once:true})
            if (signal?.aborted) abort()
            client.on('error', () => reject(Error('TDLib 初始化或运行失败，请检查本地配置和会话占用情况')))
            timer = setTimeout(() => reject(Object.assign(Error('Telegram 连接超时，请检查网络和登录状态'),{temporary:true})),timeout)
        })
        // Never let tdl default to prompting on native messaging stdin/stdout.
        const requireLogin = () => { throw Error(loginHint) }
        await Promise.race([client.login(login || requireLogin), interrupted])
        const me = await Promise.race([client.invoke({_: 'getMe'}), interrupted])
        clearTimeout(timer)
        const session = {
            accountId: String(me.id), files:path.join(dir,'files'),
            invoke: request => client.invoke(request).catch(e => { throw translate(e) })
        }
        const running=Promise.resolve(callback(session))
        try { return await Promise.race([running, interrupted]) }
        finally {
            // A cancelled workflow may still be saving its last completed rows.
            if (signal?.aborted && flushOnCancel) await running.catch(()=>{})
        }
    } catch (e) {
        throw translate(e)
    } finally {
        clearTimeout(timer)
        if (abort) signal?.removeEventListener('abort',abort)
        try { await client?.close() }
        finally { await handle.close(); await fs.rm(lock,{force:true}) }
    }
}
module.exports = {withSession, createClient, library, translate}
