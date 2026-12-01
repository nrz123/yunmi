# Browser migration preview
This experimental branch is based on reliability-ci. Main is unchanged.

## Run without Electron (read-only subset)
Install Chrome, Node 22, then:
```
cd browser-migration
npm install
node run-task.cjs path/to/task.json
```
The interpreter now handles all 11 action names, including bounded waits, nested branch/loop control, cookie lists supplied by the user, and text/regex/append data handling. Some variants remain intentionally unsupported: NewPage/popup workflows, full task-specific data lookup without an injected checkData provider, legacy arbitrary property editing, protected/streaming media, proxy/custom UA and exact recursion equivalence. Cancellation is checked between operations and during explicit waits; no automatic repeat of side-effecting actions. Test evidence, not action-name coverage, determines parity.

## Chrome extension
Open chrome://extensions, enable developer mode, load unpacked `browser-migration/extension`, click toolbar icon on an authorized HTTP(S) page, then Start. Select elements and copy old-format XPath JSON. No broad host permissions. Re-enable manually after reload. Sidebar isn't the full Yunmi UI; native connection and read-only task generation are provided in the next section. Use only pages you have permission to access.

## Shared DOM / Electron fallback
`extension/dom-core.js` is the source of truth. The generated src/preload.js keeps the existing IPC and base64 runApi signatures. It does not change browser identity or media internals. Direct media URLs and browser-permitted canvas extraction work; protected/blob streaming capture and arbitrary Edit properties are not supported. Existing Electron UI and original Run remain on the experimental branch; full production parity is not established. Electron packaging already includes src/preload.js.
`node build-preload.cjs` regenerates the Electron shim. Run `npm test` after `npx playwright install chromium`. Tests use local authorized fixtures and standard Chromium; manual extension UI and actual browser-to-host registration still require verification.

## Native local service (experimental)
Install dependencies with npm install. Load the unpacked extension, copy its 32-character ID from chrome://extensions and run `npm run register-native -- <extension-id> chrome`. The current-user registration permits only that extension. Restart Chrome if needed. Open an authorized page, click the toolbar icon, Start selection, select fields, Generate task, Connect local service, Save, and explicitly Run. Results are saved in ~/.yunmi-native as UUID-named JSON files; the panel returns a short preview. No HTTP port is opened. Generated tasks are currently read-only navigation/loop/text extraction, not arbitrary imported workflows. Browser is a fresh independent context, not the user's signed-in profile. The native process supports bounded one-request execution; no persistent scheduling or guaranteed background continuation if the panel closes. On navigation, re-enable selection. Registration on Windows/macOS and actual Chrome extension/native transport require target-platform validation; tests exercise the host through the exact binary stdio protocol with local Chromium fixtures. Keep the checkout at its registered path. To remove registration, delete the com.yunmi.collector manifest (and Windows HKCU registry entry) and remove ~/.yunmi-native only if you no longer need its saved data.

## Full workflow editor preview (0.3)
Run npm install && npm run build:editor before loading/reloading the extension. Open the target page and invoke the toolbar action, then click Open full workflow editor in the sidebar. The editor uses the original 10 React property panels and a port of CookieAction without Electron file IPC. Flow tree is native React (drag/drop, insert, reorder, delete), no GoJS. Real webpage remains a separate Chrome tab, not an iframe. Switch to it to select elements; editor receives selection events while open. Chrome may require renewed activeTab permission on cross-origin navigation. Save/import/export legacy task JSON; run only after confirmation through native service. Explicit preview replaces automatic side effects when selecting a node. Cookie import/export uses user-provided data, no live profile cookie extraction. Proxy/UA fields remain in imported files but execution rejects them; media, cross-origin frames, native registration on Windows, popup workflows, persistent scheduling and exact feature parity remain unverified. F12 opens Chrome DevTools. Build artifacts can be downloaded from Actions.
