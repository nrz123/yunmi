// Shared by the editor and native host. No TDLib or platform dependencies.
const fields = {
    chatId: '会话 ID', chat: '会话名称', id: '消息 ID', time: '发送时间 (UTC)',
    sender: '发送者 ID', signature: '作者签名', type: '消息类型', text: '正文或说明',
    reply: '回复消息 ID', replyChat: '回复所在会话 ID', topic: '论坛话题 ID', album: '相册 ID',
    edited: '编辑时间 (UTC)', links: '正文链接', views: '浏览量', forwards: '转发数',
    replies: '回复数', reactions: '表情反应总数', file: '文件名', path: '本地附件'
}
const kinds = {all:'全部', text:'文本', photo:'图片', video:'视频', document:'文件', audio:'音频', voiceNote:'语音', animation:'动画', videoNote:'视频留言', poll:'投票', sticker:'贴纸'}
const defaults = () => ({
    chatId: '', accountId: '', title: '', limit: 100, keyword: '', kind: 'all',
    since: '', until: '', incremental: true, backfill: false, media: false,
    fields: ['chat', 'chatId', 'id', 'time', 'sender', 'type', 'text']
})
const validId = n => typeof n === 'string' && /^-?[1-9]\d*$/.test(n) && Number.isSafeInteger(Number(n))
function validate(step, required = true) {
    const allowed = new Set(['key', 'nodeName', 'List', ...Object.keys(defaults())])
    if (step.nodeName !== 'TelegramAction' || Object.keys(step).some(k => !allowed.has(k)) ||
        (step.List != null && (!Array.isArray(step.List) || step.List.length))) throw Error('无效的 Telegram 节点')
    const {chatId,accountId,fields:selection,limit,keyword,title,kind,media,incremental,since,until} = step
    if (step.backfill !== undefined && (typeof step.backfill !== 'boolean' || (step.backfill && !incremental)))
        throw Error('历史回采需要启用增量采集')
    if (required || chatId || accountId) {
        if (!validId(chatId) || !validId(accountId) || Number(accountId) <= 0) throw Error('请从本地账号重新选择 Telegram 会话')
    }
    if (!Number.isInteger(limit) || limit < 1 || limit > 1000) throw Error('每次检查的消息数应为 1 到 1000')
    if (typeof keyword !== 'string' || keyword.length > 200 || typeof title !== 'string' || title.length > 160 ||
        typeof media !== 'boolean' || typeof incremental !== 'boolean' || typeof kind !== 'string' || !Object.hasOwn(kinds,kind))
        throw Error('无效的 Telegram 筛选条件')
    for (const d of [since,until]) {
        if (d === '') continue
        if (typeof d !== 'string' || !/^\d{4}-\d\d-\d\d$/.test(d) || !Number.isFinite(Date.parse(d)) ||
            new Date(d).toISOString().slice(0,10) !== d) throw Error('日期格式应为 YYYY-MM-DD')
    }
    if (since && until && since > until) throw Error('起始日期不能晚于结束日期')
    if (!Array.isArray(selection) || !selection.length || selection.length > Object.keys(fields).length ||
        new Set(selection).size !== selection.length || selection.some(f => typeof f !== 'string' || !Object.hasOwn(fields,f)) ||
        media !== selection.includes('path')) throw Error('请检查 Telegram 提取字段和附件设置')
}
function sources(steps) {
    const telegram = []
    let web = false
    function visit(nodes) {
        for (const node of nodes) {
            if (node.nodeName === 'TelegramAction') telegram.push(node)
            else if (!['QuitAction','WaitAction'].includes(node.nodeName)) web = true
            if (node.steps) visit(node.steps)
        }
    }
    visit(steps)
    return {telegram,web}
}
function permissions(nodes) {
    return nodes.map(({accountId,chatId,media,backfill,limit,since,until}) =>
        ({accountId,chatId,media,limit,since,until,backfill:!!backfill}))
}
function unbind(task) {
    for (const step of sources(task.steps).telegram) {
        step.chatId = step.accountId = step.title = ''
    }
    return task
}
module.exports = {fields, kinds, defaults, validate, sources, permissions, unbind}
