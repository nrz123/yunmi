import {mediaMessage} from '../media-message.cjs'
import React from 'react'
import {labels} from './model.js'

const events={
    relocated:'行内字段已重新定位',ambiguous:'候选字段不唯一，已留空',
    listChanged:'列表已变化，重采当前网址',retryWeb:'网页重试',retryTelegram:'Telegram 重试',skipUrl:'跳过失效网址',
    repeatedPage:'遇到重复页面，结束列表',stalledList:'列表未更新，结束翻页',repeatLink:'跳过重复递归链接'
}
export function scheduleNote({missed,partial}) {
    return (missed?' · 连接失败 '+missed+' 轮':'')+(partial?' · 部分会话跳过 '+partial+' 轮':'')
}
export function progressText(p) {
    if (p.media==='audio') return '正在按播放顺序修复分段音频'
    if (p.media==='mux') return '正在合并音视频轨道'
    if (p.media==='mse') return '正在采集音视频分段 · 已写入 '+(p.bytes/1048576).toFixed(1)+' MiB'
    if (p.media==='download') return '正在保存视频文件'
    if (p.resuming) return '正在核对断点 · 已保存 '+p.savedRows+' 条'
    if (p.savedRows) return '已暂存 '+p.savedRows+' 条，继续采集'
    if (p.retry) return events[p.issue]+' · '+p.seconds+' 秒后进行第 '+p.retry+' / 2 次重试'
    if (p.issue) return events[p.issue]||p.issue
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
    TELEGRAM_DEFERRED:'部分会话暂时无法读取，已保留原进度',
    TELEGRAM_UNAVAILABLE:'部分会话不可访问，已跳过并保留原进度'
}
export function completionText(r) {
    const details=['已完成 '+r.count+' 条记录','媒体文件 '+(r.assetCount||0)+' 个']
    if (r.mediaFailures) {
        const reason=r.mediaError||r.preview?.flat().find(f=>f.mediaError)?.mediaError
        details.push('媒体保存失败 '+r.mediaFailures+' 项'+(reason?'，'+mediaMessage(reason):'，请查看完整数据表'))
    }
    if (r.telegramScanned!=null) details.push('Telegram 已检查 '+r.telegramScanned+' 条')
    for(const [key,n] of Object.entries(r.recovery||{})) if(events[key]) details.push(events[key]+' '+n+' 次')
    for (const code of r.warnings||[]) if (warnings[code]) details.push(warnings[code])
    return details.join('；')
}

export function ChatReport({stats}) {
    if (!stats?.length) return null
    const labels={deferred:'网络异常，保留原进度',history:'历史回采中',pending:'还有新增',unavailable:'无权访问或保存，已跳过',done:'完成'}
    return <details open={stats.length>1}>
        <summary>会话明细{stats.length===50?'（最多显示 50 项）':''}</summary>
        <ul className="telegram-report">{stats.map((s,i)=><li key={i}>
            {s.title} ({s.chatId}) · {labels[s.status]} · 检查 {s.scanned} 条，匹配 {s.matched} 条
        </li>)}</ul>
    </details>
}

export function ResumeDetails({info,notice}) {
    return <>
        <p>已保存 {info.count} 条。将从第 {info.source} / {info.total} 个网址继续。
            {info.batch>0&&<>第 {info.batch} 批已处理 {info.offset} 行。</>}</p>
        <p>会核对列表内容和顺序。如有变化，仅重新采集当前网址，并替换该网址的旧记录。</p>
        {notice&&<p>{notice}</p>}
    </>
}
