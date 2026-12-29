import React from 'react'
import {Button,Checkbox,Input,InputNumber,Space} from 'antd'

export default function Pagination({node,selection,redraw,busy,nested}) {
    const config=node.pagination
    const selected=!selection?.useLoop && selection?.absXPaths?.length===1 ? selection.absXPaths[0] : ''
    function update(patch) {
        if (patch) node.pagination={...config,...patch}
        else delete node.pagination
        redraw()
    }
    if (nested && !config) return null
    return <section style={{padding:'10px 16px'}}>
        <Checkbox checked={!!config} disabled={busy} onChange={e=>update(e.target.checked?
            {xpath:selected,maxPages:5,timeout:10}:null)}>采集列表后自动翻页</Checkbox>
        {config && <Space direction="vertical" style={{width:'100%',marginTop:8}}>
            <span>{nested?'请移出上级元素列表，或关闭自动翻页。':'在网页上选择一个“下一页”按钮，或填入 XPath。仅完整运行时翻页。'}</span>
            <Input aria-label="下一页 XPath" value={config.xpath??''} disabled={busy}
                placeholder="下一页按钮 XPath" onChange={e=>update({xpath:e.target.value})}/>
            <Space wrap>
                <Button disabled={busy||!selected} onClick={()=>update({xpath:selected})}>使用选中的下一页按钮</Button>
                <label>最多采集 <InputNumber aria-label="最多采集页数" disabled={busy} min={1} max={100} precision={0}
                    value={config.maxPages} onChange={maxPages=>update({maxPages})}/> 页</label>
                <label>等待更新 <InputNumber aria-label="翻页等待秒数" disabled={busy} min={1} max={60} precision={0}
                    value={config.timeout} onChange={timeout=>update({timeout})}/> 秒</label>
            </Space>
        </Space>}
    </section>
}
