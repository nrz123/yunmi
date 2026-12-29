import React from 'react'
import {Button,Checkbox} from 'antd'
import {maxChats,targets} from '../telegram/schema.cjs'

export default function ChatPicker({step,list,change,busy}) {
    const chosen=step.chatId?targets(step):[]
    const ids=new Set(chosen.map(c=>c.chatId))
    const mismatch=list && chosen.length>0 && list.accountId!==step.accountId
    function select(chats) {
        const [first,...extraChats]=chats
        const fields=extraChats.length && !step.fields.includes('chatId') ? ['chatId',...step.fields] : step.fields
        change({accountId:first?(step.accountId||list.accountId):'',chatId:first?.chatId||'',
            title:first?.title||'',extraChats,fields})
    }
    function remove(id) {
        select(chosen.filter(c=>c.chatId!==id))
    }
    function bind(chat) {
        return {chatId:chat.id,title:chat.title}
    }
    return <>
        {mismatch && <p role="alert">本地账号已切换。如需改绑，请先移除之前选择的所有会话。</p>}
        {list && !mismatch && <>
            <section className="chat-picker" aria-label="选择 Telegram 会话">
                <strong>账号 {list.accountId} · 已选 {chosen.length} / {maxChats}</strong>
                <small> 支持多选，切换搜索保留选择</small>
                {!list.chats.length&&<p>没有匹配的可用会话</p>}
                <div>{list.chats.map(c=><Checkbox key={c.id} checked={ids.has(c.id)}
                    disabled={busy||(!ids.has(c.id)&&chosen.length>=maxChats)}
                    onChange={e=>e.target.checked?select([...chosen,bind(c)]):remove(c.id)}>
                    {c.kind} · {c.title} ({c.id})
                </Checkbox>)}</div>
            </section>
        </>}
        {chosen.length>0 && <div className="chat-chosen">
            <strong>已绑定 {chosen.length} 个会话</strong>
            {chosen.map((chat,i)=><div key={chat.chatId}>
                <span>{chat.title} ({chat.chatId})</span>
                {i===0?<small>预览对象</small>:<Button size="small" disabled={busy}
                    onClick={()=>select([chat,...chosen.filter(c=>c.chatId!==chat.chatId)])}>设为预览</Button>}
                <Button size="small" disabled={busy} onClick={()=>remove(chat.chatId)}>移除</Button>
            </div>)}
            {chosen.length>1 && <small>每个会话最多检查 {step.limit} 条，合计 {chosen.length*step.limit} / 5000 条。多会话保留会话 ID。</small>}
        </div>}
    </>
}
