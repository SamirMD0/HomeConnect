# 14 · Support, knowledge and service levels

[Master plan](../README.md) · Previous [Document repository and governance](../13-documents/README.md) · Next [Plans, add-ons and membership transactions](../15-membership/README.md)
**Stage B** · Extend the [Stage A screens](../02-ui/STAGE-A.md) in place. Keep finished presentation work and implement the remaining behavior once.

**Depends on** 03, 05, 09 and 13  
**Existing touchpoints** [frontend/src/pages/service](../../../frontend/src/pages/service) · [backend/src/features/service](../../../backend/src/features/service) · [backend/src/features/customers](../../../backend/src/features/customers)  
**Regression anchor** [e2e/critical.spec.ts](../../../e2e/critical.spec.ts)

Add support tickets alongside repairs. Link a customer or service job when relevant without changing repair status. Provide a dedicated ticket conversation separate from locked Chat.

## Phone and sync

| Records and all associated endpoints | Relay | Phone gateway | Phone screen |
|---|---|---|---|
| Support messages, tickets, conversation, SLA policy, response events, articles and satisfaction data and all related read, write, action and reporting routes | PC-only | Denied | Desktop |

**Staff phone impact.** No change to synced records. Keep links to existing identities local and verify the relay excludes these fields.

Complete each session in order using the [checkpoint rules](../README.md#delivery-rules).

## B14A · Tickets and response targets

**Checklist**

- [ ] 100–101. Contact messages show customer, email, phone, subject, message excerpt, date and state. Link a message to a ticket while keeping its source. Ticket rows show ID, customer, creation, subject, priority, last update, status and assignee. Use the same add dialog from 009 and 101 with customer, dates, priority, status, assignment, subject and message.
- [ ] Use business hours and closures defined in Settings. Count response and resolution time only inside open intervals in shop-local time. Display remaining business hours and the next deadline. Keep staff assignment independent of repair custody.
- [ ] 103 and 195. SLA rows show ID, name, priority, response time, resolution time and status. Snapshot the applicable targets on ticket creation. Detail shows badges and customer identity, assignee, category, created, due, updated and SLA, followed by timestamped conversation and reply controls. Record first response, resolution and reopen separately.

**Pass when** For a shop open 09:00–17:00 weekdays, a Friday 16:00 ticket with a four-hour target is due Monday 12:00 unless closed. Under that clock a reply at three counted hours meets target and a reply at five breaches it. Reassignment preserves the conversation. No repair status changes.

**Targeted tests** New SLA boundary and conversation tests plus branch-scope-db.integration.test.ts.

| Full page | Related dialogs and drawers |
|---|---|
| [100 contact messages](../../../dream%20erp%20references/full-crawl/pages/100-contact-messages.png) | [add modal](../../../dream%20erp%20references/full-crawl/modals/100-contact-messages--add-modal.png) · [edit modal](../../../dream%20erp%20references/full-crawl/modals/100-contact-messages--edit-modal.png) |
| [101 tickets](../../../dream%20erp%20references/full-crawl/pages/101-tickets.png) | [add modal](../../../dream%20erp%20references/full-crawl/modals/101-tickets--add-modal.png) · [edit modal](../../../dream%20erp%20references/full-crawl/modals/101-tickets--edit-modal.png) |
| [103 sla management](../../../dream%20erp%20references/full-crawl/pages/103-sla-management.png) | [add modal](../../../dream%20erp%20references/full-crawl/modals/103-sla-management--add-modal.png) · [edit modal](../../../dream%20erp%20references/full-crawl/modals/103-sla-management--edit-modal.png) |
| [195 ticket details](../../../dream%20erp%20references/full-crawl/pages/195-ticket-details.png) | — |

## B14B · Knowledge and dashboard

**Checklist**

- [ ] 102 and 196. Group article cards by topic with icon, title, article count and summary. Detail includes breadcrumb, last update, reading time, views, section navigation and related articles. Author Home Connect content and enforce article visibility through phase 13.
- [ ] 009. Pair volume bars with SLA breach split, open count, response time, compliance and resolution trend cards, satisfaction gauge and recent tickets. Show satisfaction only when ratings exist. Link panels to filtered ticket lists.

**Pass when** Only visible articles appear. Empty ratings show no data. Ticket totals exclude repairs.

**Targeted tests** New article access and dashboard tests plus branch-report-scope-db.integration.test.ts.

| Full page | Related dialogs and drawers |
|---|---|
| [009 support dashboard](../../../dream%20erp%20references/full-crawl/pages/009-support-dashboard.png) | [add modal](../../../dream%20erp%20references/full-crawl/modals/009-support-dashboard--add-modal.png) |
| [102 knowledge base](../../../dream%20erp%20references/full-crawl/pages/102-knowledge-base.png) | — |
| [196 knowledge base details](../../../dream%20erp%20references/full-crawl/pages/196-knowledge-base-details.png) | — |
