# Phase 2A review fixes implementation plan

**Goal:** Resolve all six review items, with one verified commit per item.

**Architecture:** Keep the single Serializable stock writer. Resolve legacy locations from migration evidence or the handling order branch. Open empty branches automatically only for authorized arrivals. Negotiate relay capability before projecting new stock data. Keep route scope explicit and move expensive stock selection into SQL when the measured threshold requires it.

**Spec:** Owner's `PHASE 2A REVIEW: FIX THESE, THEN REPORT` attachment, 2026-12-03. Items 1 and 2 supersede the original legacy-location/arrival rules.

**Constraints:** Work only on `feature/phase-2a-branch-stock` in the existing isolated worktree. Only local `homeconnect_test_phase2a`; no existing migration edits, scanner changes, prohibited ports, live services, push/merge/release/phone update, committed CSV/env/password or new design dependency. Run plain `npm test` exactly once with DATABASE_URL absent; all other runs name affected tests. Native execution is already authorized by the owner; no extra approval or subagents.

## Review focus

- Migrated legacy stock must not be duplicated into unassigned or guessed from today's branch count.
- Legacy handling branch must match the order and current grants, including accountants and approval.
- Concurrent first arrivals must create one first-opening record and preserve date gates.
- Capability downgrade/missing replies must prevent new stock fields reaching an old relay; upgrade must refresh once.
- Missing scope header and explicit `all` must remain distinguishable; SQL selection must not disclose other branches.

## Ordered work

1. [x] Legacy undo location: failing real DB tests; change `BranchStockService.location/change` and sale return/restore callers; test migrated/null/multiple-branch cases; typecheck and commit.
2. [x] Empty-branch arrivals: failing DB tests for transfer/receiving/return, concurrent arrivals and unassigned remaining; central automatic zero opening plus arrival dates; preserve first OPENING_BALANCE; typecheck and commit.
3. [ ] Mixed-version rollout: tests for all four mixes; relay capability endpoint, persistent worker negotiation/full refresh and legacy projection; phone reads remain usable, stock actions require new data; additive migration if needed; verify and commit.
4. [ ] Security registry/test coverage: classify routes without relaxing registry assertions, remove unnecessary pricing/scan scope, fix affected fixtures; audit every removed test since `28572f39`, restore uncovered rules. Run the authorized plain `npm test` once without DATABASE_URL; fix branch-caused failures with targeted reruns; commit.
5. [ ] One branch/no header: real desktop/phone HTTP tests for sell/receive/count; missing header resolves one accessible branch, explicit `all` remains read-only; verify and commit.
6. [ ] Speed: seed 5,000 made-up products across three fixture branches; measure list/filter/inventory/summary before changes; move filtering/pagination/summary into SQL if any exceeds 500ms; measure after, run final affected checks and AST graph update; record report and commit.

Each code change follows an observed failing behavioral test and a passing affected run. The final report includes six commits, exact results and plain-suite totals, deleted-test replacements, the four-version matrix, timings and any omissions.
