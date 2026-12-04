# Phase 2A final merge gate

Worktree: `D:\User\Documents\HomeConnect-phase2a`, branch `feature/phase-2a-branch-stock`, starting at `bb00ca24`.

## Changes

The original 17 failures in the 11 named route files were reproduced. Every difference was mode only, with identical branch ID arrays. Missing-header GET/HEAD/OPTIONS requests now retain `all`; missing-header writes use `single` only when exactly one active branch is accessible. Thirteen read assertions pass through this application correction. Four write expectations changed mode only: two payment corrections, one supplier purchase and one supplier payment. Explicit `all` remains read-only for stock.

A real HTTP regression covers an admin with one active branch holding 1, an inactive branch holding 14 and unassigned quantity 2. Desktop and the phone gateway must return total 17, unassigned 2, the inactive branch's 14, all three movements and the unassigned-only history. The existing client cases still exercise sell, receive and count with selected, missing and explicit All headers.

The complete [scope.mode inventory](scope-mode-audit.md) lists all 19 production source locations and their effects. Outside stock and stock reports, only a dashboard cache key reads mode. Financial calculations, parent checks and access filtering continue to use the same branch ID arrays.

Full CI now enables the new Phase 2A database suites. Their target helper accepts only their original local sandbox or the exact local CI database on its permitted ports. The existing financial/report database guards and SQL safety scanner are unchanged. No migration was edited.

Phase 2A fixtures retire only the active branches they created, preserving their audit rows and the pre-existing fixture branch. Older stock fixtures now seed branch balances and original movement locations, grant their intended staff access, select one branch for writes and delete their own branch rows during cleanup. The return movement assertion still requires exactly one movement for its own product. Cancellation audit assertions require both successful entries. No money amount assertions were changed.

Two application regressions exposed by the older contracts were corrected: batch opening results preserve input order while writes retain sorted lock order, and shared product purchase/cost-change reports keep global metadata and data. The phone payload test now expects the required `stockScope: "BRANCH"` marker.

## Verification

| Gate | Passed files | Passed tests | Failed | Skipped tests | Duration |
|---|---:|---:|---:|---:|---:|
| Plain `npm test`, without DATABASE_URL or RELAY_DATABASE_URL and without integration flags | 461 of 506 | 3,758 | 0 | 562 in 45 opt-in files | 253.75 s |
| `npm run test:ci` | 506 of 506 | 4,320 | 0 | 0; zero skipped files | 487.95 s |
| Full phone `npm test` from `Mobile Scanner` | 73 of 73 | 531 | 0 | 0 | 22.19 s |

The phone invocation supplied `-- --no-file-parallelism --testTimeout=30000`. The complete run, rather than a selected-file rerun, is recorded in [phone-tests.txt](phone-tests.txt). Plain output is in [plain-npm-test.txt](plain-npm-test.txt); the checked CI JSON totals are in [ci-final-summary.json](ci-final-summary.json).

All four final type checks exited 0. Backend declarations were emitted first for frontend project references:

```powershell
node node_modules/typescript/bin/tsc -p tsconfig.server.json --emitDeclarationOnly
node node_modules/typescript/bin/tsc -p tsconfig.server.json --noEmit
node node_modules/typescript/bin/tsc -p tsconfig.json --noEmit
node node_modules/typescript/bin/tsc -p tsconfig.relay.check.json --noEmit
# From Mobile Scanner:
node node_modules/typescript/bin/tsc --noEmit
```

Earlier runs are retained as evidence rather than described as passing: CI attempt 1 had 4,191 passed, 114 failed and 15 pending; attempt 2 had 4,285 passed, 30 failed and 5 pending. The corrected 13-file database/UI contract rerun passed all 81 tests with no skips.

The unchanged `PhoneCloudSyncPanel` test passed all 5 tests on `28572f39`; its full-run failure was a jsdom import hook timeout, not an assertion failure. The unchanged phone PIN file passed all 9 tests on `28572f39` with a 30-second command-line timeout. Neither file's code or assertions were changed. Both also pass in the final complete suites. No failure is being dismissed as already broken.

## Isolated database and cleanup

The PostgreSQL 16 container was `hc-phase2a-ci`, bound only to `127.0.0.1:55432`, with tmpfs data and no volume or folder mount. The password and authenticated URLs stayed in memory and were supplied only to child processes. Each database test launch validated both base URLs' host, port and exact database names. Existing migration/E2E suites created and removed their private scratch databases inside this same server.

The workflow setup order was main Prisma generate, main migrations, relay database creation, relay generate, relay migrations and relay typecheck. Tests use separate temporary APPDATA with automatic backups and phone sync disabled.

The owned container was removed by its verified ID after CI passed. An exact-name Docker check confirmed it is gone. Its two base databases (`homeconnect_ci_phase4_phase5_phase6`, `homeconnect_relay_ci`) and remaining in-memory test data are gone with it. No other Docker resource was changed or removed. No database outside that container was accessed or changed; `homeconnect_test_phase2a` was left alone.

Temporary-file cleanup is blocked: automatic approval review rejected both checked recursive cleanup and narrower literal-path commands, including nonrecursive removal of the empty APPDATA directories and exact capture files. The only stated reason was `blocked by policy`. No deletion workaround was used. Remaining items created by this round are:

- Empty APPDATA directories `%TEMP%/hc-phase2a-ci-IqaVnU` and `%TEMP%/hc-phase2a-ci-KT4Wro`.
- The seven `node_modules/.cache/home-connect/phase2a-last-*.log` captures and `vitest-report.json`. Final sanitized summaries are preserved in this report's directory.
- Dependency/cache copies under `node_modules/.cache/home-connect/phase2a-baseline-last/Mobile Scanner/node_modules`: `.vite`, `.vite-temp`, `@noble/hashes`, `react-native-quick-crypto`.

The detached baseline checkout at `28572f39` is retained under the original instruction not to delete any worktree. No other worktree was removed. The remaining captures and caches are ignored by Git.

The delivery message records the commit ID, post-commit graph refresh and clean-status checks.

## Skills and limits

Existing skills used: `writing-plans`, `test-driven-development`, `systematic-debugging`, `verification-before-completion`. No skill was downloaded. This round changes no desktop or phone screen and adds no npm package.

No push, merge, release, phone update or live database operation. No connection to port 5433 in this round. Existing local databases, other containers, images and volumes are left alone.
