# 11 · Projects, tasks and capacity

> **Skipped.** The owner took this phase out of the plan on 2026-12-29. Build nothing below. Kept for reference only.

[Master plan](../README.md) · Previous [CRM, pipeline and campaigns](../10-crm/README.md) · Next [Asset lifecycle](../12-assets/README.md)
**Stage B** · Extend the [Stage A screens](../02-ui/STAGE-A.md) in place. Keep finished presentation work and implement the remaining behavior once.

**Depends on** 05 and 09  
**Existing touchpoints** [frontend/src/features/dashboard/pages/ModuleDashboardPages.tsx](../../../frontend/src/features/dashboard/pages/ModuleDashboardPages.tsx) · [backend/src/features/dashboard](../../../backend/src/features/dashboard)  
**Regression anchor** [e2e/dashboard-visual.spec.ts](../../../e2e/dashboard-visual.spec.ts)

Use HR employee IDs for assignments and customer IDs for clients. Give projects and tasks both grid and list presentations backed by the same filtered records.

Budget display is read-only. Use posted expenditure without creating a payment.

## Phone and sync

| Records and all associated endpoints | Relay | Phone gateway | Phone screen |
|---|---|---|---|
| Projects, tasks, subtasks, files, timesheets, milestones, allocations and analytics and all related read, write, action and reporting routes | PC-only | Denied | Desktop |

**Staff phone impact.** No change to synced records. Keep links to existing identities local and verify the relay excludes these fields.

Complete each session in order using the [checkpoint rules](../README.md#delivery-rules).

## B11A · Projects and tasks

**Checklist**

- [ ] Choose project leads, members, task assignees and resource allocations from HR employees. A login is optional. Keep former staff identifiable in completed work.
- [ ] 079, 189–190. Show project name, lead, member avatars, start, deadline, priority and status with ID. Create and edit via dialogs. Detail uses Overview, Tasks, Activity and Files tabs, description and metadata alongside task counts, completed work, hours and budget spent.
- [ ] 080, 175, 191. Cards show task, parent, priority, status, description and assignee. Rows show ID, name, project, assignee, start, deadline, priority and status. Detail separates reporter and assignee, description, subtasks and activity. Keep the project link and return filters. Do not use Applications To Do.

**Pass when** One completed task out of four shows 25% in each view. No task opens Applications To Do.

**Targeted tests** New project access and progress tests plus branch-scope-db.integration.test.ts.

| Full page | Related dialogs and drawers |
|---|---|
| [079 projects grid](../../../dream%20erp%20references/full-crawl/pages/079-projects-grid.png) | [add modal](../../../dream%20erp%20references/full-crawl/modals/079-projects-grid--add-modal.png) |
| [080 tasks grid](../../../dream%20erp%20references/full-crawl/pages/080-tasks-grid.png) | [add modal](../../../dream%20erp%20references/full-crawl/modals/080-tasks-grid--add-modal.png) |
| [175 tasks](../../../dream%20erp%20references/full-crawl/pages/175-tasks.png) | [add modal](../../../dream%20erp%20references/full-crawl/modals/175-tasks--add-modal.png) · [edit modal](../../../dream%20erp%20references/full-crawl/modals/175-tasks--edit-modal.png) |
| [189 projects](../../../dream%20erp%20references/full-crawl/pages/189-projects.png) | [add modal](../../../dream%20erp%20references/full-crawl/modals/189-projects--add-modal.png) · [edit modal](../../../dream%20erp%20references/full-crawl/modals/189-projects--edit-modal.png) |
| [190 project details](../../../dream%20erp%20references/full-crawl/pages/190-project-details.png) | — |
| [191 task details](../../../dream%20erp%20references/full-crawl/pages/191-task-details.png) | — |

## B11B · Resources and reporting

**Checklist**

- [ ] 081–083. Timesheet rows show user, project, task, date, used hours and approval. Milestones show name, project, start, owner and status. Allocation shows resource, role, allocated percentage, project and availability. Provide the linked create and edit dialogs. Calculate available capacity across overlapping dates and flag overbooking.
- [ ] 084 and 008. Analytics combines active projects, schedule, budget used and team utilization with project, lead, progress bar, budget, spent and health. Dashboard adds four project and user trend cards, progress lines, utilization heatmap, tasks, milestones, timesheet, teams and task summary. Count approved time once. Define progress by completed eligible tasks and show no data for an empty denominator.

**Pass when** Complete one of four tasks and see 25% across views. Reject a task belonging to another project on a time entry. Two concurrent assignments of 60% and 50% flag 10% over capacity. An unapproved entry stays out of approved hours.

**Targeted tests** New allocation and approval tests plus branch-report-scope-db.integration.test.ts.

| Full page | Related dialogs and drawers |
|---|---|
| [008 project dashboard](../../../dream%20erp%20references/full-crawl/pages/008-project-dashboard.png) | — |
| [081 timesheet](../../../dream%20erp%20references/full-crawl/pages/081-timesheet.png) | [add modal](../../../dream%20erp%20references/full-crawl/modals/081-timesheet--add-modal.png) · [edit modal](../../../dream%20erp%20references/full-crawl/modals/081-timesheet--edit-modal.png) |
| [082 milestones](../../../dream%20erp%20references/full-crawl/pages/082-milestones.png) | [add modal](../../../dream%20erp%20references/full-crawl/modals/082-milestones--add-modal.png) · [edit modal](../../../dream%20erp%20references/full-crawl/modals/082-milestones--edit-modal.png) |
| [083 resource allocation](../../../dream%20erp%20references/full-crawl/pages/083-resource-allocation.png) | [add modal](../../../dream%20erp%20references/full-crawl/modals/083-resource-allocation--add-modal.png) · [edit modal](../../../dream%20erp%20references/full-crawl/modals/083-resource-allocation--edit-modal.png) |
| [084 project analytics](../../../dream%20erp%20references/full-crawl/pages/084-project-analytics.png) | — |
