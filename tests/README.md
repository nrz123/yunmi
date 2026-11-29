# Yunmi reliability experiment
Independent branch; no changes to main.
- `node --test tests/reliability.test.cjs`: dependency-free virtual-clock regression tests of the actual Run class.
- CI additionally runs the Electron test against a localhost-only HTTP fixture (slow response, refresh, extraction, script rejection). No external websites.
- Navigation has a fixed deadline of at least 60 seconds and a separate quiet window. Slow loads no longer trigger unconditional reload. Execution rejection/timeout is explicit, with per-operation cleanup.
- This is a first reliability patch, not a complete workflow recovery system. Target-element readiness, DOM mutation resilience, persisted checkpoints, duplicate prevention, full UI tests and soak tests remain future work. The --no-sandbox flag is only for the isolated CI test runtime; not a production deployment recommendation.
- Failed tests must not be treated as passing. Review the Actions logs before merging.
