# Yunmi browser migration — functional port

This branch replaces Electron's embedded WebContentsView and IPC bridge with a Chrome extension UI plus a local Native Messaging runner. The original Electron application and its `src/browser.js` task JSON remain unchanged on the main branch. The extension is not an iframe browser: it controls the user's real Chrome tab for element selection/preview and launches a separate, isolated Chrome context for task execution (visible by default; optional headless mode).

## 0.9.1 · 网页刷新后 ID 变化

更新扩展后重新加载云觅，并刷新已打开的目标网页。新点选的元素会自动生成不依赖 ID 的 XPath。云觅优先检查测试属性、字段标记、名称和无障碍标签，也可使用简短按钮文字、类名或父级范围。只在当前页能唯一识别目标时才使用这些特征。如果该特征随后同时匹配多个元素，会返回空匹配，避免默认点击第一个。列表仍可匹配多行。

**修复已保存的定位**

1. 载入原任务。为避免旧按钮触发操作，先取消勾选 **点击流程节点时执行网页操作**。在流程图选中需要修改的节点。
2. 打开目标网页，切到编辑模式，点选正确的元素，然后点 **更新定位**。提取节点有多个字段时，选择要替换的字段。检查结果后保存任务。
3. 如果外层列表也引用了旧 ID，先选中 **元素列表** 节点，点选两行中相同位置的元素，接受相似元素，再点 **更新列表定位**。行内字段继续使用相对路径。翻页和滚动区域可以在列表设置里重新点选。

旧任务和手写 XPath 按原值执行。只有旧 ID 的任务需要重新点选，无法通过过期 ID 确认元素身份。页面没有可区分的特征时会按节点层级和位置定位，此时页面重新排版仍可能改变匹配结果。修改定位后，原来的采集断点可能不再适用。

## 0.9.0 · 从任务列表运行，导入原版任务

更新同一分支的本地服务和扩展。在 `browser-migration` 目录执行 `npm.cmd run build:editor`，然后在 Chrome 扩展管理页重新加载并打开编辑器。如果注册路径和扩展 ID 没有变化，可以沿用现有注册。

- **任务 → 任务管理 → 导入任务** 接受原版 `.kld` 和云觅 JSON。每次导入都会新建任务，保留编辑器草稿。原版文件使用文件名作为任务名。若要在编辑器中替换草稿，使用 **任务 → 导入任务文件**。
- 点击任务名可载入编辑。点击同一行的 **运行** 可直接执行已保存版本。检查任务来源和操作范围后确认。可恢复的网页任务会提供继续或重跑选项。Telegram 任务沿用所选会话和已保存进度。
- 任务进行中可关闭列表，点击 **查看运行** 返回。点击 **停止** 只停止该行。关闭或刷新编辑器会停止列表发起的前台任务。需要关闭编辑器后继续采集 Telegram 时，仍可使用编辑器中的后台定时采集。
- **采集数据** 打开任务结果。**更多** 包含重命名、复制、导出和删除。导出原版 KLD 适用于旧版支持的网页流程。Telegram 和自动翻页或滚动采集请导出 JSON。
- 导入导出不转移专用浏览器会话和 Telegram 账号、会话绑定。手动填写的 Cookie 组、输入内容和代理设置可能包含敏感信息，文件请妥善保管。导入前请确认文件来源。原版数据库和历史结果不会自动导入。
- 文件选择器最多读取 2 MiB。导入 KLD 时去除样本文本和预览结果。保存时单条本地服务消息有 256 KiB 上限，超出时可拆分网址或会话列表。

## 0.8.4 · 分段视频的声音修复

更新本地服务和扩展后，重新运行原任务即可。旧文件保留，修复只作用于新采集的网页 MSE 视频。无需新增操作。网页直链、普通 Blob 和 Telegram 原文件继续按原样保存。

- 依据播放器仍在使用的缓冲区选择音轨。浏览器提供音轨选择信息时优先使用已启用的音轨，多个可用音轨无法区分时默认播放第一条。
- 按浏览器的实际缓冲起点保留音画时间差。MP4 的 HE-AAC 和 HE-AAC v2 转为 AAC-LC，避免部分播放器误读音频格式。
- 对同一音轨里带独立文件头、时间戳重置的连续片段，按播放器时间重新拼接声音。每条音轨最多处理 16 个这类独立片段。普通数据分片不受此数目限制。无法确定顺序或发现缺段时会提示失败。
- 视频画面保留原始编码。需修复的音频会重新编码，音质可能有轻微变化。

## 0.8.3 · 恢复原版的分段视频采集流程

同时更新扩展和本地服务，运行 `npm.cmd run build:editor` 后重新加载扩展，刷新已打开的目标网页。若旧任务的 XPath 指向会消失的封面或播放按钮，请重新点选一次视频。

1. 打开有权保存的视频详情页，加载播放器后开启编辑模式。优先点选视频画面。点到封面或按钮时，云觅会尝试定位同一播放器。只有图片或同时匹配多个播放器时会提示重新选择。
2. 点击 **采集视频** 把字段加入流程，再点 **运行任务** 下载。运行使用独立浏览器，需登录的页面请先在任务的专用会话中正常登录。结果可在 **数据 → 采集数据管理** 中预览，文件保存在用户主目录的 `Downloads/Yunmi/<任务编号>`。
3. 网页直链支持单次返回或连续的 HTTP 206 字节区间，最多 128 段。每段核对起止字节、总大小及服务器提供的版本标识。重复分段、内容变化或格式不符时停止保存该字段。任务完成提示和数据表显示失败原因。
4. 普通 Blob 可以直接读取。对于分段视频（MSE），单一网站的任务会在运行前显示网站地址，确认有权保存后开始采集。多个网站或跳转到其他网站时，在 **工具 → 浏览器设置 → MSE 视频网站** 填写实际播放页的网站源，如 `https://example.com`。每次仅启用一个网站，编辑预览不会启动播放。
5. Telegram 需勾选 **提取字段与附件 → 下载附件**。对视频及视频留言按内容识别扩展名，缺少文件后缀也可识别 MP4、WebM 等格式。已采过的增量消息不会自动重新下载。

任务浏览器在站点脚本执行前接入原版的 `URL.createObjectURL → MediaSource.addSourceBuffer → SourceBuffer.appendBuffer` 调用链。播放尚未结束时，程序静音启动所选播放器，每秒检查一次当前连续的缓冲区。缓冲末端推进超过 2 秒时，向前跳到末端前 2 秒。已完整载入并结束的媒体可以直接合并。正在播放的媒体等到播放结束并核对各轨道覆盖范围，再由 FFmpeg 合并。播放器需要点击页面按钮才能创建时，请在采集节点前增加点击操作。

音视频分轨写入临时文件，每页等待写入的分段最多 64 MiB，单个视频输入上限 1 GiB、最长采集 2 小时。连续 60 秒没有新分段、缺段或播放失败会标记该字段并清理临时文件，后续字段可继续采集。普通直链与 Telegram 附件上限均为 100 MiB，普通 Blob 为 20 MiB。超过 100 MiB 的文件请打开媒体文件夹，用本地播放器查看。暂不支持直播、跨域框架、Worker 创建的 MediaSource、受保护内容及从 HLS/DASH 播放列表直接重建视频。

## 0.8.1 · 操作与数据修复

请同时更新本地服务和扩展。重新构建并加载扩展后，刷新之前打开的目标网页，再重新打开编辑器。本次未增加扩展权限。

- 删除最后一个节点后可以直接添加新节点。新建网页任务后首次打开的网址会填入空白网址列表。运行前检查空流程和缺失的起始网址。导入时先检查列表、节点和字段替换规则，格式错误会提示并保留当前任务。
- 先采集列表标题，再点选任一行的价格并点击 **采集数据**，即可把价格加入原提取节点。补选字段按所在行定位。要添加列表外的字段，请先选中上级网页节点。
- 打开无内容的网址时不会继续在上一个页面上点击或提取。采集弹出详情页后，**操作页面 → 页面回退** 在弹出页没有历史记录时会回到原列表。
- 更新预览样例不会使新断点失效。若在已保存的页面之前丢失下一页入口，会保留原结果并提示检查。当前页只读了一部分时，补完该页后可以首次点击下一页。仍不会为了恢复旧进度重复点击脚本按钮。
- 切换历史结果后刷新页面会保留当前批次。清空历史选择会清空表格并禁用删除操作。
- Telegram 会话列表跳过已失效的会话并去重。定时采集同时遇到临时断线与失效会话时，按临时错误规则处理，不受会话顺序影响。

## 0.8.0 · 网页续采与 Telegram 后台定时采集

请同时更新扩展和本地服务，运行 `npm.cmd run build:editor` 后在 Chrome 扩展管理页重新加载。新增 `storage` 和 `alarms` 两项权限，用于浏览器会话内的定时任务，不增加网站访问范围。旧版未完成的结果仍可查看、导出，因缺少进度信息无法续采。

### 从断点继续

打开原任务，点击 **运行任务**。只有当前流程与最近一次有效断点一致时才显示选择框。**继续采集** 会沿用原结果编号，**从头运行** 会另存结果。修改了任务配置或编辑过快照，请从头运行。

- 支持一个或多个根级 **打开网页** 节点，每个下面直接 **提取数据**，或包含一个 **元素列表 → 提取数据**。可以使用多个网址、翻页和滚动。支持多个字段及多次提取，字段键须唯一。含点击、输入、视频下载、追加字段、递归、条件、会话列表或混合数据源的流程不自动重放。
- 已完成的网址直接跳过。当前网址会重新打开，核对列表内容和顺序，再从已保存行之后提取。核对过程中会重新加载前面的页面或滚动窗口。恢复翻页历史只跟随同源普通链接，无法确认的脚本、表单和按钮会停下来提示。列表发生变化时最多重新采集当前网址一次，重采失败则保留原断点。动态文本、随机行 ID 等变化也可能触发重采。
- 续采任务在首行完成时保存，之后按下方“中途保存”的间隔写入。强制结束进程后，最后一次写盘以后的行可能重读。网站实时变化时仍需核对数据完整性。
- 对上述网页流程，云觅会根据标题、可见表单和验证控件等识别部分登录页、人机验证、拒绝访问和维护页。临时不可用时按下方规则重试。登录和验证需自行处理，程序不会绕过访问限制。

### 网页字段位置变化

使用 **一键选中相似元素** 新建列表字段时，云觅从多行样本中查找共同且行内唯一的标记，如 `data-field` 或类名。列位置变化后只在本行查找。匹配多项时留空并报告，避免错采其他字段。手动修改 XPath 后停用旧标记。旧任务可重新选择字段以使用此功能。

### 关闭编辑器后继续运行 Telegram

选择 **运行方式 → 定时采集**，按需勾选 **关闭编辑器后继续采集**，确认会话和附件范围。默认仍在前台运行。仅支持纯 Telegram 增量任务。同一浏览器会话只允许一个后台任务，重开任一编辑器即可查看轮次、下轮时间和停止任务。每轮结果可在 **数据 → 采集数据管理** 查看。

后台只在浏览器会话内保留调度参数、授权范围和计数，不在扩展调度状态中保存消息正文。每轮结束后再计时，休眠错过的轮次不连续补跑。退出浏览器、重新加载扩展、修改任务、连续三轮临时失败或上一轮执行结果无法确认时，定时采集终止。请核对已保存结果后重新启动。

## 0.7.0 · 长时间采集与异常恢复

### 常用入口

- **任务** 中新建网页或 Telegram 任务，打开任务管理，导入文件或导出当前流程。**数据** 中查看历史和分析。**工具** 中设置浏览器、管理专用会话、打开独立窗口或检查本地服务。目标网页列表在获得焦点时更新。
- **运行任务** 在运行中切换为 **停止运行**。纯 Telegram 增量任务用右侧下拉箭头选择 **定时采集**。侧栏也可直接停止任务。需要停止时优先用按钮，关闭窗口可能来不及保存最后几条记录。
- **打开网页** 节点可每行粘贴一个网址。提取操作建议放在该节点下方的子流程中。单选和批量选择 Telegram 会话共用一个勾选列表，字段和附件选项默认折叠。
- 更新时请同时更新本地服务和扩展，执行下方 Windows 更新命令后重新加载扩展。已授权账号无需重复登录。

### 哪些情况会继续

| 情况 | 处理方式 |
|---|---|
| 正常运行超过 15 分钟 | 有新进度时重新计时。相同进度反复上报不续时。连续 15 分钟无进展或单轮达到 24 小时会停止 |
| 打开网址、读取 Telegram 历史遇到暂时性错误 | 每次只重试失败的读取，通常等待 1 秒、3 秒，共最多两次。服务端要求更长等待时遵守指示，超过 60 秒则放弃本次重试。限流没有明确等待时间时停止。点击、输入、提交和附件下载不会由此机制重放 |
| 网址失效 | URL 列表中遇到 404、410 或重试后仍失败时，跳过该网址及其子操作，继续下一个。连续 3 个网址失败会停止。最后一个网页失败且后续操作依赖页面时停止，避免在错误页面上操作 |
| 翻页停滞或循环 | 列表不更新、返回已访问页面、滚动后反复回到同一列表位置时结束该列表，记录原因。递归产生的同一链接每个打开网页节点每轮处理一次，显式输入的重复网址不被删改 |
| Telegram 部分会话断线 | 单次历史请求等待 60 秒，附件下载等待 180 秒。暂时失联的会话沿用原进度，其他可用会话继续。连续 3 个会话读取失败会暂缓该节点剩余请求。定时采集整轮临时连接失败时等待下一个已安排的轮次，连续 3 轮失败停止，不额外补跑 |
| 账号、授权、任务配置或进度写入异常 | 停止并提示检查。账号无权保存的多会话子项仍按原规则跳过 |

每轮最多 10 万次内部执行检查。连续 1 万次检查未增加结果行时也会停止。结果大小、原有翻页和消息数量限制仍有效。没有自动处理登录、验证码、付费墙或授权问题。

### 中途保存

本地服务在已收集行增加时检查保存条件。新增 50 行或达到上次保存行数的四分之一（取较大值），或距离上次保存超过 30 秒后再有新行时，写入同一结果编号的快照。正常完成后由正式结果替换。主动停止或异常退出时尽力保存现有行，最后一行可能不完整。任务浏览器或进程突然退出时，只能保留已写入的部分。

**数据 → 采集数据管理** 中标为“未完成”的结果可以单独查看和导出，合并历史默认跳过。采集过程中请勿修改快照。只有正式结果落盘后才更新 Telegram 增量位置。不符合上方续采条件的网页流程会从头执行，包含点击或提交的任务请先确认这些操作能否重复。异常中断的 Telegram 批次也可能重新读取。

## 0.6.0 · Telegram 批量与定时采集、网页滚动加载

已有用户请同时更新本地服务代码和扩展。在仓库根目录执行下方“Windows 更新与首次登录”中的更新、安装和构建命令，重新加载扩展。已授权的 Telegram 账号无需重复登录。0.8.0 新增的权限见上方说明。

### 用一个 Telegram 节点采集多个会话

1. 点击 **任务 → 新建 Telegram 任务 → 刷新会话**，勾选有权保存内容的会话。也可先选一个会话，再勾选其他会话。切换归档或搜索不会清除选择。点“移除”可以取消某个会话。
2. 所有已选会话共用该节点的消息类型、日期、关键词、字段、附件及增量设置。需要不同条件时请拆成不同节点。检查条数按每个会话计算，每个节点最多 20 个会话，每次执行合计最多检查 5000 条。多会话结果保留会话 ID。
3. 点“设为预览”切换对象，再点“预览消息”，仅读取选定会话的样例。预览不会下载附件或更新进度。完整运行前请确认列出的账号、所有会话、每个会话的检查条数和附件范围。
4. 完整运行依次读取各会话。结果区的“会话明细”显示检查数、匹配数与待回采状态，最多展示 50 项。多会话节点遇到单个不可访问或禁止保存的会话时，跳过该会话，保留其原进度。若整个节点均不可用，本轮会中止。限流和连接错误的处理方式见 0.7.0。结果写入后才保存增量进度。
5. 原单会话进度可以沿用。变更会话顺序或预览对象不会串用进度。移除某会话后成功运行会清理对应进度，日后重新添加可能重采。导入、导出任务时移除账号和所有会话绑定，导入后需重新选择。

### 定时采集

当任务仅包含一个或多个根级 Telegram 消息节点，且全部开启增量采集时，可在 **运行任务** 旁的下拉菜单中点击 **定时采集**。间隔为 1 至 1440 分钟，运行次数为 2 至 48 次。确认后立即运行第一轮，之后从上一轮完成时开始计时。每一轮独立保存，包括零条结果的轮次。打开 **采集数据管理 → 合并查看同一任务** 可汇总多轮结果。原有合并上限为 100 批、48 MiB。

默认由当前编辑器计时。前台模式下点击“停止运行”、关闭或刷新编辑器后不再安排下一轮。后台模式见上方 0.8.0 说明。浏览器休眠可能延后执行，不补跑错过的轮次。每轮启动前本地服务核对任务配置，其他窗口修改流程后会停止。从 0.7.0 起，遇到临时断线和部分会话不可用的处理方式见上表。定时参数不写入任务，重开后需重新启动。网页、混合流程和嵌套控制流均不参与定时运行。

### 采集滚动加载的网页列表

1. 与普通列表相同，选择重复元素生成“元素列表”和子提取节点。选择最外层的 **元素列表 → 采集列表后自动翻页 → 加载方式 → 滚动加载更多**。
2. 持续追加的列表可选“滚到底部，等待追加”。页面只渲染附近几行时，选“逐屏滚动，保留重叠区域”，每次移动可见区域的 80%。整页滚动时留空滚动区域 XPath。局部滚动时填写唯一容器的 XPath，或选中容器后点“使用选中的滚动区域”。
3. 默认按行文本、首个链接和同内容出现次数判断新增记录，无文本时还会参考图片地址。内容会变化或完全相同的行建议填写稳定、唯一的行属性名，如 `data-id`、`id`、`aria-posinset` 或 `href`。该属性必须在列表行本身，不能是会被循环复用的屏幕位置编号。缺失或同屏重复时会报错。
4. 首屏计为第 1 批，采集上限为 1 至 100 批，等待上限为 1 至 60 秒。每批仅对新增行执行子流程。到达底部后，等待期间没有变化会结束。延迟较长的网站请适当延长等待。仅预览节点时不会自动滚动。

滚动模式旨在处理当前标签页内的纵向列表。列表需有可用的行 XPath。未选择稳定属性时，不同批次的相同文本可能被视为同一记录。虚拟列表高速刷新、跳转到新标签页或子流程改变当前列表时，请先小批量验证。

## 0.5.0 · 网页与 Telegram

### 采集多页网页

1. 用编辑模式点选两行的同一字段，点“一键选中相似元素”，再点“采集数据”。在流程图中选中生成的 **元素列表**。
2. 在网页点选“下一页”按钮，勾选 **采集列表后自动翻页**，检查下一页 XPath。也可直接输入，或点“使用选中的下一页按钮”替换。首次验证建议设为 2 页。优先使用跨页不变的选择器，例如 `//a[@rel="next"]`。首尾页的按钮位置可能不同。
3. 完整运行从当前列表开始，按设置最多采集 1 至 100 页。每次点击后等待列表内容更新，默认 10 秒。缺少或禁用按钮、返回已采集列表、遇到 Break 或达到上限时结束。匹配多个按钮、列表未更新或打开新标签的链接会报错。预览只查看当前列表。
4. 仅最外层的元素列表支持自动翻页。适用于同标签页替换列表的页面。列表是否变化取决于行文本、首个链接和图片地址。相同内容的不同页可能被视为同页。持续追加的瀑布流请使用 0.6.0 的滚动模式。请先确认按钮指向正确，子流程结束时应停留在列表页。

**旧任务兼容提醒**　原版“条件判断 → 数据查重”始终返回假。从本版开始，勾选后会实际触发子流程。将该节点放在提取之后。同一次运行中，同一节点再次遇到字段键、顺序和值相同的当前记录时条件成立。空记录和提取报错的记录不参与查重。查重本身保留原始行。升级前已使用此选项的任务请检查子流程中的点击、输入、退出等操作。

### Telegram 历史回采

在 **Telegram 消息** 中选择会话，设好 UTC 日期范围、消息类型和条数。保留“增量采集”并勾选 **分批回采历史，再追踪新增**。每次运行从上批最早消息之前继续，按检查数量计数，未匹配的消息也占用额度。看到“还有更早的历史消息”时再次运行。回采完成后再运行以补采期间新增的消息。预览仅展示筛选范围内的最近样例。

默认关闭回采，沿用旧任务的增量进度。切换回采模式或更改筛选条件会重建起点，可能与旧结果重叠。混合任务再次运行时也会重跑网页步骤。如果要独立补采历史，建议使用纯 Telegram 任务。新字段包括正文链接、编辑时间、回复会话、论坛话题、相册、转发、回复和表情反应数。新增视频留言、投票和贴纸筛选。投票提取问题，贴纸提取表情，视频留言可按附件选项下载。不会打开消息链接。

### 用采集结果制作离线网页

- 在 **采集数据管理** 中选定一次采集或点“合并查看同一任务”。合并后可用“隐藏重复行”忽略批次时间和编号，按原始字段顺序、来源、键、类型、媒体标记和值比较，保留最近一份。空行和出错记录保留。导出和网页模板会使用当前视图，原始结果不变。
- 在导出范围中选择“导出全部”或“导出筛选结果”，点 **网页模板**。默认模板展示前几个字段。修改 HTML 后，在字段绑定中填选择器，选择文本、鼠标提示、无障碍标签或网页链接。可给同一元素的不同属性分别绑定字段。每个绑定最多 8 条按顺序执行的正则替换，支持捕获组。预览每页 10 条。
- 例如输入 `<article><h2 class="chat"></h2><p class="body"></p></article>`，将 `.chat` 绑定到会话名称，`.body` 绑定到正文。移除多余的默认绑定。点“添加目录”，选择会话名称，再添加下级并选消息类型。在预览区选定需要的类别，点击“导出离线网页”。
- 最多 4 组目录，每组最多 4 级。组内逐级联动，组间取交集。每级最多 1000 个选项。导出文件包含全部匹配记录和目录锚点，最多 2000 条，超出大小限制时先筛选。导出的 HTML 为静态文件，媒体列仅显示路径，无后台服务、账号或远程发布。导出的数据文件请妥善保管。
- 本机模板保存在当前扩展的本地存储中，保存内容包括 HTML、字段映射、正则和目录定义。模板 JSON 不附带采集行和筛选值。更换扩展或清理数据前请导出备份。支持原版包含 `pagehtml`、`placeholders`、`directorys` 的 JSON，后两项可为 JSON 字符串。旧列名不能自动匹配时可手动重新选择。
- 支持常见文本和表格标签，允许 class、id、title、aria-label。文本绑定到无子元素的标签，旧 innerHTML 绑定按纯文本显示。只支持标签、类名、ID、后代与子元素选择器。链接仅允许完整 HTTP(S) 地址，并须绑定在 a 元素上。脚本、事件属性、内嵌资源及自定义样式不受支持。

### 任务与会话


保留 11 种网页节点。完整编辑器增加 **新建 Telegram 任务** 和 **Telegram 消息** 节点。前者创建独立任务，后者可放入已有网页流程，例如在根级依次采集网页和一个已授权群组。纯 Telegram 任务无需绑定网页，也不会启动任务浏览器。桌面和移动端界面自动化不在此版本范围内。

### Windows 更新与首次登录

在仓库根目录使用 PowerShell。已有用户如果扩展 ID、仓库路径和 Node 路径都没变，可以保留原生服务注册。
建议使用 Node 22 和 64 位 Windows。更新后在 chrome://extensions 重新加载插件，并重新打开编辑器。

```powershell
git switch refactor/browser-engine
git pull --ff-only
cd browser-migration
npm.cmd install --include=optional
npm.cmd run build:editor
npm.cmd run telegram:login
```

首次安装请先加载本目录下的 extension，再执行下文的 register-native 步骤。Linux 和 macOS 使用 npm，去掉 .cmd。Telegram 依赖为可选项，仅使用网页的用户无须登录 Telegram。若本机无法加载 TDLib，请检查 Node 及平台架构，并确认安装了 tdl 与 prebuilt-tdlib 对应平台的库。

1. 本地终端提示时输入自己的 [Telegram 应用](https://my.telegram.org/apps) api_id、api_hash，按提示完成现有账号登录。输入不回显。不要把这些值、验证码或密码粘贴进任务、日志或聊天。使用的是官方 TDLib 客户端接口，账号会话独立于 Chrome 和其他 Telegram 客户端。
2. 在编辑器点 **任务 → 新建 Telegram 任务 → 刷新会话**。选择一个有权保存内容的会话。主列表和归档分别显示最多 100 个候选，也可以输入名称搜索账号已有的会话。一次登录绑定一个账号，多会话采集可直接勾选多个会话或在根级添加多个节点。
3. 设置检查条数（1 至 1000，筛选前）、关键词、类型、UTC 日期范围和输出字段。结束日期含当天。点击 **预览消息** 查看至多 5 条样例，最多检查 100 条，每个值最多展示 200 个字符。预览不下载附件，不推进增量进度。
4. 确认范围后 **运行任务**。可选下载允许保存的照片、视频、文件、动画、音频、语音，单个不超过 100 MiB。未知后缀使用 .bin。受保护的会话、禁止保存或带自毁和自动删除标志的消息会跳过。仅在本人有权保存数据且符合 [Telegram API 条款](https://core.telegram.org/api/terms) 的场景使用。请勿将 Telegram 数据用于 AI 训练。此版本用于本地采集，不发送消息、不自动加入群组。
5. 从 **采集数据管理** 查看结果，可搜索、编辑、导出、分析单次结果或预览支持的本地图片、音频和视频。**合并查看同一任务** 将最多 100 批、合计 48 MiB 的数据按时间汇总，保留原批次编号。合并视图仅供查询和导出，返回单次结果后可编辑。网页和 Telegram 分别写入独立行，不把消息内容自动提交给网页。
6. 退出本地 Telegram 账号可运行 `npm.cmd run telegram:logout`。应用配置、数据库密钥和会话存放于用户目录 .yunmi-native/telegram，须保护整个目录。关闭任务或注销不会删除已保存的结果及下载目录。异常退出后仅在确认已无云觅登录或执行进程时移除残留的 in-use.lock。

未启用历史回采时，增量模式首次只读取最近的指定窗口。再运行时按消息 ID 补采新增消息，若新增量超出上限，继续运行可补完未读区间。变更账号、会话、关键词、类型或日期会重新建立起点。编辑旧消息不会触发重新采集。关闭增量可重采最近窗口，包括补下载附件。每个节点的进度按任务单独保存，写入结果成功后才更新。中断可能导致重读。导入或导出任务时移除专用浏览器引用和 Telegram 账号、会话绑定。手动设置的网页 Cookie 仍可能包含敏感内容。

测试使用本机 Chromium、真实 TDLib 的未登录初始化和模拟的授权消息响应。实际登录需用户在本机完成，账号权限、网络、消息种类与 Telegram 客户端条款需在生产部署前复核。浏览器代理设置只适用于网页。

## Build and install

```bash
cd browser-migration
npm install
npm run build:editor
npm test
```

Load `browser-migration/extension` as an unpacked extension at `chrome://extensions`. Open a permitted HTTP(S) page, click the Yunmi extension icon, and use the full editor. The editor can be opened as a separate window; the real web page stays in its Chrome tab. The browser extension uses `activeTab`, `tabs` (to read the active tab URL/title), `scripting`, and explicit cookie access. The `tabs` permission exposes tab metadata, not page contents; page interaction remains user-initiated and per-site HTTP(S) access is requested when selection starts. It does not request blanket host access.

Register the local runner for the current extension ID:

```bash
npm run register-native -- <extension-id> chrome
```

Restart Chrome if it was already open. The native host only accepts the registered extension origin and stores task/result JSON under `~/.yunmi-native` (Windows: the user's home directory). Remove the registered native-host manifest and registry key (Windows) to uninstall it.

## Migrated browser.js behavior

- Task name, save, task list, load, legacy JSON import/export, and full result export streamed in bounded native-message chunks.
- Original 11 action types and React/Ant Design property editors.
- Native React flow tree: add/drag, nested groups, select, reorder, delete, and child insertion. GoJS is not used.
- Real-tab selection: absolute/relative XPath, repeated-element grouping, highlight/clear, text entry, click, repeated click, extraction, and branch creation.
- Node preview for navigation, click, text, edit, page actions, cookie actions, loop and extraction sample data. Clicking an existing canvas node executes its single-node preview by default (including re-clicking the same node). Turn off the visible checkbox for selection-only mode. Cookie changes still require explicit confirmation in the real Chrome session; Wait/Quit control flow runs only during full task execution. Nested previews use the first matching row of each parent loop.
- Cookie groups: explicitly import current-tab cookies after user action, edit, import/export JSON, apply to the current tab for preview, or apply to the isolated task context when running.
- Task runner: navigation, nested pages, popup navigation, cookies, text input/Enter, click/right-click, DOM edit, scrolling/back/reload, branch/else, XPath loops, wait loops, extraction, regex transforms, append/replace rows, recursion via `out` and `MaxRec`, QuitAction Continue/Break/End, progress, cancellation, and result paging.
- Per-task HTTP/HTTPS/SOCKS5 proxy for the isolated run only; execution opens a visible standard Chrome window by default, with a headless option. The current Chrome profile's proxy is not modified.
- IMG canvas extraction is persisted as local files. Direct HTTP(S) video/audio URLs are downloaded when the server returns a video/audio content type; file size is capped at 100 MB. The result JSON references files under the user's `Downloads/Yunmi/<task-id>/` folder.

## Compatibility boundaries

- Existing JSON task structures are retained. The native runner validates imported workflows and refuses unknown node types instead of silently skipping them.
- The local `CheckData` branch now tests repeated rows within the current run. Review existing branch actions before running older tasks.
- The old `Slice` checkbox is retained in task JSON, but the original `src/run.js` did not implement parallel execution for it either.
- Legacy custom User-Agent values are retained in task JSON but intentionally not applied; a warning is returned. The extension uses standard Chrome identity and does not copy Electron fingerprint overrides.
- Direct media, ordinary Blob URLs and browser-permitted canvas extraction are supported. See Authorized MSE collection below for the opt-in clear-media path. Protected content remains excluded.
- Browser-native dialogs, OS file paths, arbitrary JavaScript injection through EditAction, profile-wide cookie extraction, and Electron DevTools APIs are not copied. Cookie reads are explicit and scoped to the current authorized tab; EditAction blocks event-handler and javascript: attributes.
- The original runtime's `Slice` property is data-only. Cross-origin iframe selection, browser extensions pages, and restricted schemes remain subject to Chrome's security boundaries.
- Windows native-host registration and the installed extension workflow need target-machine acceptance testing. Linux and Windows CI exercise Chromium, the React editor, task execution, native protocol, and the Windows `.cmd`/registry launcher. The full extension-to-native-host registry test is skipped in headless Linux because that runner does not expose the user-level host registry. Windows CI validates the launcher and registry entry, but the final installed Chrome extension still needs a smoke test on the target Windows machine. Passing CI does not prove every public website works.

## Tests

`npm test` runs local Chromium fixtures, DOM selection, dynamic content, action execution, cookies, nested loops, recursion, native host persistence, result paging, streamed full-result export, and extension UI. A separate live-acceptance workflow checks public demo sites with static, JavaScript-delayed, and refresh-prone pages; normal `npm test` uses local fixtures.

### Repeated-element selection
In edit mode, click two structurally similar fields in separate rows. Remaining matching fields are marked red with a dashed outline. Click any red field or the one-click similar-element button to accept the loop; selected fields turn green. Clicking another field in the accepted loop selects its matching fields in the other rows. Clear/stop restores the original inline styles. The selector keeps common class constraints at generalized positions and uses positional relative paths rather than restarting at unique descendant IDs.

## Collected data manager (0.3.5)
After building the editor, click 采集数据管理 in either interface or 查看完整数据表 after a run. Existing `-result.json` files are listed without migration. Search all fields or one column; navigate 25 rows per page; edit a field or select and delete rows. Edits are atomic and revision-checked, and do not modify the task or delete media files. Export all or filtered rows as XLSX, CSV (UTF-8 BOM, formula-safe) or JSON. The manager loads the complete bounded result into memory via chunks. Exported XLSX stores strings and rejects values outside Excel limits. Back up data before destructive row deletions. An interrupted writer may leave a `.lock` file: only remove it manually after all manager windows/native hosts have stopped.

## Default editor entry (0.3.6)
Clicking the extension toolbar icon opens the full workflow editor directly in the Chrome side panel. It initially binds the active HTTP(S) tab; if no valid tab is active, choose a target from the webpage selector or enter a URL to create a tab. Changing the target preserves the workflow. The editor provides native-service connection, task list, data manager and an optional independent editor window. The simple `panel.html` is retained only for legacy access and regression coverage, not the default entry.

## Picker lifecycle (0.3.9)
The editor and legacy panel own a long-lived top-frame Chrome Port while element selection is enabled. Closing the UI or disconnecting the port stops the picker and restores styles; switching targets, navigating, or explicitly returning to browsing mode also releases the selection connection. A second owner replaces the first. Refresh a target page once after upgrading if an old content script is still active.

## Navigation during editing (0.3.11)
The full editor remembers editing intent across navigation within the same authorized origin and reconnects when the tab finishes loading. SPA URL changes also reset selection and reconnect. Cross-origin navigation or selecting another tab stops editing until the user explicitly enables it again. Element selection events in the full editor use the current document's owning port, not a global URL comparison. Closing the editor still stops the port and clears highlights.

## Delete complete collection results (0.3.12)
In the data manager, choose a historical result and click 删除整次采集结果. After confirmation, the complete result JSON is permanently deleted, independently of filters or selected rows. The original task, other runs and shared media files are retained. The deletion uses the same revision check and lock as row edits. Export a backup first if needed.

## Video collection (0.3.13)
In editing mode select a video, source element or wrapper containing a video and click 采集视频, or set an extraction field to 抓取视频. Running the task saves ordinary downloadable video/audio files by content hash in Downloads/Yunmi/<task-id>. Common direct formats, normal HTTP redirects and ordinary document-accessible Blob files are supported; direct files are limited to 100 MiB, ordinary Blobs to 20 MiB. The result marks failed fields and the data manager can open the media folder. MediaSource collection uses the exact site confirmed when starting the task. Protected streams and HLS/DASH playlist reconstruction are excluded. Download limits are checked after Playwright receives a direct HTTP response, not a hard network-memory cap. Videos requiring a separate browser login need authorized cookies configured in the task.

## Authorized MSE collection (0.8.4)
The editor derives one exact HTTP(S) origin for a single-site VIDEO task. A manual site in browser settings takes precedence. Confirm the displayed site and your permission to save its clear media. The native runner checks that origin against the saved task before installing the hook in the top-level task document.

The original `src/preload.js` playback and `src/main.js` track-writing steps run in the isolated browser and local runner respectively. The player advances to two seconds before the current buffered end, never across a gap. Only successful appends are drained to disk. Completion requires a finished player or a fully preloaded ended source plus continuous track coverage. FFmpeg keeps the original video and uses the active buffers and their start times. HE-AAC audio is converted to AAC-LC for playback compatibility. Audio files with distinct local clocks can be rejoined and encoded on the observed timeline (up to 16 adjacent files per audio buffer). Other audio is copied by default. Limits are 64 MiB queued per page, 1 GiB input per capture, 60 seconds without new data and two hours total. Cancellation, unsupported timeline edits, EME signals and common encryption markers stop export. This guard is not a universal encryption detector. Worker-based MSE, cross-origin frames, DRM and live streams are outside this path.

## Wrap existing workflow nodes (0.3.15)
Select an existing Open Page node and click Session List in Auto insert mode: the editor now wraps the selected node in a new CookieAction, preserving all its existing descendants. The insert-position menu also has 外层包裹（容器） for explicit wrapping with any supported container node. Dragging Session List from the palette onto an Open Page node performs the same wrap. The wrapper is inserted at the original node's position; sibling order is unchanged.

## Current-page session import (0.3.16)
In the Session List node, click the bottom plus button 添加当前网页会话 to request optional host access for the bound HTTP(S) page and append a separate cookie group from that tab's cookie store, preserving the cookie attributes. No background collection, cross-site enumeration or automatic upload. Empty or denied reads do not append a group. Saved/exported session data can contain credentials and should be kept private. The inner table plus remains the manual single-cookie row action.

## Empty session and diagnostic (0.3.17)
A zero-cookie query shows the bound page origin and path (not query parameters or cookie values). The explicit 添加空会话（无需 Cookie） button adds an empty group, restoring anonymous workflow execution without broadening the cookie query or accessing other sites. Existing groups are unchanged.

## Parent-domain Cookie permissions (0.3.18)
The current-page session button requests exact host permissions for the current host and its ancestors only up to the registrable domain, using the public suffix list (including private suffixes). For HTTPS it requests the corresponding HTTP host permissions too, because Chromium may check non-Secure cookies against HTTP. Cookie reads remain limited to the currently bound URL and its cookie store, with no sibling-site or other-path enumeration. No Cookie values are logged or transmitted. The test uses synthetic cookies and pregranted fixture permissions; real interactive permission dialogs and a user's live Bilibili session are not exercised.

## Empty Cookie diagnostics (0.3.19)
The editor displays its compiled version and extension manifest version separately. If a current-page session read is empty, the user-initiated diagnostics show exact granted host permissions, document-visible cookie count, and the bound top-level partition's count if the browser supports it. No names, values, query parameters, or other partition contents are included in diagnostics. Partitioned cookies are not copied into unpartitioned sessions. This is diagnostic work, not a confirmed fix for any specific live site.

## Local relationship analysis (0.3.20)
Open 数据分析 from the desktop editor or 分析当前结果 in the data manager. Select up to four local result batches, add field nodes, define directed same-task relations, and optionally assign a common merge group and ordered regex replacements. Equal transformed values in the same group merge across rows and sources. Repeated edges aggregate a count; empty values and self-links are omitted. Results are paged per source, not a global complete graph. Save/load/delete/import/export analysis templates separately from data; legacy GoJS template JSON can be imported and its task/field bindings reassigned to local sources. Regex runs in a bounded worker; max 24 fields, 48 rules, 400 graph nodes, 800 graph links, 100 rows per source per page. Long values above 4096 characters are skipped and counted; displayed labels are clipped to 120 characters. No cloud API connection, global graph indexing or webpage publishing in this stage.

## Dedicated persistent browser sessions (0.3.22)
In the full editor click 工具 → 专用会话 (or 使用专用浏览器会话 inside a Cookie node), create a named local profile, select it and enter a login URL. Click 打开专用浏览器登录 and log in normally in the separate visible Chrome window; close all its windows normally when finished. Select that profile again if necessary and click 应用到当前任务, then save/run. The task launches the same dedicated user-data directory, without copying cookies from the regular browser. Existing visual selection and preview still target the regular Chrome tab; this release does not install the editor extension into the dedicated profile. Profile references are local UUIDs and imported task files discard the reference until explicitly rebound. Cookie groups with values and Clear are rejected in persistent mode; an unconfigured Cookie container runs its children once. Ordinary isolated mode remains unchanged. Profiles live under ~/.yunmi-native/profiles/<uuid>/browser, never in the daily Chrome profile. Keep the directory private; deleting a task does not delete the profile. A lock prevents concurrent logins/runs using the same profile. After abnormal termination, if no corresponding browser/native host is running, the user may remove only the in-use.lock in the affected profile directory; do not remove it while in use. Login windows time out after 30 minutes. Persistent site storage and unexpired persistent cookies survive a normal close, but temporary session cookies and server-side expiry are not guaranteed. This mode does not bypass login, site access controls or DRM.
