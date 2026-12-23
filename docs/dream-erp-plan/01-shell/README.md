# 01 · Navigation, layouts and locked Applications

[Master plan](../README.md) · Next [Shared UI and data display](../02-ui/README.md)

**Depends on** Start here  
**Existing touchpoints** [frontend/src/layouts/navigation.ts](../../../frontend/src/layouts/navigation.ts) · [frontend/src/layouts/Sidebar.tsx](../../../frontend/src/layouts/Sidebar.tsx) · [frontend/src/layouts/useOpenGroups.ts](../../../frontend/src/layouts/useOpenGroups.ts) · [frontend/src/layouts/PageJump.tsx](../../../frontend/src/layouts/PageJump.tsx) · [frontend/src/layouts/TopBarActions.tsx](../../../frontend/src/layouts/TopBarActions.tsx) · [frontend/src/layouts/DashboardLayout.tsx](../../../frontend/src/layouts/DashboardLayout.tsx) · [frontend/src/App.tsx](../../../frontend/src/App.tsx)  
**Regression anchor** [e2e/sidebar-visual.spec.ts](../../../e2e/sidebar-visual.spec.ts)

Reorganize the existing bilingual navigation without changing saved URLs. Use the expanded sidebar in 010–012 as the source for nesting and apply the lock override everywhere.

**Stage A · A1 · Desktop only** Use the order below. Keep every existing screen reachable under its current permissions. Register new destinations as their Stage B sessions ship. Reserve space for the manual Lock button and notification bell wired in B03. Use the light theme.

**Phone and sync.** Local layout preferences only. Keep existing phone behavior unchanged throughout Stage A. Preserve every phone endpoint, gateway rule, sync contract and role’s visibility. Whenever a shared backend path is touched, run the affected phone tests and `mobile-api-gateway.test.ts` alongside the targeted backend checks. No new table, endpoint, relay data or phone screen. Gateway access to locked destinations is denied.

**Targeted tests.** Run Sidebar.test.tsx and TopBarActions.test.tsx for keyboard disclosure, role filtering, search, restored hashes and the mail lock. Add a PageJump exclusion case. No database change.

## Sidebar order
- Main → Dashboard → HRM, Inventory, CRM, POS, Finance, Sales, Procurement, Project, Support. Retain Overview at / and the existing customer, supplier and after-sales dashboards as additional destinations. Add each new dashboard with its owning module.
- Main → Applications 🔒 → Chat, Calls → Voice Call and Video Call, Calendar, Email, File Manager, Notes, To Do, Workflow & Approvals. Below it put Layouts → Mini, Hover, Hidden, Full Width, RTL.
- Inventory → Products, Categories, Brands, Units, Inventory, Suppliers, Warehouse, Stock → Manage, Adjustment, Transfer. Keep Place Stock, Onboarding and Price Rules reachable here, with Receiving linked under Purchase and its inventory shortcut preserved.
- Sales → Customers, Sales Orders, Recurring Invoices, Invoice Templates, Credit Notes, Sales Quotes, Cash Sales, Refunds, Delivery Notes, Sales Analytics. Keep returns, approvals, receivables, deposits and customer ledger.
- Purchase → Purchases, Purchase Orders, Purchase Return, Vendors, Procurement Analytics. Retain Receiving, supplier bills and payments.
- Finance → Expenses, Expense Category, Payments, Cashflow, Budgeting, Taxes, Reports → Expense Summary, Income Summary, Profit & Loss, Income vs Expense, Tax Summary. Preserve cash boxes, cheques, exchanges, accounting and existing reports.
- HRM → Employees, Departments, Designations / Roles, Attendance, Leave → Leaves and Leave Types, Holidays, Payroll, Recruitment, Performance & Appraisal, Training & Development, HR Analytics.
- CRM → Contacts, Leads, Deals, Pipeline, Campaigns, Customer Feedback, Customer Analytics. Projects → Projects, Tasks, Timesheet, Milestones, Resource Allocation, Project Analytics.
- POS → POS, POS Orders, Barcode Print, QR Code Print, Print Settings. Keep scanner, labels, price cards and phone print requests.
- Assets → Asset Register, Assignments, Depreciation, Maintenance, Disposal, Asset Analytics. Documents → Document Repository, Policies & Manuals, Compliance Docs, Document Workflows.
- Support → Contact Messages, Tickets, Knowledge Base, SLA Management. Keep Repairs & Warranty separate. Membership → Membership Plans, Membership Addons, Transactions. System → User Management, Roles & Permissions, Delete Requests, Settings.
- Pages, UI Interface and Help are template navigation. Keep the component examples as internal review references grouped by Base UI, Advanced UI, Forms, Tables, Charts and Icons. Map authentication and errors to their real states. Provide help links for documentation and changelog, with nested navigation demonstrated by Calls. Do not publish empty sample routes.

## A1 · Shell and navigation

**Status · Built.** Merged with 2.14.0 on 2026-12-22. Settings → Accounts shows only for a super admin in the sidebar and page search. Carry these gaps into A2.

- [x] Reserve the top bar space for the manual Lock button. _A2: space only; the button comes with B03A._
- [x] Nest Stock under Inventory as pictured. It is a separate group today.
- [x] Add an Adjustment entry that opens the adjustment view on `/inventory`. _A2: opens Inventory with a prompt; there is no separate adjustment screen._
- [x] Check the shell on screen in every layout mode. Only automated tests have run. _A2, 2026-12-23: standard, mini, hover, hidden, full width, RTL and a 390 px window, with made-up data. Long menu names such as Stock Exceptions are still shortened._

- [ ] Add a locked state to the shared navigation definition. Show a lock and disclosure chevron on Applications and Calls. Only disclosure toggles respond to click, Enter or Space. Expose expanded state and mark every child locked and disabled, even for admins. No child links, requests, badges, compose actions, shortcuts or lazy imports. The mail icon must obey the same lock.
- [ ] Treat 176 and 200–202 plus all related dialogs as exclusion tests. Keep existing sales return approvals, CRM activity logs and document-specific workflows available separately.
- [ ] Match 019–023 with a compact icon rail, hover or focus expansion, reversible hidden rail, full-width header and mirrored RTL. Restore preference per user, keep current path highlighted and auto-scroll the active group into view. Preserve permission filtering on PageJump and direct URLs.
- [ ] Put the logo and collapse control in the rail. Place business and branch context at the start of the top bar, then theme, search, language, notifications, locked mail and avatar at the opposite end. Preserve sync and update indicators.

## Pass when
A keyboard-only employee can expand Calls and see both locked choices without leaving the current page. Direct hashes, search, compact flyouts and restored sessions never open them. An admin can still reach backup, updates, diagnostics and branch settings. Verify the sidebar scrolls independently of page content.

## Screens and dialogs

010–018, 176 and 200–202 document the locked hierarchy only. Use 019–023 for the active layout controls.

| Full page | Related dialogs and drawers |
|---|---|
| [010 chat](../../../dream%20erp%20references/full-crawl/pages/010-chat.png) | — |
| [011 voice call](../../../dream%20erp%20references/full-crawl/pages/011-voice-call.png) | — |
| [012 video call](../../../dream%20erp%20references/full-crawl/pages/012-video-call.png) | — |
| [013 calendar](../../../dream%20erp%20references/full-crawl/pages/013-calendar.png) | — |
| [014 email](../../../dream%20erp%20references/full-crawl/pages/014-email.png) | — |
| [015 file manager](../../../dream%20erp%20references/full-crawl/pages/015-file-manager.png) | [file upload modal](../../../dream%20erp%20references/full-crawl/modals/015-file-manager--file-upload-modal.png) |
| [016 notes](../../../dream%20erp%20references/full-crawl/pages/016-notes.png) | [edit modal](../../../dream%20erp%20references/full-crawl/modals/016-notes--edit-modal.png) · [notes add modal](../../../dream%20erp%20references/full-crawl/modals/016-notes--notes-add-modal.png) |
| [017 todo](../../../dream%20erp%20references/full-crawl/pages/017-todo.png) | [edit modal](../../../dream%20erp%20references/full-crawl/modals/017-todo--edit-modal.png) · [todo add modal](../../../dream%20erp%20references/full-crawl/modals/017-todo--todo-add-modal.png) |
| [018 workflow approvals](../../../dream%20erp%20references/full-crawl/pages/018-workflow-approvals.png) | [add record](../../../dream%20erp%20references/full-crawl/modals/018-workflow-approvals--add-record.png) · [edit modal](../../../dream%20erp%20references/full-crawl/modals/018-workflow-approvals--edit-modal.png) |
| [019 layout mini](../../../dream%20erp%20references/full-crawl/pages/019-layout-mini.png) | — |
| [020 layout hoverview](../../../dream%20erp%20references/full-crawl/pages/020-layout-hoverview.png) | — |
| [021 layout hidden](../../../dream%20erp%20references/full-crawl/pages/021-layout-hidden.png) | — |
| [022 layout fullwidth](../../../dream%20erp%20references/full-crawl/pages/022-layout-fullwidth.png) | — |
| [023 layout rtl](../../../dream%20erp%20references/full-crawl/pages/023-layout-rtl.png) | — |
| [176 email compose](../../../dream%20erp%20references/full-crawl/pages/176-email-compose.png) | — |
| [200 workflow approval levels](../../../dream%20erp%20references/full-crawl/pages/200-workflow-approval-levels.png) | [add record](../../../dream%20erp%20references/full-crawl/modals/200-workflow-approval-levels--add-record.png) · [edit modal](../../../dream%20erp%20references/full-crawl/modals/200-workflow-approval-levels--edit-modal.png) |
| [201 workflow requests](../../../dream%20erp%20references/full-crawl/pages/201-workflow-requests.png) | [add record](../../../dream%20erp%20references/full-crawl/modals/201-workflow-requests--add-record.png) · [edit modal](../../../dream%20erp%20references/full-crawl/modals/201-workflow-requests--edit-modal.png) |
| [202 workflow actions](../../../dream%20erp%20references/full-crawl/pages/202-workflow-actions.png) | [add record](../../../dream%20erp%20references/full-crawl/modals/202-workflow-actions--add-record.png) · [edit modal](../../../dream%20erp%20references/full-crawl/modals/202-workflow-actions--edit-modal.png) |
