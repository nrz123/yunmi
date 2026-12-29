const os = require('node:os')
const path = require('node:path')
const {randomUUID} = require('node:crypto')
const {run} = require('../run-task.cjs')
const profiles = require('./profiles.cjs')
const {sources,permissions,validate} = require('../telegram/schema.cjs')
const {collectBatch} = require('../telegram/batch.cjs')
const {isDeepStrictEqual} = require('node:util')
const {withSession} = require('../telegram/session.cjs')

async function runWorkflow(saved, task, confirmation, context) {
    const {root, signal, onProgress, openTelegram=withSession} = context
    if (!Array.isArray(task?.steps)) throw Error('INVALID_WORKFLOW')
    profiles.validateProfileWorkflow(task)
    const {web,telegram} = sources(task.steps)
    if (web && task.profileId && confirmation.confirmProfileId !== task.profileId)
        throw Error('请在完整编辑器中明确确认使用专用会话')
    if (!telegram.length) return execute(saved,task,web,null,context)
    for (const step of telegram) validate(step)
    if (!isDeepStrictEqual(confirmation.confirmTelegram,permissions(telegram)))
        throw Error('请在完整编辑器中确认 Telegram 会话和附件范围')
    onProgress?.({nodeName:'TelegramAction',completed:0})
    return openTelegram(root, session => {
        if (telegram.some(s => s.accountId !== session.accountId)) throw Error('Telegram 账号已更换，请重新选择会话')
        return execute(saved,task,web,session,context)
    }, {signal})
}

async function execute(saved,task,web,session,{root,read,write,storeAssets,signal,onProgress}) {
    const check = () => { if (signal.aborted) throw Error('TASK_CANCELLED') }
    const downloadDir = path.join(os.homedir(),'Downloads','Yunmi',saved.id)
    const assetPrefix = path.relative(os.homedir(),downloadDir).split(path.sep).join('/')
    const warnings = web && task.userAgent ? ['CUSTOM_USER_AGENT_IGNORED'] : []
    let lease, adapter, scanned = 0, changed = false
    const cursors = new Map(session ? await read(saved.id,'-telegram').catch(e => {
        if (e.code === 'ENOENT') return []
        throw e
    }) : [])
    const stats = new Map()
    const closeOnAbort = () => adapter?.close().catch(()=>{})
    const telegram = async step => {
        const batch = await collectBatch(session, step, {
            signal, downloadDir, assetPrefix, cursor:cursors.get(step.key),
            progress: p => onProgress?.({nodeName:step.nodeName,key:step.key,...p})
        })
        scanned += batch.scanned
        for (const item of batch.stats) {
            const key=JSON.stringify([step.key,item.chatId])
            const previous=stats.get(key)
            stats.set(key,{...item,scanned:(previous?.scanned||0)+item.scanned,
                matched:(previous?.matched||0)+item.matched})
        }
        if (step.incremental) {
            cursors.set(step.key,batch.cursor)
            changed = true
        }
        return batch.rows
    }
    try {
        check()
        if (web) {
            if (task.profileId) lease = await profiles.acquireProfile(root,task.profileId)
            const {ChromeAdapter} = require('../chrome-adapter.cjs')
            adapter = new ChromeAdapter()
            await adapter.start({headless:Boolean(task.headless)||process.env.CI==='true',
                channel:process.env.YUNMI_NATIVE_CHANNEL??'chrome', proxy:task.proxy,
                mseOrigin:task.mseOrigin, profileDir:lease?.profileDir})
            adapter.assetDir = downloadDir
            adapter.assetPrefix = assetPrefix
            signal.addEventListener('abort',closeOnAbort,{once:true})
        }
        check()
        const rows = await run(task.steps,adapter,'',[],{
            signal, maxIterations:10000, onProgress,
            persistentSession:Boolean(lease), telegram:session ? telegram : undefined
        })
        check()
        const assetCount = await storeAssets(rows,saved.id)
        if (Buffer.byteLength(JSON.stringify(rows)) > 20*1024*1024) throw Error('RESULT_TOO_LARGE')
        const telegramStats=[...stats.values()]
        if (telegramStats.some(item=>item.status==='pending')) warnings.push('TELEGRAM_PENDING')
        if (telegramStats.some(item=>item.status==='history')) warnings.push('TELEGRAM_HISTORY_PENDING')
        if (telegramStats.some(item=>item.status==='unavailable')) warnings.push('TELEGRAM_UNAVAILABLE')
        const result = {id:randomUUID(),taskId:saved.id,taskName:saved.name,
            createdAt:new Date().toISOString(),rows,assetCount,downloadDir,warnings}
        if (session) result.telegramScanned=scanned
        check()
        await write(result.id,'-result',result)
        // A crash can cause a replay, never a checkpoint ahead of the stored result.
        if (changed) {
            const active = new Set(sources(task.steps).telegram.map(step => step.key))
            await write(saved.id,'-telegram',[...cursors].filter(([key]) => active.has(key)))
                .catch(() => warnings.push('TELEGRAM_CURSOR_NOT_SAVED'))
        }
        // Keep chat labels out of saved rows and exported JSON unless requested.
        return session ? {...result,telegramStats} : result
    } finally {
        signal.removeEventListener('abort',closeOnAbort)
        try { await adapter?.close() } finally { await lease?.release() }
    }
}

module.exports = {runWorkflow}
