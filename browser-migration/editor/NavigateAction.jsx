import React from 'react'
import {Button,Checkbox,Input,InputNumber,Space} from 'antd'

export default function NavigateAction({s,redraw,busy,currentUrl}) {
    // Keep per-address legacy options when editing the associated line.
    const addresses=s.List.map(item=>item.value).join('\n')
    function change(text) {
        const lines=text.split(/\r?\n/)
        const previous=new Map(s.List.map(item=>[item.value,item]))
        s.List=lines.map((value,i)=>({...(s.List[i]?.value===value?s.List[i]:previous.get(value)),value}))
        redraw()
    }
    return <div className="address-settings">
        <Space wrap>
            <label htmlFor="addresses">网址列表 · 每行一个</label>
            <Button size="small" disabled={busy||!currentUrl||s.List.some(x=>x.value===currentUrl)}
                onClick={()=>change([addresses.trimEnd(),currentUrl].filter(Boolean).join('\n'))}>添加当前网页</Button>
        </Space>
        <Input.TextArea id="addresses" autoSize={{minRows:3,maxRows:9}} disabled={busy}
            value={addresses} onChange={e=>change(e.target.value)} placeholder="https://example.com"/>
        <Space wrap>
            <Checkbox disabled={busy} checked={!!s.NewPage} onChange={e=>{s.NewPage=e.target.checked;redraw()}}>在新标签页打开</Checkbox>
            <label>最大递归层数 <InputNumber disabled={busy} min={0} precision={0} value={s.MaxRec??0}
                onChange={depth=>{s.MaxRec=depth;redraw()}}/></label>
        </Space>
    </div>
}
