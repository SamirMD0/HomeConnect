# Phase 2A review corrections

Built in `D:\User\Documents\HomeConnect-phase2a`, branch `feature/phase-2a-branch-stock`. This report supersedes the legacy-undo and arrival rules in the original Phase 2A report.

## Six review items

| Item | Commit | Result |
|---|---|---|
| 1. Old null-branch movements | `48844c52` | Migration assignment resolves every undo. Otherwise sellable returns, cancellation and restoration use the authorized handling/order branch. Unmigrated old receiving voids consume unassigned stock with an admin and sufficient stock. Return reversal follows its own movement. Original movements remain untouched. |
| 2. Arrivals into empty unopened branches | `15420231` | Receiving, transfer receipt and sellable restoration open the branch atomically when quantity and unassigned stock are both zero. Receiving uses its business date. Concurrent arrivals preserve a single first opening. |
| 3. Mixed versions | `c748fecf` | Authenticated relay capability, persistent negotiation and replacement snapshot on capability transition; legacy product reads preserved, stock saves gated. Old relays receive legacy totals with branch/unassigned/transit fields and location movement history withheld. |
| 4. Registry, failing and deleted tests | `748a227f` | Exact scoped-stock registry; scope removed from shared scan/import/pricing-preview routes; restored stock rules, phone audit address and shared batch references; fixed report-column parity. |
| 5. One branch/no header | `8c5b1715` | Missing scope selects the sole accessible active branch. An explicit `all` remains read-only. Desktop and actual phone gateway HTTP tests cover selling, receiving and counting. |
| 6. Speed and final evidence | This report's commit (`HEAD`) | Database filtering, sorting, paging and summary aggregation; 5,000-product fixture, raw timings and final verification below. |

For item 2, the first authorized arrival creates a zero `OPENING_BALANCE` before its positive movement if the product has never had an opening record. It uses the arrival date and actor in the same Serializable transaction. Existing opening records are retained; later zero branch openings use metadata, avoiding forbidden zero `BRANCH_OPENING` movements. The first-opening unique index is unchanged. Unassigned stock or an already-positive unopened branch keeps its previous gate. Future dates and sales before opening are refused.

The five original Phase 2A migrations are unchanged. The only additional migration is `20261203100000_branch_stock_capability`, adding `sync_worker_state.branch_stock_supported` with default false. It was generated/verified and applied only to the local Phase 2A test database. Missing, false, failed or absent capability replies mean unsupported. Capability changes discard partial snapshots and replace the full copy; subsequent supported cycles use deltas.

## Verification

| Run | Exact result |
|---|---|
| Item 1 affected stock/document tests | 3 files, 57 passed |
| Item 2 arrivals/writers/core/transfers/receiving tests | 5 files, 87 passed |
| Item 3 relay/worker/projection/compatibility/scanner checks | 8 files, 226 passed; later history safeguard rerun: 5 files, 35 passed |
| Item 4 restored database rules and onboarding checks | 4 files, 57 passed; additional invalid-batch test included in subsequent runs |
| Item 4 registry, listed route files, supplier timeout and report-parity rerun | 9 files, 101 passed |
| Item 5 actual client and scope checks | 4 files, 36 passed |
| Item 6 SQL selection and product/read checks | 5 files, 91 passed |
| Final named affected run | **54 files, 866 passed, zero failures or skips** |
| Final named phone run | **5 files, 45 passed** |
| Final type checks | Backend, desktop frontend, relay and phone: exit 0 |

Tests observed the requested failures before implementation: old undo destinations, automatic opening/concurrency, legacy relay tombstones, phone read refusal, unsupported-relay payloads, upgrade snapshot, stale count drafts, phone audit identity, missing batch references, missing scope and whole-catalog inventory/summary loads.

The single authorized plain `npm test`, with `DATABASE_URL` and DB/E2E opt-in flags absent, finished in 496.83 seconds:

- Files: **458 passed, 1 failed, 43 skipped** (502 reported).
- Tests: **3,741 passed, 2 failed, 549 skipped** (4,292 reported).
- One additional worker startup timeout for `SupplierBills.test.tsx`.
- Both failed assertions were inventory-valuation phone/desktop report-column parity. The shared columns and in-transit headline now match. The named parity rerun passed all 53 tests, and the timed-out supplier file passed in the 101-test rerun and final affected run.

The skips came from disabled opt-in database/E2E suites. Plain `npm test` was not repeated, and `test:ci` was not run. [Original plain-run output](plain-npm-test.txt) and [final named-run output](final-targeted-tests.txt) preserve the results. After the missing-header change, a named affected run found three receiving-route fixtures still expecting `all`; their exact assertions were updated to `single`, then all 11 tests and the final 866-test run passed.

Commands, run from the isolated worktree unless specified:

```powershell
# Named final run; this is not a second plain/full-suite run.
$targets = Get-Content scripts/phase2a-test-targets.json | ConvertFrom-Json
node (Join-Path $env:TEMP 'phase2a-local-run.mjs') node_modules/vitest/vitest.mjs run @targets --testTimeout=30000 --no-file-parallelism

# Final phone run, from Mobile Scanner:
node node_modules/vitest/vitest.mjs run src/stock/stock.test.ts src/offline/data-source.test.ts src/offline/outbox-runtime.test.ts src/offline/outbox.test.ts src/api/supplier-purchases-api.test.ts --no-file-parallelism

node node_modules/typescript/bin/tsc -p tsconfig.server.json --noEmit
node node_modules/typescript/bin/tsc -p tsconfig.relay.check.json --noEmit
node node_modules/typescript/bin/tsc -p tsconfig.json --noEmit
# From Mobile Scanner:
node node_modules/typescript/bin/tsc --noEmit

node scripts/phase2a-deleted-tests-audit.mjs
git diff --check
graphify update .
```

The local launcher is outside the repository. It validates a localhost connection, selects only `homeconnect_test_phase2a`, sets isolated APPDATA/test mode and disables backup/sync workers. The plain run used no launcher or database URL. HTTP tests use ephemeral listeners; no shop backend was launched.

## Deleted-test audit

[Every removed/renamed test declaration and its replacement](deleted-tests.md) is listed in a 29-row table, generated by comparing TypeScript test declarations, including `it.each`, against `28572f39`. The last row records item 5's intentional missing-header test replacement. The table also identifies assertions superseded by the review or fresh authorization auditing. Restored cases include the guarded-role matrix, PIN-confirmed `paired-phone` audit, over-removal, untracked products, exact signed counts, bilingual no-op, batch skip/dry-run/invalid/overlap rules and shared opening-batch references. Existing same-title tests are retained and are not classified as deletions.

## Four version mixes

| Mix | Behavior | Test names |
|---|---|---|
| New relay + old PC data | Legacy totals delivered unchanged to employees/accountants in delta and full copies. New branch snapshots still project grants. | `relay-visibility.test.ts`: **new relay preserves old PC totals and scopes new branch stock for %s** |
| New phone + old data | List, search, scan, inventory and sale lookup show the legacy total. Sales enqueue normally; only stock changes require sync. Old saved shop-total counts cannot become branch counts. | `data-source.test.ts`: **new phone reads legacy product list, search, scan and sale lookup without branch quantities**; `outbox-runtime.test.ts`: **legacy phone data allows sales but refuses new stock changes until branch stock syncs** and **requires branch data only when saving %s, then saves after sync**; `stock.test.ts`: **does not submit an old saved count measured against the shop total** and **blocks stock writes to an old PC with the stock sync message** |
| New PC + old relay | Missing/false/404 capability sends legacy shape only; location history is empty until safe projection is available. New support triggers one full replacement, then deltas. | `relay-client.test.ts`: **new PC sends only legacy stock until an affirmative capability reply: %j** and **new PC sends branch quantities only to a relay advertising branch stock**; `worker-push.test.ts`: **resends a full snapshot once when the relay gains branch stock support** |
| Old phone + new PC/relay | Existing scalar stock field stays readable. Legacy cloud and LAN delta actions work with replay/conflict protection; unsafe unmarked counts are refused. | `branch-stock-db.integration.test.ts`: **keeps old phone delta-add actions usable and repeatable even with an old total expectation**; **accepts a legacy LAN delta against the fresh branch read and refuses its lost-reply repeat**; **refuses an old phone count, accepts a branch count, and replays a no-op count without applying it again**; `branch-stock-projection.test.ts`: **sends only permitted branch quantities and history to %s** |

These exercise protocol shapes, SQLite, real PC database services and the new relay/gateway HTTP boundaries. No old binary, installed phone or hosted relay was updated or used.

## Speed

Seed: **5,000 made-up products, 15,000 balance rows across 3 fixture branches**, plus valid opening movements. The accountant has all three branch grants; reads select branch A. A cycles through quantities 0–4, B holds 13, C holds zero. The script checks 5,000 catalog matches, 2,000 low-stock matches, 25-row pages and exactly 10,000 selected-branch units. Other Phase 2A fixtures remain in the same throwaway database; the summary also encounters their catalog rows, with zero units in the benchmark branch.

Times are local service/query milliseconds, one initial and two warm samples per operation, excluding seeding and HTTP encoding. An exact catalog brand avoids the pre-existing fuzzy-search 2,000-ID cap. The discarded exploratory search run is not used in these results.

| Operation | Median before → after | Maximum before → after |
|---|---:|---:|
| Product list | 66.6 → **37.6 ms** | 426.0 → **223.6 ms** |
| Stock filter | 427.4 → **29.7 ms** | 581.0 → **31.2 ms** |
| Inventory list | 318.3 → **14.7 ms** | 451.3 → **18.2 ms** |
| Summary | 564.1 → **23.2 ms** | 1,274.9 → **61.7 ms** |

The 500 ms threshold was exceeded, so filtering, stock sorting, paging and summary aggregation moved to parameterized SQL after current role/grant checks. Only paged IDs are hydrated with product details and branch breakdowns. Catalog filters, exact-match ordering, selected-branch quantities and access projection are preserved. The ordinary product-list path was already paged; its timing difference includes normal cache/run variation.

Reproduce with:

```powershell
node (Join-Path $env:TEMP 'phase2a-local-run.mjs') node_modules/tsx/dist/cli.mjs scripts/phase2a-stock-benchmark.ts before
node (Join-Path $env:TEMP 'phase2a-local-run.mjs') node_modules/tsx/dist/cli.mjs scripts/phase2a-stock-benchmark.ts after
```

The committed [before](speed-before.json) and [after](speed-after.json) files contain all samples. Rerunning `before` on the optimized code will measure the current implementation; reproduce the historical baseline from item 5's commit with the benchmark script. The script refuses any database outside localhost `homeconnect_test_phase2a`.

## Skills used

Existing skills used: `find-skills`, `ui-ux-pro-max`, `better-layout`, `better-accessibility`, `better-writing`, `better-ui`.

Workflow skills reused from the earlier Phase 2A installation in `C:\Users\User\.codex\skills`:

| Skill | Download source |
|---|---|
| writing-plans | [obra/superpowers SKILL.md](https://github.com/obra/superpowers/blob/main/skills/writing-plans/SKILL.md) |
| test-driven-development | [obra/superpowers SKILL.md](https://github.com/obra/superpowers/blob/main/skills/test-driven-development/SKILL.md) |
| systematic-debugging | [obra/superpowers SKILL.md](https://github.com/obra/superpowers/blob/main/skills/systematic-debugging/SKILL.md) |
| verification-before-completion | [obra/superpowers SKILL.md](https://github.com/obra/superpowers/blob/main/skills/verification-before-completion/SKILL.md) |

No skill was newly downloaded this review round, installed in the repository or committed. No downloaded skill script was executed. Existing Home Connect components, blue/light desktop styling and bilingual/RTL wording were preserved. The phone's legacy-stock note names the shop total and explains how to unblock stock saves; old count drafts remain gated. No new npm design package was added. Desktop viewport/RTL screenshots from the original Phase 2A report remain applicable; this round changed no desktop screen layout. No new phone-emulator visual check was performed.

## Limits and remaining work

All six requested review items are implemented and verified. The plain full-suite command was intentionally run only once; its original red totals are preserved above, followed by named green verification. Mixed-version validation uses contracts rather than installed historical binaries, and benchmark numbers describe this local fixture rather than shop hardware.

Only the local **homeconnect_test_phase2a** business database was used. No live/shop, `homeconnect`, `homeconnect_test_phase1copy`, Neon or Render connection; no prohibited port; no push, merge, release or phone update. The main checkout is unchanged, including its pre-existing untracked accounting assessment. No CSV, environment file, connection string or real password was committed or printed. No external messages were sent. Existing migrations and the SQL safety scanner were not edited; graph refresh was local AST extraction with no LLM/API work.
