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
    for (const id of new Set(chat_ids)) {
        let chat
        try { chat = await invoke({_: 'getChat',chat_id:id}) }
        catch (error) {
            if ([403,404].includes(error.code)) continue
            throw error
        }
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
        case 'messageVideoNote': return {file:c.video_note.video, name:'video-note.mp4'}
        case 'messageVoiceNote': return {file:c.voice_note.voice, name:'voice.ogg'}
        default: return {}
    }
}

// TDLib entity offsets and JS string indices both use UTF-16 code units.
// Keep URLs as plain text. Never follow them or request a link preview.
function messageLinks(formatted) {
    const links = new Set()
    for (const entity of formatted?.entities || []) {
        const {type,offset,length} = entity
        if (type._ === 'textEntityTypeTextUrl') links.add(type.url)
        if (type._ === 'textEntityTypeUrl') links.add(formatted.text.slice(offset,offset+length))
    }
    return [...links].join('\n')
}

async function project(session, step, chat, message, options) {
    if (!message.can_be_saved || message.self_destruct_type || message.self_destruct_in > 0 || message.auto_delete_in > 0 ||
        message.content?.is_secret || message.sending_state || message.scheduling_state || message.restriction_info) return
    const c = message.content
    const type = c._.slice('message'.length).replace(/^./,ch => ch.toLowerCase())
    if (step.kind !== 'all' && type !== step.kind) return
    const formatted = c.text ?? c.caption ?? c.poll?.question
    const text = formatted?.text ?? c.sticker?.emoji ?? ''
    if (!text.toLowerCase().includes(step.keyword.toLowerCase())) return
    const {file,name} = attachment(c)
    const sender = message.sender_id
    const info = message.interaction_info
    const values = {
        chatId:chat.id, chat:chat.title, id:message.id, time:new Date(message.date*1000).toISOString(),
        type, text, signature:message.author_signature, sender:sender?.user_id ?? sender?.chat_id,
        reply:message.reply_to?.message_id || '', replyChat:message.reply_to?.chat_id || '',
        topic:message.topic_id?.forum_topic_id, album:message.media_album_id === '0' ? '' : message.media_album_id,
        edited:message.edit_date ? new Date(message.edit_date*1000).toISOString() : '',
        links:step.fields.includes('links') ? messageLinks(formatted) : '',
        views:info?.view_count, forwards:info?.forward_count, replies:info?.reply_info?.reply_count,
        reactions:info?.reactions?.reactions?.reduce((sum,r) => sum+r.total_count,0), file:name
    }
    const row = step.fields.map(f => ({
        key:'telegram.'+f, source:'telegram', name:fields[f], type:'Text', value:String(values[f] ?? ''), status:'ok'
    }))
    if (step.media && file && !options.preview) {
        const field = row.find(f => f.key === 'telegram.path')
        Object.assign(field, await saveFile(session, file, name, options, type))
    }
    return row
}

// History is newest first. A limited incremental run may leave a gap between
// the previous high water mark and this batch. Visit that gap before advancing.
async function collect(session, step, options={}) {
    validate(step)
    if (step.extraChats?.length) throw Error('请选择一个会话预览')
    if (session.accountId !== step.accountId) throw Error('Telegram 账号已更换，请重新选择会话')
    const chat_id = Number(step.chatId)
    const check = () => { if (options.signal?.aborted) throw Error('TASK_CANCELLED') }
    check()
    const chat = await session.invoke({_: 'getChat', chat_id})
    if (chat.id !== chat_id) throw Error('Telegram 会话标识不匹配')
    if (!chatKind(chat,session.accountId)) throw Object.assign(Error('此会话不允许保存内容'),{code:403})
    const scope = [step.accountId,step.chatId,step.keyword,step.kind,step.since,step.until]
    // Preserve the original scope string for previously saved forward-only tasks.
    if (step.backfill) scope.push('history')
    const fingerprint = JSON.stringify(scope)
    const prior = step.incremental && !options.preview && options.cursor?.fingerprint === fingerprint ? options.cursor : null
    // Freeze the top ID during an initial historical sweep. Once the lower
    // bound is reached it becomes the floor for the normal catch-up pass.
    const history = step.backfill && !options.preview && (!prior || !!prior.older)
    const floor = history ? 0 : prior?.last ?? 0
    let high = prior?.high ?? prior?.last ?? 0
    let before = prior?.older ?? prior?.before ?? 0
    let scanned = 0, gap = false
    const limit = options.preview ? Math.min(100,step.limit) : step.limit
    const rows = []
    // Jump directly to a historical range instead of spending the scan
    // allowance on newer messages that cannot match the selected date.
    let anchor = 0
    const end = step.until ? Date.parse(step.until)/1000 + 86399 : null
    if (!before && end !== null && end < Date.now()/1000) {
        try {
            const latest = await session.invoke({_: 'getChatMessageByDate', chat_id, date:end})
            anchor = latest.id
        } catch (error) {
            if (error.code !== 404) throw error
            return {rows,scanned,cursor:{fingerprint,last:floor}}
        }
    }
    // At the limit, look at the next eligible ID only. This distinguishes a
    // full final page from a pending range even when a response was short.
    scan: while (true) {
        check()
        const {messages} = await session.invoke({_: 'getChatHistory', chat_id, from_message_id:before || anchor,
            offset:0, limit:Math.min(100,limit-scanned+2), only_local:false})
        check()
        // One inclusive boundary is valid at the end. A replay of an earlier
        // page must never be interpreted as reaching the end of a pending gap.
        if (before && messages.some(m=>m.id>before))
            throw Object.assign(Error('Telegram 返回了重复的历史页，保留原进度'),{temporary:true})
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
            if (end !== null && m.date > end) continue
            check()
            const row = await project(session,step,chat,m,options)
            if (row) rows.push(row)
            if (step.media && row) options.progress?.({scanned,matched:rows.length})
            if (options.preview && rows.length >= 5) break scan
        }
        options.progress?.({scanned,matched:rows.length})
        if (before === start) break
        if (scanned === limit && !prior && !history) break
    }
    check()
    let cursor = {fingerprint,last:high}
    if (gap && history) cursor.older = before
    else if (gap && prior) cursor = {fingerprint,last:floor,high,before}
    return {rows,scanned,cursor}
}

module.exports = {listChats,collect}
