const {fields, validate} = require('./schema.cjs')
const {saveFile} = require('./media.cjs')

function chatKind(chat, accountId) {
    if (chat.has_protected_content) return
    switch (chat.type?._) {
        case 'chatTypePrivate': return String(chat.id) === accountId ? '收藏夹' : '私聊'
        case 'chatTypeBasicGroup': return '群组'
        case 'chatTypeSupergroup': return chat.type.is_channel ? '频道' : '超级群组'
    }
}

async function listChats(session, {archive=false, query=''}={}) {
    const {invoke,accountId} = session
    const chat_list = {_:archive ? 'chatListArchive' : 'chatListMain'}
    const term = String(query).trim().slice(0,100)
    const {chat_ids} = await invoke(term ? {_: 'searchChatsOnServer',query:term,limit:100}
        : {_: 'getChats',chat_list,limit:100})
    const chats = []
    for (const id of chat_ids) {
        const chat = await invoke({_: 'getChat',chat_id:id})
        const kind = chatKind(chat,accountId)
        if (kind) chats.push({id:String(chat.id),title:chat.title.slice(0,160),kind})
    }
    return {chats,accountId}
}

function attachment(c) {
    switch (c._) {
        case 'messagePhoto': {
            const sizes = c.photo?.sizes || []
            const largest = sizes.reduce((a,b) => !a || b.width*b.height > a.width*a.height ? b : a, null)
            return {file:largest?.photo, name:'photo.jpg'}
        }
        case 'messageVideo': return {file:c.video.video, name:c.video.file_name || 'video.mp4'}
        case 'messageDocument': return {file:c.document.document, name:c.document.file_name}
        case 'messageAudio': return {file:c.audio.audio, name:c.audio.file_name}
        case 'messageAnimation': return {file:c.animation.animation, name:c.animation.file_name || 'animation.mp4'}
        case 'messageVoiceNote': return {file:c.voice_note.voice, name:'voice.ogg'}
        default: return {}
    }
}

async function project(session, step, chat, message, options) {
    if (!message.can_be_saved || message.self_destruct_type || message.auto_delete_in > 0 ||
        message.sending_state || message.scheduling_state || message.restriction_info) return
    const c = message.content
    const type = c._.slice('message'.length).replace(/^./,ch => ch.toLowerCase())
    if (step.kind !== 'all' && type !== step.kind) return
    const text = c.text?.text ?? c.caption?.text ?? c.poll?.question?.text ?? ''
    if (!text.toLowerCase().includes(step.keyword.toLowerCase())) return
    const {file,name} = attachment(c)
    const sender = message.sender_id
    const values = {
        chatId:chat.id, chat:chat.title, id:message.id, time:new Date(message.date*1000).toISOString(),
        type, text, signature:message.author_signature, sender:sender?.user_id ?? sender?.chat_id,
        reply:message.reply_to?.message_id, views:message.interaction_info?.view_count, file:name
    }
    const row = step.fields.map(f => ({
        key:'telegram.'+f, source:'telegram', name:fields[f], type:'Text', value:String(values[f] ?? ''), status:'ok'
    }))
    if (step.media && file && !options.preview) {
        const field = row.find(f => f.key === 'telegram.path')
        Object.assign(field, await saveFile(session, file, name, options))
    }
    return row
}

// History is newest first. A limited incremental run may leave a gap between
// the previous high water mark and this batch. Visit that gap before advancing.
async function collect(session, step, options={}) {
    validate(step)
    if (session.accountId !== step.accountId) throw Error('Telegram 账号已更换，请重新选择会话')
    const chat_id = Number(step.chatId)
    const check = () => { if (options.signal?.aborted) throw Error('TASK_CANCELLED') }
    check()
    const chat = await session.invoke({_: 'getChat', chat_id})
    if (chat.id !== chat_id || !chatKind(chat,session.accountId)) throw Error('此会话不允许保存内容')
    const fingerprint = JSON.stringify([step.accountId,step.chatId,step.keyword,step.kind,step.since,step.until])
    const prior = step.incremental && !options.preview && options.cursor?.fingerprint === fingerprint ? options.cursor : null
    const floor = prior?.last ?? 0
    let high = prior?.high ?? floor, before = prior?.before ?? 0, scanned = 0, gap = false
    const limit = options.preview ? Math.min(100,step.limit) : step.limit
    const rows = []
    // Jump directly to a historical range instead of spending the scan
    // allowance on newer messages that cannot match the selected date.
    let anchor = 0
    const end = step.until && Date.parse(step.until)/1000 + 86399
    if (!before && end && end < Date.now()/1000) {
        try {
            const latest = await session.invoke({_: 'getChatMessageByDate', chat_id, date:end})
            anchor = latest.id
        } catch (error) {
            if (error.code !== 404) throw error
            return {rows,scanned,cursor:{fingerprint,last:floor}}
        }
    }
    scan: while (scanned < limit) {
        check()
        const {messages} = await session.invoke({_: 'getChatHistory', chat_id, from_message_id:before || anchor,
            offset:0, limit:Math.min(100,limit-scanned+2), only_local:false})
        check()
        const start = before
        for (const m of messages) {
            if (m.chat_id !== chat_id || !Number.isSafeInteger(m.id) || m.id <= 0) throw Error('Telegram 消息标识无效')
            if (before && m.id >= before) continue // TDLib includes the previous page boundary.
            if (m.id <= floor) break scan
            if (step.since && m.date*1000 < Date.parse(step.since)) break scan
            if (scanned === limit) { gap = true; break scan }
            before = m.id
            high = Math.max(high,m.id)
            scanned++
            if (end && m.date > end) continue
            check()
            const row = await project(session,step,chat,m,options)
            if (row) rows.push(row)
            if (options.preview && rows.length >= 5) break scan
        }
        options.progress?.({scanned,matched:rows.length})
        if (before === start) break
        if (scanned === limit && floor) gap = true // A short page may not include the next ID.
    }
    check()
    // First run intentionally starts with a bounded recent window.
    const cursor = gap && floor ? {fingerprint,last:floor,high,before} : {fingerprint,last:high}
    return {rows,scanned,cursor}
}

module.exports = {listChats,collect}
