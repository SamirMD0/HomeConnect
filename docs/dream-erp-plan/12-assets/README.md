# 12 · Asset lifecycle

[Master plan](../README.md) · Previous [Projects, tasks and capacity](../11-projects/README.md) · Next [Document repository and governance](../13-documents/README.md)
**Stage B** · Extend the [Stage A screens](../02-ui/STAGE-A.md) in place. Keep finished presentation work and implement the remaining behavior once.

**Depends on** 06, 07 and 09  
**Existing touchpoints** [backend/src/features/accounting](../../../backend/src/features/accounting) · [backend/src/features/suppliers](../../../backend/src/features/suppliers) · [frontend/src/pages/service/ServiceJobsPage.tsx](../../../frontend/src/pages/service/ServiceJobsPage.tsx)  
**Regression anchor** [backend/src/app-branch-scope-meta.test.ts](../../../backend/src/app-branch-scope-meta.test.ts)

Create a fixed-asset register distinct from merchandise and customer repair jobs. Link acquisitions to purchases and custodians to HR employees. Keep Home Connect maintenance and warranty paths intact. Use CashBox, TreasuryVoucher, TreasuryEntry and TreasuryService for every money movement. Require an active box for the branch and currency on each leg. Correct by linked reversal only, never by editing or deleting a movement. Reuse AccountingService, JournalEntry and JournalLine for the same source, with no second posting.

Depreciation alone has no cash leg. Any disposal proceeds need a box.

## Phone and sync

| Records and all associated endpoints | Relay | Phone gateway | Phone screen |
|---|---|---|---|
| Assets, custody, depreciation schedules, maintenance, disposal and valuation reports and all related read, write, action and reporting routes | PC-only | Denied | Desktop |
| Resulting authorized voucher and box balance changes only | Synced | Allowed | Now via funds box |

**Staff phone impact.** Keep private source details off shared voucher projections. Test staff visibility after reversal.

Complete each session in order using the [checkpoint rules](../README.md#delivery-rules).

## B12A · Register and custody

**Checklist**

- [ ] 090–091. Register shows asset, current user, purchase date, warranty term, warranty end and status. Assignments show ID, asset, employee, department, assigned and returned dates and state. Use paired add/edit dialogs. Keep custody history and prevent two simultaneous holders.

**Pass when** Returning one assignment frees the asset for another employee while preserving prior ownership.

**Targeted tests** New asset custody DB tests plus branch-scope-db.integration.test.ts.

| Full page | Related dialogs and drawers |
|---|---|
| [090 asset register](../../../dream%20erp%20references/full-crawl/pages/090-asset-register.png) | [add register modal](../../../dream%20erp%20references/full-crawl/modals/090-asset-register--add-register-modal.png) · [edit register modal](../../../dream%20erp%20references/full-crawl/modals/090-asset-register--edit-register-modal.png) |
| [091 assignments](../../../dream%20erp%20references/full-crawl/pages/091-assignments.png) | [add assignment modal](../../../dream%20erp%20references/full-crawl/modals/091-assignments--add-assignment-modal.png) · [edit assignment modal](../../../dream%20erp%20references/full-crawl/modals/091-assignments--edit-assignment-modal.png) |

## B12B · Valuation and disposal

**Checklist**

- [ ] Default to straight-line depreciation with a selectable method. Calculate monthly by asset and post through AccountingService to the existing branch-tagged ledger once per month. Honor closed periods, stop at residual value or disposal and use reversals for corrections.
- [ ] 092. Show ID, asset, cost, accumulated depreciation, net book value, method, useful life and state. Store acquisition, in-service date, residual value and method. Preview period amounts before authorized posting. Reconcile posted schedules with accounting and avoid duplicate period entries.
- [ ] 093–094. Maintenance lists ID, asset, type, scheduled date, remarks and status. Disposal lists ID, asset, method, proceeds, date, approver and status. Provide paired dialogs. Require custody resolution before completing disposal. Stop future depreciation and preserve the historical valuation.
- [ ] 095. Retain the analytics table with asset ID, name, category, purchase cost, current value, depreciation, location, assigned user and status. Use its add and edit actions to update the same register. Derive posted values from the schedule.

**Pass when** A 1,200 asset over 60 months with zero residual posts 20 monthly, once per period. Cost 1,200 and accumulated depreciation 240 yield 960 book value. Reassign the asset, schedule service and dispose of it. Confirm prior history remains printable, new assignments fail and no retail stock or customer service job was created.

**Targeted tests** New schedule and disposal tests plus accounting-engine-db.integration.test.ts and treasury-corrections-db.integration.test.ts.

Additional captures · [14 disposal](../../../dream%20erp%20references/14-disposal.png) · [15 maintenance](../../../dream%20erp%20references/15-maintenance.png)

| Full page | Related dialogs and drawers |
|---|---|
| [092 depreciation](../../../dream%20erp%20references/full-crawl/pages/092-depreciation.png) | [add depreciation modal](../../../dream%20erp%20references/full-crawl/modals/092-depreciation--add-depreciation-modal.png) · [edit depreciation modal](../../../dream%20erp%20references/full-crawl/modals/092-depreciation--edit-depreciation-modal.png) |
| [093 maintenance](../../../dream%20erp%20references/full-crawl/pages/093-maintenance.png) | [add maintenance modal](../../../dream%20erp%20references/full-crawl/modals/093-maintenance--add-maintenance-modal.png) · [edit maintenance modal](../../../dream%20erp%20references/full-crawl/modals/093-maintenance--edit-maintenance-modal.png) |
| [094 disposal](../../../dream%20erp%20references/full-crawl/pages/094-disposal.png) | [add disposal modal](../../../dream%20erp%20references/full-crawl/modals/094-disposal--add-disposal-modal.png) · [edit disposal modal](../../../dream%20erp%20references/full-crawl/modals/094-disposal--edit-disposal-modal.png) |
| [095 asset analytics](../../../dream%20erp%20references/full-crawl/pages/095-asset-analytics.png) | [add analytics modal](../../../dream%20erp%20references/full-crawl/modals/095-asset-analytics--add-analytics-modal.png) · [edit analytics modal](../../../dream%20erp%20references/full-crawl/modals/095-asset-analytics--edit-analytics-modal.png) |
