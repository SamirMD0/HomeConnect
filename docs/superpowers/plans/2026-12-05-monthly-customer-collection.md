# Monthly customer collection implementation plan

**Goal:** Simplify the paid and not-paid customer reports for one selected month.

**Architecture:** Preserve `customerMovements` and map its results at the slice boundary. Share month range helpers between desktop and phone; send existing custom ranges. Preserve report identities, branch metadata, exports and print paths.

**Tech Stack:** TypeScript, React, React Native, Vitest, Prisma Decimal.

**Spec:** User attachment `Pasted text.txt` (2026-12-05).

## Constraints and review focus

- Work and commit on develop; no migration, OTA, money calculation changes or unrelated report changes.
- Run affected tests and backend/frontend/phone typechecks only. No live database access.
- Check zero balances with returns, previous-month payments, exact decimal sums, equal-balance name ordering, leap years, year transitions and future-month limits.
- Preserve Branch behavior and keep printed columns/month consistent.

## Tasks

- [x] Replace movement slice expectations with seeded monthly fixtures; run to observe failure. Assert slim rows, filters, sums, statuses, sorting and CSV.
- [x] Map and summarize movement rows with Decimal helpers and replace per-slice CSV definitions; rerun backend test.
- [x] Add explicit desktop/shared/phone column and display assertions plus shared month boundary tests; observe failures.
- [x] Update columns, summaries and descriptions. Add accessible month steppers to desktop and phone, retaining existing print/PDF rendering.
- [x] Run affected tests and all three typechecks; inspect diff and source-of-truth preservation, commit, then run `graphify update .`.


## Verification

- Five backend/frontend test files: 98 tests passed.
- Phone report-detail-model: 11 tests passed.
- Backend and frontend typechecks passed after local Prisma client regeneration (no database connection or migration).
- Phone typecheck passed using `node --stack-size=8192 node_modules/typescript/bin/tsc --noEmit`.
- `customerMovements` remains byte-for-byte unchanged; branch rendering and CSV prefix retained.
- Native device/emulator visual checks were not run in this Windows session.
