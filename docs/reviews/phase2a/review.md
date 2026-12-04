# Phase 2A: branch stock and transfers

Prepared for Claude's review on 2026-12-03. Worktree: `D:/User/Documents/HomeConnect-phase2a`. Branch: `feature/phase-2a-branch-stock`, based on `28572f3916ff14f4c0056df957cc5ebaa9b91496`.

## Result and review boundaries

Physical stock now belongs to a branch or to unassigned stock. `Product.stockQuantity` remains the on-hand aggregate; sent goods are separate. One transaction-local writer changes balances, the aggregate and movement history together. Document reversals resolve the original movement's location. The original first-opening unique index and all existing CHECK constraints remain intact.

Desktop additions: branch breakdown, movement locations/filter, placement and missing-stock write-off, and draft/send/receive/cancel transfers. Stock actions require one selected branch. New phone actions identify and retain their branch; old multi-branch counts are rejected. Snapshot delivery filters branch stock for each device, including accountants.

No cost, profit, VAT, money allocation or pricing formula was changed. Existing Settings and label-secret prompts and staff return-password checks remain in place. Transfer documents have no financial postings.

## Commits

| Step | Commit | Change |
| --- | --- | --- |
| 1 | `4ac884d0` | Schema, separate enum migration, branch and unassigned migration baselines, migration tests |
| 2 | `524cc70c` | Central writer and all existing quantity writers; original-location undo |
| 3 | `a1f847fb` | Current-grant reads, route scope and quantity privacy |
| 4 | `9dbe3920` | Transfer documents and placement/write-off endpoints |
| 5 | `3aa3b410` | Scoped stock reports and ledger checks |
| 6 | `2055b429` | Sync fan-out, permitted device projections and phone branch actions |
| 7 | `dcaf7dcc` | Desktop breakdown, placement and transfer screens |
| 8 | This report's commit (`HEAD`) | Final coverage, guards, current graph, screenshots and verification evidence |

## Migrations

All five are additive, passed the unchanged SQL safety scanner, and were deployed only to the authorized local throwaway database.

1. `20261203090000_branch_stock_movement_types`: enum additions, before any use of new values.
2. `20261203090100_branch_stock_balances`: nullable-then-backfilled unassigned fields, explicit starting quantities, branch balances/opening metadata, nullable movement location, new-table baseline protection.
3. `20261203090200_stock_action_receipts`: durable replay receipts, including no-op counts.
4. `20261203090300_stock_transfers`: transfer documents/lines, checks, references and history protection on the new tables.
5. `20261203090400_branch_stock_sync`: triggers on the new branch-stock/transfer tables and snapshot refresh bookkeeping.

No existing migration, index, constraint, column or type was dropped or replaced. No SQL scanner change. No old movement was assigned a guessed branch. Migration DB tests use rolled-back fixture schemas for zero, one (including inactive), and multiple branches; quantities and original movement fields are compared before/after.

## Files by area

The complete path list is in [changed-files.txt](changed-files.txt).

| Area | Main files |
| --- | --- |
| Data | `backend/prisma/schema.prisma`, the five migrations above, `branch-stock-migration-db.integration.test.ts` |
| Stock | `inventory/branch-stock.service.ts`, `stock-read.service.ts`, `unassigned-stock.routes.ts`, inventory controller/routes/service/types/validator/repository |
| Document writers | Sale inventory and order serialization; sale returns/reversal; receiving service/controller; product import; supplier purchases |
| Access | Stock/product route scope, fresh role/grant reads, mobile gateway; stock controllers project quantities before responding |
| Transfers | `backend/src/features/stock-transfers/stock-transfers.service.ts` and `.routes.ts` |
| Reports | `reports/rows/erp-reports.ts`, report rows controller/repository/service, `maintenance/invariants/branch-stock-invariants.ts`, `ledger-invariants.ts` |
| Desktop | `BranchStock.tsx`, `ProductInventoryPanel`, `MovementHistory`, stock/opening dialogs, Inventory and onboarding/receiving pages; new `PlaceStockPage` and `StockTransfersPage`; valuation and invariant displays; App routes |
| Phone/sync | Phone data source and stock screens/API/logic/note; shared contracts and stock projection; sync-feed service; relay delivery and its narrowly scoped shared-file typecheck/isolation checks |
| Verification | DB and boundary tests, `scripts/phase2a-test-targets.json`, `scripts/phase2a-ui-check.mjs`, screenshots and this report |

## Every stock writer and coverage

Abbreviations below refer to these real database test files:

- **Core**: `backend/src/features/inventory/branch-stock-db.integration.test.ts`.
- **Documents**: `backend/src/features/inventory/branch-stock-writers-db.integration.test.ts`.
- **Access**: `backend/src/features/inventory/branch-stock-access-db.integration.test.ts`.
- **Transfers**: `backend/src/features/stock-transfers/stock-transfers-db.integration.test.ts`.
- **Checks**: `backend/src/features/maintenance/invariants/branch-stock-invariants-db.integration.test.ts`.
- **Sync DB**: `backend/src/features/sync/branch-stock-sync-db.integration.test.ts`.

| Writer / path | Location authority and test |
| --- | --- |
| Manual add | Selected branch; Core parameterized `addStock` test; old phone delta replay test |
| Manual remove | Selected branch, current admin; Core `removeStock` and access/demotion tests |
| Physical count | Selected branch, current admin; Core marked count/no-op replay, unassigned refusal, and unopened/received-stock tests |
| Damage/loss | Selected branch, current admin; Core `markDamagedLost` |
| Manual return to stock | Selected branch; Core `returnToStock` |
| Single opening | Core concurrent first openings, first/later zero openings, repeated opening rejection |
| Batch opening | Documents batch count/repeat; authorization unit tests also recheck admin without password verification |
| Catalogue product creation | Documents actual `ProductsService.create` test: starts at zero, no balance/movement. The existing create API does not accept an initial quantity; opening/receiving adds goods |
| Import creates a product with stock | Documents import creates an opening in A only |
| Import merges with OPENING | Documents parameterized merge: opens A, preserves B=13, replays committed import |
| Import merges with RECONCILE | Documents parameterized merge: counts A only, preserves B=13, replays committed import |
| Supplier receiving | Documents unopened-branch receiving/void; receiving service boundary tests retain date, overflow, debt and audit assertions |
| Supplier receiving void | Documents branch receipt undo and legacy null receipt sufficient/insufficient cases; Core null original-location shortfall |
| Supplier purchase with receiving | Documents quick-add purchase receives into its supplier branch; all purchase arithmetic unit tests retained |
| Purchase quick-add zero opening | Documents actual quick-add purchase; purchase unit tests assert central zero opening precedes shared receiving |
| Sale deduction | Core A=1/B=13 last-unit race; Documents two actual concurrent sale deductions; existing repeated-product/date-gate unit tests retained |
| Manual sale restore | Documents real customer branch transfer then restore; legacy null deduction restore |
| Cancel restores all active fulfillments | Documents actual eligible cancellation, parameterized for branch and old null deduction, after customer moves branches |
| Posted sellable return | Documents original deduction branch after customer transfer; legacy null return/reversal |
| Approved sellable return | Documents employee request leaves stock unchanged until admin approval, then returns to original location; All approval refused |
| Return reversal | Documents original branch, other-branch resale ignored, same-branch resale refused; old null sufficient/insufficient cases; All reversal refused |
| Place unassigned goods | Core partial/repeat/too-much/concurrent-last-unit placement; paired minus/plus are one Serializable transaction with both movement IDs retained in the durable receipt |
| Write off missing unassigned goods | Core 14 unassigned → place 1 in A + 12 in B + write off 1; final total 13 and unassigned 0 |
| Send transfer | Transfers concurrent repeated send: one out movement, no sellable transit stock |
| Receive transfer | Transfers concurrent repeated receive; exact line accounting; shortage admin/reason; fully short delivery |
| Cancel transfer | Transfers draft cancellation (no stock effect) and concurrent sent cancellation (one source restoration), demoted-admin refusal, received immutability |
| Phone LAN changes | Same InventoryService writer; Core old count refusal/marked count/no-op replay/legacy LAN branch expectation and lost-reply guard; phone stock API tests freeze header and repeat key |
| Cloud stock action | Worker dispatch remains the existing API path; Core legacy `SYNC_ACTION` add and replay after adding the optional marker; Sync DB fan-out; worker action unit tests; outbox sender/runtime tests |

All stock arithmetic above uses `BranchStockService` inside the existing Serializable transaction helper. Compare-and-set protects branch balances and the aggregate. No alternative runtime movement writer remains.

## Read, access and invariant evidence

- Access DB tests exercise ACCOUNTANT, guessed product/history branch IDs over real HTTP middleware, revoked grants, stale role claims and All with only one authorized branch. Core also tests employees, accountants and demoted admins.
- Admin views expose all branch rows, unassigned, transit and the on-hand total. Staff receive permitted branch quantities only. A pre-upgrade null-branch action replay succeeds without returning its historical whole-shop before/after quantities to staff.
- The invariant tests pass on good fixtures and catch planted total/branch discrepancies, unsupported unassigned quantities, a SENT document missing OUT, a RECEIVED document missing positive IN, and unsupported transit. Bad fixtures are rolled back.
- Valid draft, sent, received, cancelled and fully-short transfer outcomes pass stock checks. A fully-short receipt has no zero-change IN movement because the existing CHECK forbids one; its document explicitly records received=0 and the shortage.
- Single-branch migration tests preserve the historical opening timestamp. The actual sale service test deducts from a migrated starting balance using that date. A never-opened product remains blocked for selling.

## Fresh direct-write search

Executed in this worktree after implementation:

```powershell
rg -n 'product(?:BranchStock)?\.(?:update|updateMany|create|createMany|upsert)|stockMovement\.(?:create|createMany)|INSERT INTO.*stock_movements|UPDATE.*products|product_branch_stock|stock_movements' backend/src -g '*.ts' -g '!*.test.ts' -g '!**/test/**'
```

Remaining quantity/history mutations:

- `inventory/branch-stock.service.ts`: the sole runtime balance/aggregate writer and `stockMovement.create`; zero-row creation, opening metadata and placement metadata are here too.
- `product-import.service.ts`: creates a catalogue row with quantity **0**, then calls central `open`; merge metadata updates contain no quantity.
- `products.repository.ts`: generic create/update and brand update helpers; their callers only create at the schema's zero default or change catalogue/pricing/stock settings, with no quantity mutation.
- Supplier quick-add supplies quantity **0** through the product repository, then central `open(0)` and shared receiving.
- The new migration performs the authorized starting-balance backfill. Test fixtures deliberately create historical or planted data. Other SQL matches are reads and the unchanged scanner's existing patterns.

The old InventoryRepository quantity CAS, verified-count setter and movement-create helpers were removed. Some unit mock objects retain the old helper names as a fake implementation behind the central writer boundary; they are test code, not runtime writers.

## Exact verification commands

The local launcher used here is `%TEMP%/phase2a-local-run.mjs`. It reads the main checkout's database login only in memory, verifies localhost/127.0.0.1, substitutes **only** `/homeconnect_test_phase2a`, and sets isolated temporary APPDATA, test mode, backups/sync disabled and an allowed port. No connection string or credential is printed or saved. It is deliberately outside the repository. The target manifest is committed so the exact test scope is reviewable.

From the worktree root:

```powershell
$phase2aTargets = Get-Content scripts/phase2a-test-targets.json -Raw | ConvertFrom-Json
node (Join-Path $env:TEMP 'phase2a-local-run.mjs') node_modules/vitest/vitest.mjs run @phase2aTargets --testTimeout=30000 --no-file-parallelism
npm run build
npx tsc -p tsconfig.server.json
npx tsc --noEmit -p tsconfig.json
npx tsc -p tsconfig.relay.check.json --noEmit
git diff --check
graphify update .
```

`npm run build` runs Vite and `tsc -p tsconfig.server.json`. A separate backend no-emit check was also run while developing. Relay client generation used `node_modules/prisma/build/index.js generate --schema backend/prisma/relay/schema.prisma`; it does not connect to a database.

From `Mobile Scanner` (its own node_modules):

```powershell
npx tsc --noEmit
npx vitest run src/stock/stock.test.ts src/stock/stock-model.test.ts src/offline/data-source.test.ts src/offline/outbox-runtime.test.ts src/offline/outbox-sender.test.ts --testTimeout=30000 --no-file-parallelism
```

Local browser fixture verification, with no backend or relay running:

```powershell
$env:VITE_API_URL='http://127.0.0.1:3025/api/v1'
node node_modules/vite/bin/vite.js frontend --config frontend/vite.config.ts --port 3025 --host 127.0.0.1
# In a second shell at the worktree root:
node scripts/phase2a-ui-check.mjs
```

The script intercepts API requests with made-up fixtures in Edge/Playwright. It checks 1440px and 900px windows, English/Arabic and RTL, form submission payloads, draft/send/short receipt, immutable received state, All read-only, loading, empty, error and no-access states. Screenshots are visual evidence from these fixtures; database behavior is verified separately by the real DB tests above. No native phone build or phone publication was performed.

Final evidence (all exit 0):

| Check | Result |
| --- | --- |
| Root manifest, 38 explicit files | **522 tests passed**, 0 failed, 0 skipped; 53.34s on the final run |
| Production build | Vite 3,661 modules and server TypeScript build passed; existing relative-font warnings only |
| Final backend emit after the LAN compatibility correction | `npx tsc -p tsconfig.server.json` passed |
| Desktop no-emit typecheck | Passed |
| Relay no-emit typecheck | Passed |
| Phone no-emit typecheck | Passed |
| Five phone stock/cache/outbox files | **48 tests passed**, 0 failed |
| Browser fixture check | Passed; nine screenshots captured at desktop/small/RTL sizes; zero page errors |
| SQL scanner | All five new migrations passed inside the DB migration test file |
| Graph | Local AST update passed: 15,117 nodes, 46,880 edges, 516 communities; no LLM extraction |
| Whitespace check | `git diff --check` passed |

The last compatibility correction changed backend code only; the final command `npx tsc -p tsconfig.server.json` emitted the current backend after the successful frontend/production build. Desktop and relay no-emit checks then passed again.

## Earlier failures, corrections and limits

- The initial SQL scanner rejection was reported and work stopped. The owner's continuation replaced the index-removal approach. The final migrations preserve the index and pass the unchanged scanner.
- Expected failing stock tests preceded implementation and final fixes: concurrent openings/writes, unassigned double-count prevention, the empty-unopened count bypass, legacy device snapshot disclosure and legacy movement replay disclosure, and fresh legacy LAN adds. Each final guard has a passing behavioral test.
- Older global-stock unit fixtures initially failed after branch scope and the central writer were introduced (one run: 89 failures / 123 tests). Later route/serialization mocks also needed branch projection/opening metadata (6 failures / 190 tests). Fixtures now supply the branch boundary; purchase money assertions were retained. Final targeted results supersede those failures.
- Cold dynamic application imports twice exceeded a 30-second HTTP test limit. Application loading moved to one-time DB test setup (90-second hook); the actual HTTP test retains its 30-second limit. The real HTTP assertions passed afterwards.
- A raw row-lock approach produced a PostgreSQL serialization error outside Prisma's normal retry mapping. A Prisma compare-and-set opening guard replaced it; concurrent first-opening tests pass.
- Initial build/typecheck attempts exposed a not-yet-created service import, a missing shared-file relay include, and a test-only inferred union access. These were corrected. The final build/typechecks are recorded above.
- Browser fixture attempts initially used a path instead of the app's hash route and exact label text that included a required-field marker. The fixture checks were corrected, then passed. Visual inspection also changed transfer direction text to explicit From/To labels for RTL.
- Vite reports existing unresolved relative font URLs. They were not introduced or changed by this phase. The browser captures render both English and Arabic. Graph extraction warns that some supported code files produce no symbols; semantic extraction was not enabled.
- No full test suite, production-copy integration suite, hosted relay/database test, native Android/iOS build, packaged Electron launch or live migration rehearsal was run. Those require environments outside this authorization. Only the manifest's touched-area tests and the phone tests listed above ran in final verification.

## Decisions not fully specified by the brief

1. Staff phone `stockQuantity` is the sum of their device-permitted branches, while the PC/master record retains the full on-hand total. Admin phones retain the full total. This resolves compatibility without revealing unauthorized quantities to staff.
2. Legacy relay snapshots lacking branch quantities are withheld from staff as a tombstone until the PC's refreshed snapshot arrives; cursors still advance. New phone cached reads also require a branch snapshot before showing stock actions.
3. Durable stock action receipts cover no-op counts as well as changed stock. The optional `stockScope` marker is excluded from existing stock replay fingerprints.
4. Receiving and returns can add to an unopened branch without opening it. Once unassigned is zero, an admin count may open an existing positive balance. An empty unopened branch uses the explicit opening endpoint, preserving first-ever OPENING_BALANCE history.
5. An original null movement remains unassigned. Changing unassigned stock requires a current admin; staff cannot use it to bypass location access. Historic null quantities are hidden from staff replay responses.
6. Missing goods on a fully-short transfer are recorded on the immutable document without an IN movement of zero. Receiving twice remains safe.
7. Fresh legacy LAN reads are branch quantities, so unmarked LAN deltas compare against that branch. Queued legacy cloud deltas may carry a former master expectation and use their durable action reference instead. A stale pre-upgrade LAN total is refused for refresh.
8. A sent transfer may be cancelled by an admin from any selected active branch; restoration still uses the original source, including an inactive historical source. All remains read-only.
9. Placement and write-off forms retain a key across retry of unchanged input. Placement's durable receipt links both movement results. No transfer edit-after-receipt or phone transfer screen was added.
10. New query keys stay under `inventory`, so the existing branch-change cache reset applies. Forms clear/remount when their action branch changes.

## Skills used

Existing skills, used before downloads:

| Skill | Application |
| --- | --- |
| `find-skills` | Inventory of available local skills and locating the missing workflow skills |
| `ui-ux-pro-max` | Desktop and phone interaction/readability review using existing components |
| `better-layout` | Responsive grouping, small windows, translated text and RTL |
| `better-accessibility` | Labels, focus handling, keyboard trap/return in product drawer, status/error/no-access states |
| `better-writing` | Shop-staff wording, bilingual quantities, source/destination and shortage explanations |
| `better-ui` | Existing blue/light component styling; green reserved for completed states |

Downloaded into `C:/Users/User/.codex/skills`, outside this repo, from the well-known publisher [obra/superpowers](https://github.com/obra/superpowers/tree/main/skills):

| Skill | Source | Application |
| --- | --- | --- |
| `writing-plans` | [SKILL.md](https://github.com/obra/superpowers/blob/main/skills/writing-plans/SKILL.md) | Eight-step implementation plan before changes |
| `test-driven-development` | [SKILL.md](https://github.com/obra/superpowers/blob/main/skills/test-driven-development/SKILL.md) | Failing tests before stock behavior and corrective guards |
| `systematic-debugging` | [SKILL.md](https://github.com/obra/superpowers/blob/main/skills/systematic-debugging/SKILL.md) | Trace SQL, concurrency, fixture, typecheck and browser failures before fixes |
| `verification-before-completion` | [SKILL.md](https://github.com/obra/superpowers/blob/main/skills/verification-before-completion/SKILL.md) | Fresh targeted test/build/typecheck evidence before commits and report |

Their full SKILL.md files and referenced supporting instructions were read. No script from a downloaded skill was downloaded or executed, no credentials requested, no code/data sent, no security setting changed, and no skill file was committed. No design package was added. The owner's brief overrides skill defaults, including full-suite or extra approval suggestions.

## Screenshots

| Screen | Desktop | Small window | Arabic / RTL |
| --- | --- | --- | --- |
| Product breakdown | [1440px](screenshots/product-breakdown-desktop.png) | [900px](screenshots/product-breakdown-small.png) | [RTL](screenshots/product-breakdown-arabic-rtl.png) |
| Place stock | [1440px](screenshots/place-stock-desktop.png) | [900px](screenshots/place-stock-small.png) | [RTL](screenshots/place-stock-arabic-rtl.png) |
| Transfer receipt | [1440px](screenshots/transfer-desktop.png) | [900px](screenshots/transfer-small.png) | [RTL](screenshots/transfer-arabic-rtl.png) |

## Hard-limit confirmation

- Only business database used: local `homeconnect_test_phase2a`. The local maintenance database was used solely for its explicitly authorized creation. No live/shop, `homeconnect`, `homeconnect_test_phase1copy`, Neon or Render connection.
- No backend was started. HTTP DB tests use the imported app with ephemeral Supertest listeners. Only this task's Vite server used port **3025** for fixture UI checks; it was stopped and the listener was verified closed. No prohibited port used.
- Own root and phone node_modules; no links/junctions to the main checkout. No worktree deleted. Main checkout remains unchanged, including its pre-existing untracked assessment.
- No push, merge, release, phone update, new npm design package, CSV, .env or password committed. No connection string printed. No messages sent externally.
