# Yunmi browser migration — functional port

This branch replaces Electron's embedded WebContentsView and IPC bridge with a Chrome extension UI plus a local Native Messaging runner. The original Electron application and its `src/browser.js` task JSON remain unchanged on the main branch. The extension is not an iframe browser: it controls the user's real Chrome tab for element selection/preview and launches a separate, isolated Chrome context for task execution (visible by default; optional headless mode).

## 0.4.2 · 网页与 Telegram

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
2. 在编辑器点 **新建 Telegram 任务 → 刷新会话**。选择一个有权保存内容的会话。主列表和归档分别显示最多 100 个候选，也可以输入名称搜索账号已有的会话。一次登录绑定一个账号，多会话采集可在根级添加多个节点。
3. 设置检查条数（1 至 1000，筛选前）、关键词、类型、UTC 日期范围和输出字段。结束日期含当天。点击 **预览 / 执行当前节点** 查看至多 5 条样例，最多检查 100 条，每个值最多展示 200 个字符。预览不下载附件，不推进增量进度。
4. 确认范围后 **运行任务**。可选下载允许保存的照片、视频、文件、动画、音频、语音，单个不超过 100 MiB。未知后缀使用 .bin。受保护的会话、禁止保存或带自毁和自动删除标志的消息会跳过。仅在本人有权保存数据且符合 [Telegram API 条款](https://core.telegram.org/api/terms) 的场景使用。请勿将 Telegram 数据用于 AI 训练。此版本用于本地采集，不发送消息、不自动加入群组。
5. 从 **采集数据管理** 查看结果，可搜索、编辑、导出、分析单次结果或预览支持的本地图片、音频和视频。**合并查看同一任务** 将最多 100 批、合计 48 MiB 的数据按时间汇总，保留原批次编号。合并视图仅供查询和导出，返回单次结果后可编辑。网页和 Telegram 分别写入独立行，不把消息内容自动提交给网页。
6. 退出本地 Telegram 账号可运行 `npm.cmd run telegram:logout`。应用配置、数据库密钥和会话存放于用户目录 .yunmi-native/telegram，须保护整个目录。关闭任务或注销不会删除已保存的结果及下载目录。异常退出后仅在确认已无云觅登录或执行进程时移除残留的 in-use.lock。

增量模式首次只读取最近的指定窗口。再运行时按消息 ID 补采新增消息，若新增量超出上限，继续运行可补完未读区间。变更账号、会话、关键词、类型或日期会重新建立起点。编辑旧消息不会触发重新采集。关闭增量可重采最近窗口，包括补下载附件。每个节点的进度按任务单独保存，写入结果成功后才更新。中断可能导致重读。导入或导出任务时移除专用浏览器引用和 Telegram 账号、会话绑定。手动设置的网页 Cookie 仍可能包含敏感内容。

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
- The original `CheckData` callback in `src/main.js` always returned `false`; this migration preserves that behavior. It is not a real duplicate-detection service.
- The old `Slice` checkbox is retained in task JSON, but the original `src/run.js` did not implement parallel execution for it either.
- Legacy custom User-Agent values are retained in task JSON but intentionally not applied; a warning is returned. The extension uses standard Chrome identity and does not copy Electron fingerprint overrides.
- The original preload monkey-patched MediaSource and recorded MSE buffers to reconstruct streaming media. That stream interception is intentionally not reproduced. Public direct media URLs and browser-permitted canvas image extraction are supported; DRM/protected/blob streams are not captured.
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
In editing mode select a video, source element or wrapper containing a video and click 采集视频, or set an extraction field to 抓取视频. Running the task saves ordinary downloadable video/audio files by content hash in Downloads/Yunmi/<task-id>. Common direct formats, normal HTTP redirects and ordinary document-accessible Blob files are supported; direct files are limited to 100 MiB, ordinary Blobs to 20 MiB. The result marks failed fields and the data manager can open the media folder. No MediaSource interception, protected stream capture, HLS/DASH reconstruction or DRM bypass. Download limits are checked after Playwright receives a direct HTTP response, not a hard network-memory cap. Videos requiring a separate browser login need authorized cookies configured in the task.

## Authorized MSE collection (0.3.14)
To reuse the original createObjectURL → MediaSource.addSourceBuffer → appendBuffer → FFmpeg route, set **MSE 授权网站** in browser settings to an exact origin such as https://example.com (or select 使用当前网站). The default is off. Only that top-level origin in the isolated task browser is instrumented before its page scripts. Select a VIDEO extraction field as usual; playback and fetching are left to the page, and the task waits up to 60 seconds for an ended source with successful buffer appends. Clear MP4/WebM tracks are remuxed without re-encoding. Capture is capped at 64 MiB per document; incomplete streams, timeline edits, unsupported formats, EME/encrypted signals and common encryption markers fail rather than exporting partial media. This is not a universal encryption detector and must only be used on media you are authorized to collect. It does not force playback, seek, intercept DRM keys, bypass protections, capture worker-created MSE or support live streams without an end. Direct and ordinary Blob downloads remain available. Install the new FFmpeg dependency before rebuilding.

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
In the full editor click 专用会话 (or 使用专用浏览器会话 inside a Cookie node), create a named local profile, select it and enter a login URL. Click 打开专用浏览器登录 and log in normally in the separate visible Chrome window; close all its windows normally when finished. Select that profile again if necessary and click 应用到当前任务, then save/run. The task launches the same dedicated user-data directory, without copying cookies from the regular browser. Existing visual selection and preview still target the regular Chrome tab; this release does not install the editor extension into the dedicated profile. Profile references are local UUIDs and imported task files discard the reference until explicitly rebound. Cookie groups with values and Clear are rejected in persistent mode; an unconfigured Cookie container runs its children once. Ordinary isolated mode remains unchanged. Profiles live under ~/.yunmi-native/profiles/<uuid>/browser, never in the daily Chrome profile. Keep the directory private; deleting a task does not delete the profile. A lock prevents concurrent logins/runs using the same profile. After abnormal termination, if no corresponding browser/native host is running, the user may remove only the in-use.lock in the affected profile directory; do not remove it while in use. Login windows time out after 30 minutes. Persistent site storage and unexpired persistent cookies survive a normal close, but temporary session cookies and server-side expiry are not guaranteed. This mode does not bypass login, site access controls or DRM.
