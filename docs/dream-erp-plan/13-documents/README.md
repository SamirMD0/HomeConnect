# 13 · Document repository and governance

[Master plan](../README.md) · Previous [Asset lifecycle](../12-assets/README.md) · Next [Support, knowledge and service levels](../14-support/README.md)
**Stage B** · Extend the [Stage A screens](../02-ui/STAGE-A.md) in place. Keep finished presentation work and implement the remaining behavior once.

**Depends on** 03  
**Existing touchpoints** [backend/src/features/documents](../../../backend/src/features/documents) · [frontend/src/features/documents](../../../frontend/src/features/documents)  
**Regression anchor** [backend/src/features/documents/document-branch.routes.test.ts](../../../backend/src/features/documents/document-branch.routes.test.ts)

Build a repository alongside the existing business-document settings. Keep controlled document versions separate from invoice rendering and the locked File Manager.

## Phone and sync

| Records and all associated endpoints | Relay | Phone gateway | Phone screen |
|---|---|---|---|
| Documents, versions, attachments, policies, compliance evidence, reviewer rules and decisions and all related read, write, action and reporting routes | PC-only | Denied | Desktop |

**Staff phone impact.** No change to synced records. Keep links to existing identities local and verify the relay excludes these fields.

Complete each session in order using the [checkpoint rules](../README.md#delivery-rules).

## B13A · Files and versions

**Checklist**

- [ ] Set retention per document type with Keep forever as default. A new version never overwrites a prior file, metadata snapshot or approval. Changing retention must preserve history.
- [ ] 096. Provide ID, title, type, owner, version, updated date, audience and status. Pair create and edit metadata dialogs with authorized file attachment, version retrieval, download and version history. Replace content with a new version, preserving the prior file and author.
- [ ] 097. Policies and manuals list ID, title, type, owner, version, last review, retention and status. Track review date, publication decision, audience and superseded versions. Keep retention visible when archiving.

**Pass when** Authorized users can retrieve prior versions. An unauthorized user cannot fetch a file directly.

**Targeted tests** New file authorization and version tests plus branch-scope-db.integration.test.ts.

| Full page | Related dialogs and drawers |
|---|---|
| [096 document repository](../../../dream%20erp%20references/full-crawl/pages/096-document-repository.png) | [add modal](../../../dream%20erp%20references/full-crawl/modals/096-document-repository--add-modal.png) · [edit modal](../../../dream%20erp%20references/full-crawl/modals/096-document-repository--edit-modal.png) |
| [097 policies manuals](../../../dream%20erp%20references/full-crawl/pages/097-policies-manuals.png) | [add modal](../../../dream%20erp%20references/full-crawl/modals/097-policies-manuals--add-modal.png) · [edit modal](../../../dream%20erp%20references/full-crawl/modals/097-policies-manuals--edit-modal.png) |

## B13B · Compliance and approvals

**Checklist**

- [ ] 098. Compliance documents list ID, title, regulator, period, submitted date, owner and status. Capture evidence and submission timestamps. Filter by regulator, period and state.
- [ ] 099. Document Workflows belongs to Documents. List ID, name, module, levels, escalation and active state. Configure ordered reviewers and deadlines in the paired dialogs. Store decisions against a specific version with timestamp and reviewer. Keep the general Workflow & Approvals area locked and independent.

**Pass when** A restricted reader cannot list, export or directly download a private version. Publishing version two leaves version one discoverable to authorized reviewers. An old approval cannot publish a changed file. Confirm document review works with all Applications routes disabled.

**Targeted tests** New approval version and escalation tests plus document-branch.routes.test.ts and branch-scope-db.integration.test.ts.

| Full page | Related dialogs and drawers |
|---|---|
| [098 compliance docs](../../../dream%20erp%20references/full-crawl/pages/098-compliance-docs.png) | [add modal](../../../dream%20erp%20references/full-crawl/modals/098-compliance-docs--add-modal.png) · [edit modal](../../../dream%20erp%20references/full-crawl/modals/098-compliance-docs--edit-modal.png) |
| [099 document workflows](../../../dream%20erp%20references/full-crawl/pages/099-document-workflows.png) | [add modal](../../../dream%20erp%20references/full-crawl/modals/099-document-workflows--add-modal.png) · [edit modal](../../../dream%20erp%20references/full-crawl/modals/099-document-workflows--edit-modal.png) |
