# 09 · HR, payroll and recruitment

> **Skipped.** The owner took this phase out of the plan on 2026-12-29. Build nothing below. Kept for reference only.

[Master plan](../README.md) · Previous [Point of sale and printing](../08-pos/README.md) · Next [CRM, pipeline and campaigns](../10-crm/README.md)
**Stage B** · Extend the [Stage A screens](../02-ui/STAGE-A.md) in place. Keep finished presentation work and implement the remaining behavior once.

**Depends on** 03 and 07 for payroll posting  
**Existing touchpoints** [frontend/src/features/dashboard/pages/DashboardPage.tsx](../../../frontend/src/features/dashboard/pages/DashboardPage.tsx) · [backend/src/features/dashboard](../../../backend/src/features/dashboard) · [backend/src/features/treasury](../../../backend/src/features/treasury)  
**Regression anchor** [e2e/dashboard-visual.spec.ts](../../../e2e/dashboard-visual.spec.ts)

Introduce employee records linked optionally to users. Separate personnel information, payroll access and login permissions. Keep the HRM dashboard distinct from Home Connect Overview. Use CashBox, TreasuryVoucher, TreasuryEntry and TreasuryService for every money movement. Require an active box for the branch and currency on each leg. Correct by linked reversal only, never by editing or deleting a movement. Reuse AccountingService, JournalEntry and JournalLine for the same source, with no second posting.

## Phone and sync

| Records and all associated endpoints | Relay | Phone gateway | Phone screen |
|---|---|---|---|
| Employees, departments, roles, attendance, leave, holidays, payroll, candidates, hiring, reviews, training, attachments and metrics and all related read, write, action and reporting routes | PC-only | Denied | Desktop |
| Authorized expense, voucher and box balance changes with salary details redacted | Synced | Allowed | Now via funds box |

**Staff phone impact.** Keep private source details off shared voucher projections. Test staff visibility after reversal.

Complete each session in order using the [checkpoint rules](../README.md#delivery-rules).

## B09A · People and organization

**Checklist**

- [ ] Create employees independently of login accounts. Permit an optional link to a user. A login grant never follows from hiring alone.
- [ ] 060–062, 169, 177, 198–199. Toggle employee cards and table retaining search. Table shows employee ID, avatar, name, email, designation, department, shift and status. Forms pair personal and employment blocks with photo and status. Capture name, contact, birth date, gender, join date, designation, department, shift and restricted salary. Profile tabs cover About, Attendance, Leaves, Payroll and Documents. Departments show code, head, employee count, creation and status. Designations show department and count. Use add, edit and guarded department deletion dialogs.

**Pass when** Employee card, row and profile agree. Department deletion cannot orphan a worker. Salary fields are absent for unauthorized viewers.

**Targeted tests** New employee and organization tests plus accountant-role-db.integration.test.ts.

| Full page | Related dialogs and drawers |
|---|---|
| [060 employees grid](../../../dream%20erp%20references/full-crawl/pages/060-employees-grid.png) | — |
| [061 departments](../../../dream%20erp%20references/full-crawl/pages/061-departments.png) | [add dept modal](../../../dream%20erp%20references/full-crawl/modals/061-departments--add-dept-modal.png) · [delete modal](../../../dream%20erp%20references/full-crawl/modals/061-departments--delete-modal.png) · [edit dept modal](../../../dream%20erp%20references/full-crawl/modals/061-departments--edit-dept-modal.png) |
| [062 designations roles](../../../dream%20erp%20references/full-crawl/pages/062-designations-roles.png) | [add designation modal](../../../dream%20erp%20references/full-crawl/modals/062-designations-roles--add-designation-modal.png) · [edit designation modal](../../../dream%20erp%20references/full-crawl/modals/062-designations-roles--edit-designation-modal.png) |
| [169 add employee](../../../dream%20erp%20references/full-crawl/pages/169-add-employee.png) | — |
| [177 employees](../../../dream%20erp%20references/full-crawl/pages/177-employees.png) | — |
| [198 employee details](../../../dream%20erp%20references/full-crawl/pages/198-employee-details.png) | — |
| [199 edit employee](../../../dream%20erp%20references/full-crawl/pages/199-edit-employee.png) | — |

## B09B · Time and leave

**Checklist**

- [ ] Set annual allowances by leave type and year. Exclude holidays from charged leave days, including cross-year requests.
- [ ] 063–066. Attendance lists employee, date, check-in, check-out, hours and presence. Leave rows show ID, employee, type, from, to, days and decision. Manage type allowance, carry forward and holiday name, date, weekday, type and state. Handle overnight shifts, overlapping leave and holiday exclusions. Keep local approval outside Applications.

**Pass when** An overnight shift has correct elapsed time. A holiday within a leave request affects the approved total once.

**Targeted tests** New shift and calendar DB tests plus branch-scope-db.integration.test.ts.

| Full page | Related dialogs and drawers |
|---|---|
| [063 attendance](../../../dream%20erp%20references/full-crawl/pages/063-attendance.png) | — |
| [064 leave](../../../dream%20erp%20references/full-crawl/pages/064-leave.png) | [add leave modal](../../../dream%20erp%20references/full-crawl/modals/064-leave--add-leave-modal.png) · [edit leave modal](../../../dream%20erp%20references/full-crawl/modals/064-leave--edit-leave-modal.png) |
| [065 leave types](../../../dream%20erp%20references/full-crawl/pages/065-leave-types.png) | [add leave modal](../../../dream%20erp%20references/full-crawl/modals/065-leave-types--add-leave-modal.png) · [edit leave modal](../../../dream%20erp%20references/full-crawl/modals/065-leave-types--edit-leave-modal.png) |
| [066 holidays](../../../dream%20erp%20references/full-crawl/pages/066-holidays.png) | [add holiday modal](../../../dream%20erp%20references/full-crawl/modals/066-holidays--add-holiday-modal.png) · [edit holiday modal](../../../dream%20erp%20references/full-crawl/modals/066-holidays--edit-holiday-modal.png) |

## B09C · Payroll

**Checklist**

- [ ] Configure basic, housing, conveyance, bonus and other earnings and fund, tax and other deductions. On approval post the Expense and payroll payable through AccountingService. On payment settle the payable through one cash box voucher. Keep approval and payment IDs separate. Never expense the payout twice.
- [ ] 067 and 178–179. List payroll ID, employee, designation, department, base, bonus, net and status. Editor shows month and payment date, earnings for basic, housing, conveyance, bonus and other, deductions for fund, tax and other, and a side summary of earnings, deductions, net and status. Configure applicable components. Separate payroll approval from actual payout.

**Pass when** Earnings 7,600 less deductions 800 produce 6,800. Approval creates one expense and no cash movement. Payment creates one voucher and no second expense on retry.

**Targeted tests** New payroll and access tests plus treasury-payments-db.integration.test.ts and treasury-corrections-db.integration.test.ts and accounting-engine-db.integration.test.ts.

| Full page | Related dialogs and drawers |
|---|---|
| [067 payroll](../../../dream%20erp%20references/full-crawl/pages/067-payroll.png) | — |
| [178 add payroll](../../../dream%20erp%20references/full-crawl/pages/178-add-payroll.png) | — |
| [179 edit payroll](../../../dream%20erp%20references/full-crawl/pages/179-edit-payroll.png) | — |

## B09D1 · Requisitions, sourcing and funnel

**Checklist**

- [ ] 068, 170, 180–186. Use Jobs, Pipeline, Interviews, Offers and Onboarding tabs with sourcing and analytics links. Requisition includes ID, title, department, manager, employment type, openings, priority, description and state. Track campaign channel, requisition, dates, applicants, hires, cost and conversion. Provide filter drawers and hiring funnel, source effectiveness, hire time, acceptance, openings and monthly applicants.

**Pass when** Campaign filters and funnel totals agree with requisition counts, including a campaign with zero hires.

**Targeted tests** New campaign filter and requisition DB tests plus branch-report-scope-db.integration.test.ts.

| Full page | Related dialogs and drawers |
|---|---|
| [068 recruitment](../../../dream%20erp%20references/full-crawl/pages/068-recruitment.png) | — |
| [170 add job requisition](../../../dream%20erp%20references/full-crawl/pages/170-add-job-requisition.png) | — |
| [180 sourcing campaigns](../../../dream%20erp%20references/full-crawl/pages/180-sourcing-campaigns.png) | [sourcing filter offcanvas](../../../dream%20erp%20references/full-crawl/modals/180-sourcing-campaigns--sourcing-filter-offcanvas.png) |
| [181 recruitment analytics](../../../dream%20erp%20references/full-crawl/pages/181-recruitment-analytics.png) | [analytics filter offcanvas](../../../dream%20erp%20references/full-crawl/modals/181-recruitment-analytics--analytics-filter-offcanvas.png) |
| [186 edit job requisition](../../../dream%20erp%20references/full-crawl/pages/186-edit-job-requisition.png) | — |

## B09D2 · Candidates, interviews, offers and onboarding

**Checklist**

- [ ] Show counted Applied, Screening, Interview, Offer and Hired lanes. Track candidate, position, interviewer, time and mode, then offer number, salary, issue, expiry and decision. Onboarding shows employee, position, start, buddy, progress and status. Convert a hire once.

**Pass when** One hire creates a single linked employee. The applicant funnel reconciles to each stage.

**Targeted tests** New hiring conversion and funnel tests plus branch-scope-db.integration.test.ts.

| Full page | Related dialogs and drawers |
|---|---|
| [182 candidate pipline](../../../dream%20erp%20references/full-crawl/pages/182-candidate-pipline.png) | — |
| [183 interview scheduler](../../../dream%20erp%20references/full-crawl/pages/183-interview-scheduler.png) | — |
| [184 offer management](../../../dream%20erp%20references/full-crawl/pages/184-offer-management.png) | — |
| [185 onboarding](../../../dream%20erp%20references/full-crawl/pages/185-onboarding.png) | — |

## B09E · Performance, training and HR overview

**Checklist**

- [ ] 069–071. Appraisals show employee, role, department, period, score and state. Training shows program, trainer, dates, participants and status. HR analytics combines headcount, attendance, turnover and tenure with department, employees, average salary, turnover, satisfaction and status.
- [ ] 001. Match greeting and pending alerts, workforce cards, employee distribution donut, attendance breakdown and weekly chart, payroll action and trend, recruitment stages and candidates, performance and lower activity panels. Restrict salary widgets and exports independently.

**Pass when** Only permitted users see payroll figures. Training counts, workforce and department totals reconcile.

**Targeted tests** New HR aggregate tests plus branch-report-scope-db.integration.test.ts.

Additional captures · [00 dashboard](../../../dream%20erp%20references/00-dashboard.png)

| Full page | Related dialogs and drawers |
|---|---|
| [001 index](../../../dream%20erp%20references/full-crawl/pages/001-index.png) | — |
| [069 performance appraisal](../../../dream%20erp%20references/full-crawl/pages/069-performance-appraisal.png) | [add performence modal](../../../dream%20erp%20references/full-crawl/modals/069-performance-appraisal--add-performence-modal.png) · [edit performance modal](../../../dream%20erp%20references/full-crawl/modals/069-performance-appraisal--edit-performance-modal.png) |
| [070 training development](../../../dream%20erp%20references/full-crawl/pages/070-training-development.png) | [add training modal](../../../dream%20erp%20references/full-crawl/modals/070-training-development--add-training-modal.png) · [edit training modal](../../../dream%20erp%20references/full-crawl/modals/070-training-development--edit-training-modal.png) |
| [071 hr analytics](../../../dream%20erp%20references/full-crawl/pages/071-hr-analytics.png) | — |
