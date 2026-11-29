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
Open chrome://extensions, enable developer mode, load unpacked `browser-migration/extension`, click toolbar icon on an authorized HTTP(S) page, then Start. Select elements and copy old-format XPath JSON. No broad host permissions. Re-enable manually after reload. Sidebar isn't full Yunmi UI and does not yet connect to native service. Use only pages you have permission to access.

## Shared DOM / Electron fallback
`extension/dom-core.js` is the source of truth. The generated src/preload.js keeps the existing IPC and base64 runApi signatures. It does not change browser identity or media internals. Direct media URLs and browser-permitted canvas extraction work; protected/blob streaming capture and arbitrary Edit properties are not supported. Existing Electron UI and original Run remain on the experimental branch; full production parity is not established. Electron packaging already includes src/preload.js.
`node build-preload.cjs` regenerates the Electron shim. Run `npm test` after `npx playwright install chromium`. Tests use local authorized fixtures and standard Chromium; manual extension UI and native messaging still require implementation/verification.
