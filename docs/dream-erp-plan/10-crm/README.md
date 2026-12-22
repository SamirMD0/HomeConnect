# 10 · CRM, pipeline and campaigns

[Master plan](../README.md) · Previous [HR, payroll and recruitment](../09-hr/README.md) · Next [Projects, tasks and capacity](../11-projects/README.md)
**Stage B** · Extend the [Stage A screens](../02-ui/STAGE-A.md) in place. Keep finished presentation work and implement the remaining behavior once.

**Depends on** 05  
**Existing touchpoints** [frontend/src/features/customers](../../../frontend/src/features/customers) · [frontend/src/features/customer-communication](../../../frontend/src/features/customer-communication) · [backend/src/features/customers](../../../backend/src/features/customers)  
**Regression anchor** [e2e/critical.spec.ts](../../../e2e/critical.spec.ts)

Keep prospects, contacts, organizations and opportunities distinct from a customer with a financial account. Link conversion to an existing customer where appropriate.

Customer creation via conversion would affect all staff phones. Allow existing customer creation only through its synced, gateway-allowed customer path with the phone screen available now. Campaign figures are informational and do not move money.

## Phone and sync

| Records and all associated endpoints | Relay | Phone gateway | Phone screen |
|---|---|---|---|
| Contacts, leads, deals, organizations, activity, attachments, pipelines, campaign budgets and feedback and all related read, write, action and reporting routes | PC-only | Denied | Desktop |

**Staff phone impact.** Customer creation is the only planned synced change. Keep links to existing identities local and verify the relay excludes these fields.

Complete each session in order using the [checkpoint rules](../README.md#delivery-rules).

## B10A · Records and conversion

**Checklist**

- [ ] 072–074 and 171–173. Toggle contacts between cards and name/email, designation, company, phone, location and status rows. Leads show person, company, source, value, location and status. Deals show name, customer, stage, value, close date and status. Keep search and filters across switches. Show stage columns with count and total for Qualification, Demo, Proposal, Negotiation and Closed Won. Provide accessible stage movement and lost outcomes.
- [ ] Use right drawers for creation and editing. Include image, identity, company picker with creation, phones, owner, industry, tags and description as applicable. Leads include person or company, source, value and currency. Deals include pipeline, stage, expected close and probability. Preserve the originating record on conversion.

**Pass when** Moving one deal changes both stage totals once. Repeating lead conversion cannot create a duplicate customer.

**Targeted tests** New board and conversion tests plus customer-merge-db.integration.test.ts.

| Full page | Related dialogs and drawers |
|---|---|
| [072 contacts grid](../../../dream%20erp%20references/full-crawl/pages/072-contacts-grid.png) | [add contacts offcanvas](../../../dream%20erp%20references/full-crawl/modals/072-contacts-grid--add-contacts-offcanvas.png) |
| [073 leads grid](../../../dream%20erp%20references/full-crawl/pages/073-leads-grid.png) | [add leads offcanvas](../../../dream%20erp%20references/full-crawl/modals/073-leads-grid--add-leads-offcanvas.png) |
| [074 deals grid](../../../dream%20erp%20references/full-crawl/pages/074-deals-grid.png) | [add deals offcanvas](../../../dream%20erp%20references/full-crawl/modals/074-deals-grid--add-deals-offcanvas.png) |
| [171 leads](../../../dream%20erp%20references/full-crawl/pages/171-leads.png) | [add leads offcanvas](../../../dream%20erp%20references/full-crawl/modals/171-leads--add-leads-offcanvas.png) · [edit leads offcanvas](../../../dream%20erp%20references/full-crawl/modals/171-leads--edit-leads-offcanvas.png) |
| [172 deals](../../../dream%20erp%20references/full-crawl/pages/172-deals.png) | [add deals offcanvas](../../../dream%20erp%20references/full-crawl/modals/172-deals--add-deals-offcanvas.png) · [edit deals offcanvas](../../../dream%20erp%20references/full-crawl/modals/172-deals--edit-deals-offcanvas.png) |
| [173 contacts](../../../dream%20erp%20references/full-crawl/pages/173-contacts.png) | [add contacts offcanvas](../../../dream%20erp%20references/full-crawl/modals/173-contacts--add-contacts-offcanvas.png) · [edit contacts offcanvas](../../../dream%20erp%20references/full-crawl/modals/173-contacts--edit-contacts-offcanvas.png) |

## B10B1 · Activity and correspondence

**Checklist**

- [ ] 174, 187–188. Pair identity or deal summary with Activity, Notes, Calls, Files and Email tabs. Show dated timeline and actor. Use the supplied add/edit note and attachment, call outcome, purpose, follow-up, file dialogs. Calls are records of interactions. Keep live calling, inbox and compose locked. Implement Email as a record of correspondence linked to this customer. The connection dialog displays Not connected. Record outcomes locally without launching Applications or requiring an email service.

**Pass when** The timeline is scoped to its record. Attaching a file and logging a call never launch Applications.

**Targeted tests** New note, file and activity DB tests plus branch-scope-db.integration.test.ts.

| Full page | Related dialogs and drawers |
|---|---|
| [174 contact details](../../../dream%20erp%20references/full-crawl/pages/174-contact-details.png) | [add call modal](../../../dream%20erp%20references/full-crawl/modals/174-contact-details--add-call-modal.png) · [add note modal](../../../dream%20erp%20references/full-crawl/modals/174-contact-details--add-note-modal.png) · [connect account modal](../../../dream%20erp%20references/full-crawl/modals/174-contact-details--connect-account-modal.png) · [create file modal](../../../dream%20erp%20references/full-crawl/modals/174-contact-details--create-file-modal.png) · [edit note modal](../../../dream%20erp%20references/full-crawl/modals/174-contact-details--edit-note-modal.png) |
| [187 lead details](../../../dream%20erp%20references/full-crawl/pages/187-lead-details.png) | [add call modal](../../../dream%20erp%20references/full-crawl/modals/187-lead-details--add-call-modal.png) · [add note modal](../../../dream%20erp%20references/full-crawl/modals/187-lead-details--add-note-modal.png) · [connect account modal](../../../dream%20erp%20references/full-crawl/modals/187-lead-details--connect-account-modal.png) · [create file modal](../../../dream%20erp%20references/full-crawl/modals/187-lead-details--create-file-modal.png) · [edit note modal](../../../dream%20erp%20references/full-crawl/modals/187-lead-details--edit-note-modal.png) |
| [188 deal details](../../../dream%20erp%20references/full-crawl/pages/188-deal-details.png) | [add call modal](../../../dream%20erp%20references/full-crawl/modals/188-deal-details--add-call-modal.png) · [add note modal](../../../dream%20erp%20references/full-crawl/modals/188-deal-details--add-note-modal.png) · [connect account modal](../../../dream%20erp%20references/full-crawl/modals/188-deal-details--connect-account-modal.png) · [create file modal](../../../dream%20erp%20references/full-crawl/modals/188-deal-details--create-file-modal.png) · [edit note modal](../../../dream%20erp%20references/full-crawl/modals/188-deal-details--edit-note-modal.png) |

## B10B2 · Pipeline, campaigns and analytics

**Checklist**

- [ ] 075–078. Pipeline rows show stages, deals, value, creation and status. Drawer edits ordered stages and access. Campaign tabs separate Active, Completed and Archived with type, channel, budget, spend, dates and state. Feedback rows show customer, subject, excerpt, date and resolution. Analytics shows customer count, new customers, retention, lifetime value and segment count, revenue, growth and average order.
- [ ] 003. Four summary cards for leads, closed deals, opportunities and revenue above recent leads and lead generation chart. Follow with deals and stage distribution, source split and recent contacts. Define won deal value separately from posted revenue.

**Pass when** Move a deal from Demo to Proposal and confirm both lane totals and the list change once. Convert the same lead twice without duplicating the customer. A note added on one contact stays private to authorized viewers. No CRM action opens a locked application.

**Targeted tests** New timeline and campaign tests plus branch-report-scope-db.integration.test.ts.

| Full page | Related dialogs and drawers |
|---|---|
| [003 crm dashboard](../../../dream%20erp%20references/full-crawl/pages/003-crm-dashboard.png) | — |
| [075 pipeline](../../../dream%20erp%20references/full-crawl/pages/075-pipeline.png) | [add pipline offcanvas](../../../dream%20erp%20references/full-crawl/modals/075-pipeline--add-pipline-offcanvas.png) · [edit pipline offcanvas](../../../dream%20erp%20references/full-crawl/modals/075-pipeline--edit-pipline-offcanvas.png) |
| [076 campaigns](../../../dream%20erp%20references/full-crawl/pages/076-campaigns.png) | [add campaign offcanvas](../../../dream%20erp%20references/full-crawl/modals/076-campaigns--add-campaign-offcanvas.png) · [edit campaign offcanvas](../../../dream%20erp%20references/full-crawl/modals/076-campaigns--edit-campaign-offcanvas.png) |
| [077 customer feedback](../../../dream%20erp%20references/full-crawl/pages/077-customer-feedback.png) | — |
| [078 customer analytics](../../../dream%20erp%20references/full-crawl/pages/078-customer-analytics.png) | — |
