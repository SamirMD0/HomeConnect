# 03 · Users, permissions, settings and access

[Master plan](../README.md) · Previous [Shared UI and data display](../02-ui/README.md) · Next [Catalog, inventory and warehouses](../04-inventory/README.md)
**Stage B** · Extend the [Stage A screens](../02-ui/STAGE-A.md) in place. Keep finished presentation work and implement the remaining behavior once.

**Depends on** 01–02  
**Existing touchpoints** [frontend/src/pages/Login.tsx](../../../frontend/src/pages/Login.tsx) · [frontend/src/pages/Setup.tsx](../../../frontend/src/pages/Setup.tsx) · [frontend/src/context/AuthContext.tsx](../../../frontend/src/context/AuthContext.tsx) · [frontend/src/components/ProtectedRoute.tsx](../../../frontend/src/components/ProtectedRoute.tsx) · [frontend/src/pages/settings/SettingsSectionPage.tsx](../../../frontend/src/pages/settings/SettingsSectionPage.tsx) · [backend/src/features/auth](../../../backend/src/features/auth) · [backend/src/features/system](../../../backend/src/features/system)  
**Regression anchor** [backend/src/app-authorization-meta.test.ts](../../../backend/src/app-authorization-meta.test.ts)

Use the shipped account model in the [approved login design](../../superpowers/specs/2026-12-22-mobile-account-login-design.md). Only a super admin creates accounts, sets roles and branches, and resets access. The employee chooses their own password with a one-time code, and nobody else sees it. The same account works on the PC and the phone. There is no public sign-up, email provider, approval step or device limit.

## Phone and sync

| Records and all associated endpoints | Relay | Phone gateway | Phone screen |
|---|---|---|---|
| Account list, password or one-time code sign-in and session refresh | Shipped in 2.14.0, unchanged | Allowed | Now |
| Manual lock | PC-only | Denied | Desktop |
| User administration, password reset, permissions, deletion review, personal settings, shop schedule, integration status and preferences | PC-only | Denied | Desktop |
| M8 notifications and activity projections | Synced | Allowed | Now |

**Staff phone impact.** Check revoked permissions against cached sessions and user-scoped notifications on all devices.

Work through the sessions below in order. Apply the [checkpoint rules](../README.md#delivery-rules) to each change.

## B03A · Sign-in and access control

**Checklist**

- [ ] Check the shipped accounts work first: Accounts screen, one-time codes, super admin and phone sign-in. Do not rebuild it.
- [ ] Consolidate 114–116 into the single basic design 116. Map 117–119 to accounts created by a super admin. Forgot password (120–122) opens the existing “Use a code” form. The super admin hands over a code from Reset access, and the employee chooses the new password (123–125). Use 126–128 as layout references for the code step. No email provider or public registration.
- [ ] Add manual Lock in the top bar (194). Conceal the active view and block shortcuts, back navigation and data access until the same user unlocks with their own password. Never auto-lock. Unlocking is separate from confirming an admin action.
- [ ] 107–109. List avatar and name, email, phone, role, department, created date, status and actions. Add and edit photo, username, assignment and contact fields. Show the one-time code after saving and never a password. List roles by creation date and state. Group permission rows by module with Create, Edit, Delete, View and Allow All. Map ADMIN, EMPLOYEE and ACCOUNTANT to their current rights before extending them. Keep branch access separate and keep the rule that the last active super admin cannot be removed.
- [ ] Show user, requisition date and deletion request date with review actions. Record requester, decision and time. Keep historical authorship on business records, revoke sessions on deactivation and require explicit confirmation for deletion.
- [ ] Never ask a signed-in admin to retype their own password for an action. Enforce the server role and super admin flag, and record the actor, target, time and result. Only backup restore and maintenance inside Settings may prompt.

**Pass when** A super admin resets access without supplying their own password, and the employee signs in with the code. The server logs the actor, refuses employees and ordinary admins via direct API and exposes no public registration or email reset. A wrong unlock password leaves the screen protected. Correct unlock restores the permitted view. Inactivity alone never locks. Signed-in admin actions outside the two Settings exceptions never prompt.

**Targeted tests** accounts-screens.test.tsx, auth-rate-limit.test.ts, app-authorization-meta.test.ts, admin-without-password-db.integration.test.ts and accountant-role-db.integration.test.ts.

| Full page | Related dialogs and drawers |
|---|---|
| [107 user management](../../../dream%20erp%20references/full-crawl/pages/107-user-management.png) | [add user modal](../../../dream%20erp%20references/full-crawl/modals/107-user-management--add-user-modal.png) · [edit user modal](../../../dream%20erp%20references/full-crawl/modals/107-user-management--edit-user-modal.png) |
| [108 roles permissions](../../../dream%20erp%20references/full-crawl/pages/108-roles-permissions.png) | [add role modal](../../../dream%20erp%20references/full-crawl/modals/108-roles-permissions--add-role-modal.png) · [edit role modal](../../../dream%20erp%20references/full-crawl/modals/108-roles-permissions--edit-role-modal.png) · [permission modal](../../../dream%20erp%20references/full-crawl/modals/108-roles-permissions--permission-modal.png) |
| [109 delete requests](../../../dream%20erp%20references/full-crawl/pages/109-delete-requests.png) | — |
| [114 login cover](../../../dream%20erp%20references/full-crawl/pages/114-login-cover.png) | — |
| [115 login illustration](../../../dream%20erp%20references/full-crawl/pages/115-login-illustration.png) | — |
| [116 login](../../../dream%20erp%20references/full-crawl/pages/116-login.png) | — |
| [117 register cover](../../../dream%20erp%20references/full-crawl/pages/117-register-cover.png) | — |
| [118 register illustration](../../../dream%20erp%20references/full-crawl/pages/118-register-illustration.png) | — |
| [119 register](../../../dream%20erp%20references/full-crawl/pages/119-register.png) | — |
| [120 forgot password cover](../../../dream%20erp%20references/full-crawl/pages/120-forgot-password-cover.png) | — |
| [121 forgot password illustration](../../../dream%20erp%20references/full-crawl/pages/121-forgot-password-illustration.png) | — |
| [122 forgot password](../../../dream%20erp%20references/full-crawl/pages/122-forgot-password.png) | — |
| [123 reset password cover](../../../dream%20erp%20references/full-crawl/pages/123-reset-password-cover.png) | — |
| [124 reset password illustration](../../../dream%20erp%20references/full-crawl/pages/124-reset-password-illustration.png) | — |
| [125 reset password](../../../dream%20erp%20references/full-crawl/pages/125-reset-password.png) | — |
| [126 email verification cover](../../../dream%20erp%20references/full-crawl/pages/126-email-verification-cover.png) | — |
| [127 email verification illustration](../../../dream%20erp%20references/full-crawl/pages/127-email-verification-illustration.png) | — |
| [128 email verification](../../../dream%20erp%20references/full-crawl/pages/128-email-verification.png) | — |
| [194 lock screen](../../../dream%20erp%20references/full-crawl/pages/194-lock-screen.png) | — |

## B03B · Profile and local settings

**Checklist**

- [ ] Implement 110–113 and 192–193 with photo, identity, address and bio. Provide account security controls, contact changes, local verification, second-factor settings, deactivation and deletion review. Keep the original signed-in admin rule.
- [ ] Show Google Drive, Dropbox, Slack, Calendar, Gmail and GitHub with “Not connected”. Opening a row shows its purpose and connection status. Provider connection is a separate integration project and does not block this page.
- [ ] Add shop-local recurring issue time, time zone and weekly support business hours with closed dates. Use these values in B05C and B14A.
- [ ] 129–132. Provide missing page, server failure, blank shell and coming-soon states with recovery navigation. Use real availability dates only. Keep current setup and settings sections for branch, pricing, sync, backup, updates and diagnostics.

**Pass when** Profile changes leave company details intact. Staff cannot open admin sections. No verification messages are sent. Saved schedule settings reload exactly. All six providers show Not connected.

**Targeted tests** mobile-auth-refresh.test.ts, mobile-api-gateway.test.ts and sync-db.integration.test.ts for M8 changes.

| Full page | Related dialogs and drawers |
|---|---|
| [110 general settings](../../../dream%20erp%20references/full-crawl/pages/110-general-settings.png) | — |
| [111 security settings](../../../dream%20erp%20references/full-crawl/pages/111-security-settings.png) | [popup change email](../../../dream%20erp%20references/full-crawl/modals/111-security-settings--popup-change-email.png) · [popup change password](../../../dream%20erp%20references/full-crawl/modals/111-security-settings--popup-change-password.png) · [popup change phone](../../../dream%20erp%20references/full-crawl/modals/111-security-settings--popup-change-phone.png) · [popup delete account](../../../dream%20erp%20references/full-crawl/modals/111-security-settings--popup-delete-account.png) · [popup select auth](../../../dream%20erp%20references/full-crawl/modals/111-security-settings--popup-select-auth.png) |
| [112 notifications settings](../../../dream%20erp%20references/full-crawl/pages/112-notifications-settings.png) | — |
| [113 integrations settings](../../../dream%20erp%20references/full-crawl/pages/113-integrations-settings.png) | — |
| [129 error 404](../../../dream%20erp%20references/full-crawl/pages/129-error-404.png) | — |
| [130 error 500](../../../dream%20erp%20references/full-crawl/pages/130-error-500.png) | — |
| [131 blank page](../../../dream%20erp%20references/full-crawl/pages/131-blank-page.png) | — |
| [132 coming soon](../../../dream%20erp%20references/full-crawl/pages/132-coming-soon.png) | — |
| [192 profile](../../../dream%20erp%20references/full-crawl/pages/192-profile.png) | — |
| [193 edit profile](../../../dream%20erp%20references/full-crawl/pages/193-edit-profile.png) | — |

## B03C · M8 notifications and recent activity

**Checklist**

**Shipped in 2.10.0** on PC and phone. Check each point below and build only what is missing.

- [ ] Keep the bell working on PC and phone. Separate personal notifications for approvals, payments and submission outcomes from Recent activity. Filter service jobs, customer and supplier payments and debts. Keep all-activity access admin-only.
- [ ] Show Sent immediately on phone submission. Correlate Received on PC or Failed to the same event, refresh balances after payment and deep-link to the authorized record. Do not display waiting for PC.

**Pass when** An offline retry yields one visible outcome. An employee sees only permitted items. A payment updates the balance without reloading the page.

**Targeted tests** sync-db.integration.test.ts, worker-db.integration.test.ts, mobile-api-gateway.test.ts and notifications.test.ts and bell-model.test.ts.

| Full page | Related dialogs and drawers |
|---|---|
| [112 notifications settings](../../../dream%20erp%20references/full-crawl/pages/112-notifications-settings.png) | — |
| [107 user management](../../../dream%20erp%20references/full-crawl/pages/107-user-management.png) | [add user modal](../../../dream%20erp%20references/full-crawl/modals/107-user-management--add-user-modal.png) · [edit user modal](../../../dream%20erp%20references/full-crawl/modals/107-user-management--edit-user-modal.png) |
