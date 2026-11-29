# Browser migration preview
This experimental branch is based on reliability-ci. Main is unchanged.

## Run without Electron (read-only subset)
Install Chrome, Node 22, then:
```
cd browser-migration
npm install
node run-task.cjs path/to/task.json
```
Supports NavigateAction, LoopAction and ExtractDataAction with ordinary URL/title/text/HTML/attribute/image/direct media URL extraction. No append, recursion, regex transforms, cookie/session import or full workflow parity yet. Waits for DOM attachment, not a proof of nonempty/stable data. ChromeAdapter exposes click and fill for later workflow integration; no automatic replay of side-effecting operations.

## Chrome extension
Open chrome://extensions, enable developer mode, load unpacked `browser-migration/extension`, click toolbar icon on an authorized HTTP(S) page, then Start. Select elements and copy old-format XPath JSON. No broad host permissions. Re-enable manually after reload. Sidebar isn't full Yunmi UI and does not yet connect to native service. Use only pages you have permission to access.

## Shared DOM / Electron fallback
`extension/dom-core.js` is the source of truth. The generated src/preload.js keeps the existing IPC and base64 runApi signatures. It does not change browser identity or media internals. Direct media URLs and browser-permitted canvas extraction work; protected/blob streaming capture and arbitrary Edit properties are not supported. Existing Electron UI and original Run remain on the experimental branch; full production parity is not established. Electron packaging already includes src/preload.js.
`node build-preload.cjs` regenerates the Electron shim. Run `npm test` after `npx playwright install chromium`. Tests use local authorized fixtures and standard Chromium; manual extension UI and native messaging still require implementation/verification.
