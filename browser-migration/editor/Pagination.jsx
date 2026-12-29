import React from 'react'
import {Button,Checkbox,Input,InputNumber,Space} from 'antd'

function ScrollOptions({config,update,selected,busy}) {
    return <>
        <label>滚动方式　<select aria-label="滚动方式" value={config.distance} disabled={busy}
            onChange={e=>update({distance:e.target.value})}>
            <option value="bottom">滚到底部，等待追加</option>
            <option value="screen">逐屏滚动，保留重叠区域</option>
        </select></label>
        <Input aria-label="滚动区域 XPath" placeholder="整页滚动留空，局部列表填写容器 XPath"
            disabled={busy} value={config.containerXPath} onChange={e=>update({containerXPath:e.target.value})}/>
        <Button disabled={busy||!selected} onClick={()=>update({containerXPath:selected})}>使用选中的滚动区域</Button>
        <Input aria-label="行唯一标识属性" placeholder="行唯一标识属性，可选，如 data-id" disabled={busy}
            value={config.keyAttribute} onChange={e=>update({keyAttribute:e.target.value.trim()})}/>
        <small>首屏计为第 1 批。默认按行文本和链接识别新增内容。复用行元素的列表建议逐屏滚动，并填写每条数据稳定且唯一的属性名。</small>
    </>
}

export default function Pagination({node,selection,redraw,busy,nested}) {
    const config=node.pagination
    const selected=!selection?.useLoop && selection?.absXPaths?.length===1 ? selection.absXPaths[0] : ''
    const scrolling=config?.mode==='scroll'
    function update(patch) {
        if (patch) node.pagination={...config,...patch}
        else delete node.pagination
        redraw()
    }
    function switchMode(mode) {
        if (mode==='scroll') node.pagination={mode,maxPages:10,timeout:5,distance:'bottom',containerXPath:'',keyAttribute:''}
        else node.pagination={xpath:selected,maxPages:5,timeout:10}
        redraw()
    }
    if (nested && !config) return null
    return <section style={{padding:'10px 16px'}}>
        <Checkbox checked={!!config} disabled={busy} onChange={e=>e.target.checked?switchMode('next'):update(null)}>采集列表后自动翻页</Checkbox>
        {config && <Space direction="vertical" style={{width:'100%',marginTop:8}}>
            <label>加载方式　<select aria-label="列表加载方式" disabled={busy} value={scrolling?'scroll':'next'}
                onChange={e=>switchMode(e.target.value)}>
                <option value="next">点击下一页</option>
                <option value="scroll">滚动加载更多</option>
            </select></label>
            {nested && <span>请移出上级元素列表，或关闭自动翻页。</span>}
            {scrolling?<ScrollOptions {...{config,update,selected,busy}}/>:<>
                <span>在网页上选择一个“下一页”按钮，或填入 XPath。仅完整运行时翻页。</span>
                <Input aria-label="下一页 XPath" value={config.xpath??''} disabled={busy}
                    placeholder="下一页按钮 XPath" onChange={e=>update({xpath:e.target.value})}/>
                <Button disabled={busy||!selected} onClick={()=>update({xpath:selected})}>使用选中的下一页按钮</Button>
            </>}
            <Space wrap>
                <label>最多采集 <InputNumber aria-label={scrolling?'最多滚动批数':'最多采集页数'} disabled={busy}
                    min={1} max={100} precision={0} value={config.maxPages} onChange={maxPages=>update({maxPages})}/> {scrolling?'批':'页'}</label>
                <label>等待更新 <InputNumber aria-label="翻页等待秒数" disabled={busy} min={1} max={60} precision={0}
                    value={config.timeout} onChange={timeout=>update({timeout})}/> 秒</label>
            </Space>
        </Space>}
    </section>
}
