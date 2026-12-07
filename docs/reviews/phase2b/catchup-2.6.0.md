# Phase 2B catch-up with 2.6.0

Date: 2026-12-07. Worktree: `D:\User\Documents\HomeConnect-phase2b`.
Branch: `feature/phase-2b-average-cost`. Merge parents: `6b03b675069ee87dedded8e92e163888f29467d1` and `6b66d3820c6fda1cc682ca5f64b526dc2dcb5162` (`refs/heads/develop`). No rebase.

## Conflict resolutions

Git reported six conflicts, including two additive conflicts beyond the four named in the instruction.

| File | Resolution |
| --- | --- |
| `frontend/src/features/maintenance/components/LedgerInvariantsPanel.tsx` | Retained 2B's cost checks, bilingual failure counts, empty state and semantic time/bidi markup; applied develop's `toLocaleString('en-GB')` for dd/mm/yyyy dates. |
| `frontend/src/features/reports/report-columns-parity.test.ts` | Combined `isPhoneCostReport` and `cellFor` imports. Retained the cost suppression/estimated-cost parity assertions and the collection columns/cards/status/date assertions. |
| `frontend/src/pages/ReportDetailPage.tsx` | Kept bilingual cost/debt handling and cost notes/metadata. Kept collection month initialization, navigation and selectors from develop. |
| `shared/report-columns.ts` | Added collections summaries to 2B's internal summary definitions, retaining the filtered public export that hides phone cost reports and estimated costs. Kept collection columns/status/date rendering and current-debt labels. |
| `backend/prisma/schema.prisma` | Combined cost adjustment/recovery and collection follow-up/payment promise relations on User and Branch. |
| `backend/src/features/reports/rows/report-rows.service.ts` | Kept `branchLabel` with `branchFields` and added `CollectionsService`; both cost export metadata and collection report handling remain. |

## Migration order

The released `20261205120000_collections_follow_up` is followed by:

1. `20261207090000_average_cost`
2. `20261207090100_average_cost_adjustment_basis`
3. `20261207090200_average_cost_sync_capability`

Git records all three as 100% identical renames relative to the feature parent. SQL SHA256 values, in order:

```
cf9886437b98a5d1d7b533977c46581cac115d76092968b10534213be17142f3
92af4bc7ca7f6dbcc7e6298e13d2306da73d5e07ea27663d019f567614109e4f
22bc20500d476a2e9e3ae39511ba23807146420e94fff1fcf2bf8adde5fc6034
```

Updated the migration test's discovery and exact expected names, added an ordering assertion against collections, updated the `_prisma_migrations` lookup in `inventory-cost-invariants.ts`, and updated plan/review references. No released migration or SQL scanner was edited. The scanner test failed against the old directory names before the rename and passed afterwards. The focused three-file run passed 79 tests, with the two opt-in database tests skipped pending CI.

## Final gate

Earlier gate results in `final-verification.md` describe the feature parent and do not substitute for this gate.

| Gate | Result |
| --- | --- |
| `npm run test:ci` | 520 files, 4,490 tests passed; 0 failed, 0 skipped, 0 todo; zero-skip assertion passed; exit 0; 642.93 seconds |
| Plain `npm test`, database URLs absent, sequential retry | 520 files: 471 passed, 49 skipped; 3,873 tests passed, 0 failed, 617 skipped; 0 unhandled errors; exit 0; 333.84 seconds |
| Phone `npm test` | 74 files, 544 tests passed; 0 failed, 0 skipped; exit 0; 16.91 seconds |
| Frontend / backend / relay / phone typechecks | All four passed, exit 0 each; backend declaration emit also passed |
| `npm run lint` | Exit 0; 0 errors, 215 warnings |
| `graphify update .` | Exit 0; local AST only; 15,510 nodes, 48,295 edges, 524 communities |
| CI container cleanup | Owned `hc-phase2b-ci` removed; independent exact-name listing confirmed absent |

The initial plain run, overlapping CI setup/typechecks and the structural graph refresh, exited 1 with no failed assertions: 470 files passed, 49 skipped; 3,861 tests passed, 617 skipped. Vitest could not start a forks worker for `frontend/src/features/collections/FollowUp.test.tsx` (`Timeout waiting for worker to respond`), so that run is not accepted as a passing gate. That file and `vitest.config.ts` are identical to develop. The log is preserved at `node_modules/.cache/home-connect/phase2b-catchup-plain-initial.log`. All 12 FollowUp tests subsequently passed in the complete CI run, as did all three average-cost migration tests, including the scanner. The unchanged plain command then passed with other checks idle; no test timeout, worker configuration or assertions were weakened. Its 617 integration skips were all exercised in the zero-skip CI run.

CI uses only the newly created `hc-phase2b-ci`, PostgreSQL 16, loopback `127.0.0.1:55432`, tmpfs data, no persistent mounts, and a random username/password held only in process/container memory. The runner validates both database URLs before each Node child, redacts output, and checks its random ownership label before removing the container in `finally`. Setup follows `.github/workflows/ci.yml`: main generation/migration, relay creation/generation/migration/typecheck, backend declaration emit, frontend/backend typechecks, then `npm run test:ci` including the zero-skip assertion. All RUN_* flags and database URLs are removed from the plain/phone runner environment.

Redacted logs and the local launchers remain under `node_modules/.cache/home-connect/phase2b-catchup-*` (ignored). The machine-readable CI report is `node_modules/.cache/home-connect/vitest-report.json`; its counters independently confirm 520 files, 4,490 passed tests, zero failed/pending/todo tests and success. Verification used the test-driven-development, systematic-debugging and verification-before-completion skills; the existing native plan was extended using writing-plans. No dependencies or tools were downloaded.

No push, merge into develop, release, phone update or live database access is authorized or performed. No existing database/worktree or unrelated Docker resource is changed.
