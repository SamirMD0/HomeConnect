# Phase 2A branch stock implementation plan

**Goal:** Separate physical stock by branch, with unassigned stock, transfers, scoped reads, and durable phone replay.

**Architecture:** One transaction-local stock writer updates a branch (or unassigned) balance, the on-hand total, and append-only movements together. Existing financial transactions remain Serializable. Restores resolve their location from the original movement. The existing first-opening index and all existing CHECKs remain intact.

**Spec:** The owner's Phase 2A brief and continuation of 2026-12-03. The continuation overrides the index replacement and opening-count rules.

## Global constraints

- Base `28572f39`; worktree `D:/User/Documents/HomeConnect-phase2a`; no push, merge, release, or phone update.
- Only local `homeconnect_test_phase2a`; no connection strings or passwords in output or files.
- No existing migration edits, DROP statements, scanner changes, design packages, profit/cost/VAT changes.
- Targeted tests only. Fresh current-role checks for admin actions. All scope is read-only.
- Preserve Home Connect components, blue brand, light desktop, English/Arabic and RTL; phone uses the shared Pressable.

## Review focus

- Migration preserves old movements and sellability in a single-branch shop, including zero and unopened products.
- A null original movement remains unassigned after a document's branch changes.
- Concurrent counts, placements and transfers cannot duplicate or create stock.
- Staff errors and sync snapshots do not disclose inaccessible branch quantities.
- Optional phone fields do not change fingerprints of old replayed actions.

## Ordered commits

1. **Schema and migrations:** Add enum values separately; add `ProductBranchStock`, unassigned migration baseline, nullable movement branch, and tests in `backend/prisma/branch-stock-migration-db.integration.test.ts`. Scan every new SQL file. Test 0/1/multiple branches inside rolled-back fixture schemas on the one authorized database. Never rewrite old history.
2. **Writer:** Add `inventory/branch-stock.service.ts` with `change`, `open`, `place`, and `writeOff` transaction methods. Migrate manual stock, opening batches, product imports/creation, receiving/purchases, fulfillment/cancel/restore, returns and reversal. Test real DB balances, historical provenance, and concurrent last-unit writes before implementations.
3. **Access and reads:** Add scope to stock/product routes and derive selected quantities and breakdowns using current database grants. Test All writes, guessed IDs, ACCOUNTANT, revoked grants and demoted admins.
4. **Transfers:** Add transfer documents/lines and route/service. DRAFT/SENT/RECEIVED/CANCELLED transitions compare-and-set; send and receive authorize their respective ends. Test retries, concurrent transitions, shortages, and cancellation.
5. **Reports and checks:** Scope valuation, movements, low stock and reconciliation. Extend ledger invariants to parts/total, branch and unassigned baselines, transit and document movements; plant bad data in DB tests.
6. **Sync and phone:** Extend allowed-branch snapshots and triggers, pin queued action scope, reject unmarked multi-branch counts, retain old replay fingerprints. Target worker and phone stock tests.
7. **Desktop:** Product/inventory breakdown, movement branch filter, transfers, placement and unassigned write-off. Reuse existing components and translations; verify loading, empty, errors, no access, normal/small widths and RTL. Capture made-up-data screenshots.
8. **Verification:** Search all remaining direct writers. Run touched-file tests, type checks, build, and local AST-only `graphify update .`. Record exact commands, skips, screenshots, decisions and writer coverage in the final review report.

Each task follows failing test → expected failure → minimal implementation → passing targeted test → build/type check → commit. No separate approval is needed between commits under the owner's continuation.


## Verification record

Steps 1–7 are committed in the specified order. Step 8 includes the final review report, all writer coverage, fixture screenshots and local graph update.

- Final targeted root manifest: 38 files, 522 tests passed.
- Targeted phone stock/cache/outbox tests: 5 files, 48 tests passed.
- Production build, current backend emit, desktop/relay/phone typechecks and whitespace checks passed.
- Screens at 1440px and 900px, plus RTL product, placement and transfer captures, passed fixture browser checks.
- See `docs/reviews/phase2a/review.md` for commands, resolved failures, exclusions, decisions and skill provenance.

Final local AST graph update: 15,117 nodes, 46,880 edges, 516 communities; no semantic extraction or API backend. Graph output is ignored local working data.
