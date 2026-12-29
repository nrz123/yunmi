import React from 'react'
import {labels} from './model.js'

export function progressText(p) {
    if (p.scrollRound) return '滚动采集第 '+p.scrollRound+' 批，本批新增 '+p.added+' 行'
    if (p.page) return '正在采集列表第 '+p.page+' 页'
    if (p.scanned!=null) {
        const source=p.chatCount>1 ? '会话 '+p.chatIndex+' / '+p.chatCount+'，' : ''
        return 'Telegram '+source+'已检查 '+p.scanned+' 条，匹配 '+p.matched+' 条'
    }
    return '执行中：'+(labels[p.nodeName]||p.nodeName)+'（步骤 '+p.completed+'）'
}

const warnings={
    CUSTOM_USER_AGENT_IGNORED:'旧任务自定义 User-Agent 未应用',
    TELEGRAM_HISTORY_PENDING:'还有更早的历史消息，请继续运行',
    TELEGRAM_PENDING:'尚有增量待检查，请继续运行',
    TELEGRAM_CURSOR_NOT_SAVED:'增量进度未保存，下次可能重复',
    TELEGRAM_UNAVAILABLE:'部分会话不可访问，已跳过并保留原进度'
}
export function completionText(r) {
    const details=['已完成 '+r.count+' 条记录','媒体文件 '+(r.assetCount||0)+' 个']
    if (r.telegramScanned!=null) details.push('Telegram 已检查 '+r.telegramScanned+' 条')
    for (const code of r.warnings||[]) if (warnings[code]) details.push(warnings[code])
    return details.join('；')
}

export function ChatReport({stats}) {
    if (!stats?.length) return null
    const labels={history:'历史回采中',pending:'还有新增',unavailable:'无权访问或保存，已跳过',done:'完成'}
    return <details open={stats.length>1}>
        <summary>会话明细{stats.length===50?'（最多显示 50 项）':''}</summary>
        <ul className="telegram-report">{stats.map((s,i)=><li key={i}>
            {s.title} ({s.chatId}) · {labels[s.status]} · 检查 {s.scanned} 条，匹配 {s.matched} 条
        </li>)}</ul>
    </details>
}
