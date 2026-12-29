import React,{useState} from 'react'
import {Button,Checkbox,Input,InputNumber,Space} from 'antd'
import {fields,kinds,validate,permissions} from '../telegram/schema.cjs'
import {native} from './bridge.js'

export function confirmSources(nodes) {
    if (!nodes.length) return {text:'', request:{}}
    nodes.forEach(s => validate(s))
    const scope = nodes.map(s => '账号 '+s.accountId+' · '+s.title+' ('+s.chatId+') · 检查 '+s.limit+' 条'+(s.backfill?' · 历史回采后追踪新增':'')+(s.media?' · 保存附件':'')).join('\n')
    return {
        text:'\n仅采集有权保存的 Telegram 内容。\n'+scope,
        request:{confirmTelegram:permissions(nodes)}
    }
}

export default function TelegramAction({s,redraw,busy,go,sample}) {
    const [query,setQuery] = useState('')
    const [archive,setArchive] = useState(false)
    const [list,setList] = useState(null)
    const change = patch => { Object.assign(s,patch); redraw() }
    const refresh = () => go(async () => {
        setList(null)
        const data = await native({type:'telegramChats',archive,query})
        setList(data)
    })
    function choose(value) {
        const chat = list?.chats.find(item => item.id === value)
        if (chat) change({accountId:list.accountId,chatId:chat.id,title:chat.title})
    }
    function toggle(key,on) {
        const next = on ? [...s.fields,key] : s.fields.filter(f => f !== key)
        change({fields:next,media:next.includes('path')})
    }
    return <div className="telegram-settings">
        {!s.chatId && !list && <p>首次登录请在 browser-migration 目录运行 <code>{navigator.platform.startsWith('Win')?'npm.cmd':'npm'} run telegram:login</code>，在本机终端完成授权。</p>}
        <Space wrap>
            <Input aria-label="搜索 Telegram 会话" placeholder="按名称搜索已有会话" value={query}
                onChange={e=>setQuery(e.target.value)} disabled={busy} onPressEnter={refresh}/>
            <Checkbox checked={archive} disabled={busy || !!query.trim()} onChange={e=>setArchive(e.target.checked)}>已归档</Checkbox>
            <Button disabled={busy} onClick={refresh}>{query.trim()?'搜索会话':'刷新会话'}</Button>
        </Space>
        {list && <label>账号 {list.accountId}
            <select aria-label="选择 Telegram 会话" disabled={busy} value={s.accountId === list.accountId ? s.chatId : ''} onChange={e=>choose(e.target.value)}>
                <option value="">{list.chats.length?'请选择会话':'没有匹配的可用会话'}</option>
                {list.chats.map(c=><option key={c.id} value={c.id}>{c.kind} · {c.title} ({c.id})</option>)}
            </select>
        </label>}
        {s.chatId && <strong>已绑定 {s.title} ({s.chatId})</strong>}
        <Space wrap>
            <label>每次最多检查 <InputNumber aria-label="检查消息数" min={1} max={1000} precision={0} value={s.limit} disabled={busy} onChange={limit=>change({limit})}/> 条</label>
            <select aria-label="Telegram 消息类型" disabled={busy} value={s.kind} onChange={e=>change({kind:e.target.value})}>
                {Object.entries(kinds).map(([key,label])=><option key={key} value={key}>{label}</option>)}
            </select>
            <Input aria-label="Telegram 关键词" placeholder="正文或说明包含" maxLength={200} value={s.keyword} disabled={busy} onChange={e=>change({keyword:e.target.value})}/>
        </Space>
        <Space wrap>
            <label>起始日期 (UTC) <input type="date" value={s.since} disabled={busy} onChange={e=>change({since:e.target.value})}/></label>
            <label>结束日期 (UTC) <input type="date" value={s.until} disabled={busy} onChange={e=>change({until:e.target.value})}/></label>
        </Space>
        <Checkbox checked={s.incremental} disabled={busy} onChange={e=>change({incremental:e.target.checked,backfill:e.target.checked && !!s.backfill})}>增量采集，保存结果后记录进度</Checkbox>
        {s.incremental && <Checkbox checked={!!s.backfill} disabled={busy}
            onChange={e=>change({backfill:e.target.checked})}>分批回采历史，再追踪新增</Checkbox>}
        {s.backfill && <small>每次运行向前回采一批，直到起始日期或可读历史末尾。切换回采模式会重建进度，可能与旧批次重复。</small>}
        <fieldset><legend>提取字段</legend>
            {Object.entries(fields).map(([key,label])=><Checkbox key={key} disabled={busy} checked={s.fields.includes(key)}
                onChange={e=>toggle(key,e.target.checked)}>{key==='path'?'下载附件（单个 ≤ 100 MiB）':label}</Checkbox>)}
        </fieldset>
        {sample && <section className="telegram-sample">
            <strong>预览 {sample.count} 条，已检查 {sample.scanned} 条。预览不下载附件，不更新进度。</strong>
            {sample.preview.map((row,i)=><dl key={i}>{row.map((f,j)=><div key={j}><dt>{f.name}</dt><dd>{f.value}</dd></div>)}</dl>)}
        </section>}
    </div>
}
