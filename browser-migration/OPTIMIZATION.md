# Code optimization 0.3.21
Scope: desktop branch, preserving existing workflow/result/template JSON formats.
- Build one row field index for multi-column filtering, matrix export, visible table rows and graph extraction. Duplicate key occurrence order remains unchanged. Worst-case field lookup work per wide row changes from O(F*C) to O(F+C), with O(F) temporary memory.
- Cache only the latest filter for an immutable result snapshot; selection, pagination and button refresh reuse it. Reset by replacing the result after mutation.
- Share a bounded, revision-checked byte reader between editor export and data manager. One preallocated array instead of chunks + Blob concatenation; reject inconsistent length, offsets, identity and premature end.
- Precompute directed edge pairs for reverse edge detection: O(E) instead of O(E²).
- History listing batches stat calls (16 at a time); reads only requested page if unfiltered; filtered history scans once and retains metadata only. Cache task names within one request. No persistent index/schema change.
- Regression checks compare indexed and linear results, duplicates, missing fields, cache invalidation and broken chunk transfers. Existing real-browser and native tests retained.
Limitations: no performance claims without measured benchmark; history filtering still reads all result files, result manager still loads the whole bounded result, graph layout remains page-based. No changes to cookie, MSE, browser behavior, mobile or cloud.
