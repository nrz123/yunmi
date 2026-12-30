# Migration parity audit (original main 3953749 → browser-engine)
## Verified source comparison
| Original modules | Migration state |
|---|---|
| browser.js, flowData.js, flow.js, eleven Action panels | React workflow editor and native tree; preview input repaired; differences below |
| preload.js | DOM XPath, grouping, highlighting, extraction, allowed edit, fill; standard browser security retained |
| run.js | All eleven node types, bounded run, popup, recursion, cookies, progress and stop; not strict semantic equivalence for all edge cases |
| task.js, taskPage.js, data.js | Local task management, search and pagination. Run and stop saved workflows from the list with per-task progress and results. JSON and compatible web .kld files can be imported and exported. The Electron IndexedDB stays separate. |
| dataShow.js | Complete per-run data table, search/filter, edit/delete, Excel/CSV/JSON, media path shown; combined read-only per-task history with export and inline local media preview added in 0.4.2 |
| login.js, cloud.js, manage.js, cloudDataShow.js | Not ported; requires authenticated API client and actual server/worker integration |
| dataAnalysis.js, createAnalysis.js, showAnalysis.js, model.js | Local graph templates, field groups, regex, SVG relation visualization and persistence implemented in 0.3.20; cloud sources and full-graph layout remain pending |
| webList.js, addWeb.js, createWeb.js, webPage.js, dataSelect.js | Local HTML templates, field bindings, regex replacements, cascading directory filters, JSON import/export, preview and static HTML export. Remote publishing and server queries remain pending |
| home.js | Workflow editor default; native tab model instead of original Electron pane manager |
## Intentional differences
No browser fingerprint overrides, unrestricted script injection, protected streaming interception or bypassing cross-origin browser restrictions. CheckData now compares completed fields at each branch within a run. Existing workflows with that option can execute previously inactive branches. Server Slice scheduling is not connected to the client migration. Standard Chrome APIs replace Electron-specific UI/window lifecycle.
## Verification boundaries
Source comparison is not proof of parity. Tests cover local fixtures and demo sites, not every website. Full original cloud deployment needs a configured test server, MySQL and worker; no credentials or deployment target were supplied. Preserve original main and separate cloud/server repos.

0.3.22: optional dedicated persistent Chrome profiles for normal manual login and subsequent task execution; regular-tab visual editor remains separate. Live-site login compatibility is not confirmed.


0.4.2: TelegramAction extends the existing interpreter. Pure Telegram workflows skip Chrome. Mixed workflows keep the web and Telegram rows separate. Task export/import clears local profile and Telegram bindings. TDLib is optional, and authorization runs in the local terminal. No desktop or mobile UI driver was added. The Windows launcher test checks the current package version.

0.5.0 adds optional same-tab pagination for outer element lists, a reversible distinct view over combined batches, local result templates, historical Telegram backfill and opt-in metadata. Installed-extension testing, local fixtures, public-site checks and authorized Telegram account tests are separate verification scopes.

0.6.0 adds row-aware scrolling for append-only and virtualized lists, including an optional scroll container and stable row identity. Telegram nodes support up to 20 chats with independent checkpoints. The foreground timer accepts only top-level incremental Telegram nodes. No scheduler service is installed. Background scheduling, server publishing, and cloud workers remain outside this build.

0.7.0 adds progress-aware deadlines, bounded retries on individual reads, per-chat failure isolation, recursive-link and scrolling cycle checks, and partial result snapshots. Snapshots are excluded from merged history. The editor consolidates task, data and tool commands. A web task still starts at its first node on a fresh run. Foreground scheduling remains restricted to incremental Telegram workflows.

0.8.0 supports opt-in continuation of interrupted read-only web tasks from the Run dialog, row-scoped fallback for newly selected fields and detection of common access walls. Earlier results have no resume cursor. Stateful workflows still require a new run. Browser-session scheduling is optional for pure incremental Telegram tasks. It ends on browser exit and never replays an unconfirmed round. The installed extension test exercises actual alarm delivery with the editor closed and a simulated native transport. It does not authenticate to Telegram.

### 0.9.0 task list

The list runs a saved workflow independently of the editor draft. Each run has its own cancellation signal and reuses the editor checks for resume, profiles, capture and Telegram scope. A Web Lock prevents concurrent starts or edits of the same task within the extension profile. The runner compares the confirmed revision before execution. Closing the list leaves jobs active until they finish or the editor closes.

The original taskPage.js writes task.step directly. The compatibility test uses a matching .kld fixture and a local HTTP page in Chromium. It checks row contents, file structure, task references, draft isolation, concurrent starts and cancellation. The Telegram editor test uses a simulated session. No live Telegram account or original Electron runtime is required by these tests.
