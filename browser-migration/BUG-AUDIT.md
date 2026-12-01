# Browser migration reliability audit (0.3.10)
Reviewed actual branch 093bcd1 and failed CI 46643110501 (Linux 13 passed, 2 failed, 2 skipped; Windows 14 passed, 2 failed, 1 skipped).
- Picker: explicit stop, disconnect and 10-second lease fallback; expired session checked before intercepted mouse events.
- Node import test: stable accessible label instead of Ant Design two-character auto-spacing; explicit checkbox selector.
- Editor: reject cross-origin target change during permission prompts; close picker before navigation; avoid stale init URL state; update existing extraction preview.
- Runner: reject invalid URL schemes/empty URLs, build SOCKS5 proxy from protocol + host rather than origin, fail missing edit target, validate wait and loop count, observe popup from originating page, wait for all extraction selectors within bounded deadline.
- Native: bound preview payload, reject incomplete frames, consistent per-chunk file revision and invalid offset detection, return timeout reason.
- Data manager: verify chunk snapshot, prevent row actions during mutations, recompute exported asset count.
- Task dialog: ignore obsolete refresh response after close, prevent close during mutation.
Validation: CI initiated after commit; previous tests did not establish the failure cause of picker style restoration. New test captures actual original styles and logs residual styles. No claim of full parity: cloud, legacy migration and all real-site cases remain open. No real installed side-panel/native registry acceptance on user's machine.

Follow-up after CI 46644294542: both platforms restored visible highlights but left an empty style attribute on one selected element; file chooser canceled before the test could populate it. Use a detached CSSStyleDeclaration for picker painting, preserve concurrent page styles, restore exact original attributes when unmodified, and use a visible import dialog with JSON file/paste and explicit errors. Added tests for repeated hover restoration and webpage style mutations. First live acceptance (46644294441) passed all four public demo cases (50 records).
