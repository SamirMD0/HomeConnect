# Phase 2A final merge gate

**Goal:** Fix the reported scope regressions, preserve admin stock visibility, and pass the plain, CI and phone suites with no CI skips.

**Architecture:** Audit every mode reader before choosing the smallest request-scope correction. Keep explicit All stock writes refused. Preserve non-stock behavior for identical branch IDs and preserve missing-header admin stock reads. Keep all CI state inside one PostgreSQL 16 tmpfs container.

**Constraints:** Existing isolated worktree/branch; native execution is already authorized. Preserve the financial/report database guards; extend only Phase 2A's new fixture guard to the exact local CI target. No port 5433 connection, no other Docker resource mutation, no password or URL written/printed, no push/merge/release/phone update. Only hc-phase2a-ci on loopback 55432 (55433 fallback), removed even on failure. Existing snapshot changes are line-ending-only and must not acquire content changes.

- [x] Reproduce the 11 files and audit all scope.mode readers. Add a failing admin missing-header stock/inactive/unassigned visibility test. Change fixture scope only when mode alone differs; otherwise correct application behavior.
- [x] Pass plain npm test without DATABASE_URL. Keep exact evidence for each failure and final totals (3,758 passed, 562 opt-in skips, zero failed; final run 253.75 seconds).
- [x] Check container-name/port preconditions, create isolated in-memory PostgreSQL 16 with a memory-only random password, validate both child-process URLs. Follow CI database setup in workflow order, then run test:ci with all integration flags until zero failures/skips (4,320 passed). Check any suspected old failure on 28572f39.
- [x] Run all phone tests (531 passed) and four type checks (all exit 0); record scope-mode findings, commands, totals and limits.
- [x] Remove only this round's container; verify it is gone.
- [ ] Remove this round's temporary files: automatic approval review rejected checked literal-path cleanup with `blocked by policy`; paths are recorded in the report. Preserve all worktrees.
Final delivery: commit the fixes and report, run `graphify update .`, and check the worktree is clean; record those post-commit results in the delivery message.
