# ONE UNIVERSAL MARKETS — Business Registration & Regulation Desk

React + TypeScript + Vite public portal with Firebase Authentication, Cloud Firestore and Firebase callable Cloud Functions.

## Current implementation (Phases 1–15)

- Public service catalogue and dynamic application intake with an independent-service-provider disclaimer.
- Firebase staff authentication, role checks, application queue, assignment, status changes, notes and audit trail.
- Client tracking using a reference and private tracking key; verified-email client workspace.
- Private Cloudinary document uploads, staff document review, replacement requests and short-lived authenticated download links.
- Filing-authority request and verification workflow with separate administrative assistance, regulatory appointment and Special Power of Attorney levels. The workflow does not replace legal review or regulator-specific requirements.
- Client consent records, email/WhatsApp notification integrations and scheduled reminders (provider setup required).
- Itemised invoices, Paystack-hosted payments, signed webhook verification, refund requests and payment reconciliation.
- Finance Desk with expense entry, date-filtered operational reports, CSV export, browser-printable invoices/receipts, Paystack settlement matching and refund status synchronisation.

This is a staged development implementation, not a certified accounting package or production-ready regulatory filing system. Live Firebase, Cloudinary, SendGrid, Meta WhatsApp and Paystack testing must be completed with your own accounts. Regulatory requirements, agent eligibility, statutory charges, tax invoice compliance and legal authority documents must be reviewed by qualified professionals and the relevant regulator before operational use.

## Requirements
- Node.js 20+
- npm
- Firebase project with Authentication, Firestore, Functions and App Check configured
- Firebase CLI for deployment
- Cloudinary account (for the later secure document-management phase)

## Local setup

1. Copy `.env.example` to `.env` and fill the Firebase web-app values.
2. Set `VITE_FIREBASE_APPCHECK_SITE_KEY` to the reCAPTCHA v3 site key registered in Firebase App Check.
3. Install frontend dependencies: `npm install`.
4. Install function dependencies: `cd functions && npm install`.
5. Build functions: `npm run build` from `functions/`.
6. Run frontend: `npm run dev` from the project root.

The public application submit function enforces App Check. Configure a valid App Check web provider before expecting public submissions to succeed. For local testing, use Firebase's documented App Check debug-token workflow; never disable production enforcement to work around setup.

## Firebase setup

1. Create a Firebase project and register a Web App.
2. Enable Email/Password in Firebase Authentication.
3. Create the Firestore database.
4. Configure App Check for the web app.
5. Deploy Firestore rules and Cloud Functions.
6. Provision staff accounts through Firebase Authentication, then create the matching `users/{uid}` profile through a trusted administrative process or Firebase Console. Profile fields: `active: true`, `role: "super_admin" | "desk_manager" | "registration_officer" | "document_reviewer" | "finance_officer" | "auditor"`.

Browser clients cannot create or modify staff profiles. The Firestore rules intentionally deny writes to `users`; do not change this to allow self-service role assignment.

## Application submission architecture

The browser calls `submitApplication` in `functions/src/index.ts`. The function validates the selected service and form answers, generates the application reference on the server, creates the application and writes an initial `applicationEvents` record in one transaction. Firestore rules deny direct public creation. The function uses Firebase Admin SDK and requires App Check.

The callable currently checks common applicant fields (`businessName`, `contactName`, `email`, `phone`) and basic value constraints. Add service-specific server-side validation before production launch; browser HTML validation is not a security boundary.

## Cloudinary

Do not put a Cloudinary API secret in any `VITE_` variable. The eventual implementation must issue short-lived signed upload parameters from a trusted backend, store private documents, validate file type and size server-side, and authorise downloads per application and staff role. The secure document upload/review workflow is implemented in the staged application; validate the Cloudinary credentials, signed-upload endpoint, access controls and authenticated delivery behaviour in staging before production.

## Regulatory content governance

Service descriptions and checklists are preliminary intake guidance. Government fees, eligibility, statutory forms, processing times, filing pathways and agent requirements must be verified against official authority sources before being presented as current. Store a source URL and last-verified date for each published requirement when the configurable catalogue is implemented. Never guarantee approval or processing time.

ONE UNIVERSAL MARKETS is an independent private service provider. It must not imply government affiliation, endorsement or automatic authority to act as a regulator-appointed agent.

## Deployment

Frontend hosting is configured for Netlify (`netlify.toml`). Firebase deployment config includes Firestore rules and Functions. Use `docs/PHASE-15-DEPLOYMENT-RUNBOOK.md` for the Windows-first staging and release procedure. Before deployment:

- Install dependencies and run frontend and Functions production builds.
- Configure Firebase environment and App Check.
- Deploy and test Firestore rules with the Firebase Emulator Suite.
- Deploy Functions and verify callable/App Check behaviour.
- Configure monitoring, backups, retention and incident response.
- Complete Nigeria Data Protection Act/privacy review and Nigerian legal review of authorisation and electronic-signature instruments.
- Complete security testing, abuse/rate-limit review and recovery testing.

## Current implementation checklist

See `IMPLEMENTATION_STATUS.md` for phase-by-phase status and remaining work.


## Phase 2 additions

- Staff application queue with search and status filtering.
- Application review panel with submitted form details.
- Server-side status changes, assignment field and audit events through `updateApplication`.
- Public client tracking using an application reference plus a one-time private tracking key. The raw key is returned only at submission and its SHA-256 digest is stored.
- Client-facing timeline descriptions are separated from staff-only notes.
- Direct Firestore application updates are disabled; mutations must pass through callable functions.
- Firestore index definition for application event timelines.

Before deployment, run `npm install`, `npm run build:all`, configure Firebase App Check, deploy Firestore rules/indexes and Cloud Functions, and test with Firebase emulators and authorised staff accounts. The assignee field currently accepts an identifier as text; staff-directory validation is a later phase.


## Phase 3 — Client workspace and secure document intake

The client portal is available at `/portal`. Clients can create an account, verify their email, sign in and see applications submitted using the same email address. Client application access is provided by callable Cloud Functions and does not grant direct Firestore access.

### Cloudinary configuration
The frontend does not receive the Cloudinary API secret. Configure these parameters for Cloud Functions:
- `CLOUDINARY_CLOUD_NAME`
- `CLOUDINARY_API_KEY`
- Secret Manager secret `CLOUDINARY_API_SECRET` (create with `firebase functions:secrets:set CLOUDINARY_API_SECRET`)

The upload callable signs a narrowly scoped upload for the client's own application. Assets are uploaded with Cloudinary delivery type `authenticated`; the completion callable verifies the asset through Cloudinary's Admin API before writing metadata and audit events. Allowed files: PDF, JPG/JPEG and PNG, up to 10 MB. A per-account daily upload signature limit is enforced.

Enable Email/Password authentication and email verification in Firebase Authentication. App Check must be configured for callable functions. Deploy indexes and rules before testing the client dashboard.

See `IMPLEMENTATION_STATUS.md` for implemented scope, setup requirements and deferred work.


## Phase 4 — staff document review

The Registration Desk now includes a document review queue. Authorised staff can approve a document, reject it, request a replacement, or return it to pending review. Rejection and replacement decisions require a note. Each decision is written to the application timeline and audit log, and the client dashboard displays the resulting status and staff note.

Private documents remain Cloudinary `authenticated` assets. Staff obtain a five-minute private download URL through a callable Cloud Function; no Cloudinary secret or permanent asset URL is exposed to the browser. Auditor and Finance Officer roles are read-only for review decisions.

Install the added server dependency before building Functions: `npm --prefix functions install`.


## Phase 5 — filing authority controls
The portal now supports Level 1 administrative assistance, Level 2 regulatory agent appointment and Level 3 transaction-specific Special Power of Attorney authority records. Clients upload the signed instrument as `authority_instrument`, then submit a scoped authority request. Staff must approve the linked instrument document and complete the relevant appointment/SPA and agent-eligibility checks before a request can be marked verified. A server-side callable can assess whether a current verified authority covers a particular service scope. This is not a legal-document generator or e-signature product; service-specific rules must be checked with the relevant regulator and legal counsel.


### Build validation note
Syntax and authority-rule unit checks have been run. The full frontend/Functions production build still needs to be run after `npm install` and `npm --prefix functions install`; dependencies were unavailable in the build environment used to package this phase.


## Phase 6 additions
The client portal now supports timestamped typed-name consent records and notification preferences. Cloud Functions can deliver event notifications through SendGrid and Meta WhatsApp Cloud API, and a daily scheduled task emits reminders for authorities approaching expiry and applications waiting on client action. Configure the secrets and parameters in `functions/.env.example` and Firebase Secret Manager before deploying. WhatsApp delivery requires an approved Meta template with two body variables (application reference and update message). Electronic consent is an auditable record only; it does not replace a regulator-required or legally formalised instrument.


## Phase 7 — invoicing and Paystack payments

The Finance Desk is available at `/finance`. Staff with an active finance-authorised role can create invoices against applications using separately categorised government fees, ONE UME professional fees, third-party charges, other expenses and taxes. Amounts are calculated and stored in kobo by the server; no statutory or professional fee is pre-filled as a claimed official amount.

Clients with verified accounts can see invoices in `/portal` and pay the outstanding balance through Paystack-hosted checkout. Configure `PAYSTACK_SECRET_KEY` in Firebase Secret Manager and `PAYSTACK_CALLBACK_URL` in the Functions environment. Set the Paystack webhook URL to the deployed `paystackWebhook` function. The webhook verifies the Paystack signature and independently verifies the transaction before recording a payment; the browser redirect alone never marks an invoice paid.

Finance staff can reconcile a Paystack reference, submit refund requests and synchronise provider refund statuses. Phase 8 adds expense recording, date-filtered operational reports, CSV export, browser-printable invoice/receipt layouts and Paystack settlement transaction matching. These remain operational management tools rather than a full double-entry accounting ledger. Do not deploy live payment collection until test-mode webhook and reconciliation tests pass.

## Finance configuration (Phases 7–8)

- Set `PAYSTACK_SECRET_KEY` using Firebase Secret Manager. Never expose it through a `VITE_` frontend variable.
- Set `PAYSTACK_CALLBACK_URL` to the deployed client portal URL. Configure the Paystack webhook to the deployed `paystackWebhook` function and enable successful-charge events.
- Finance staff roles are `super_admin`, `desk_manager`, `finance_officer` and `auditor`; only super administrators, desk managers and finance officers can create invoices/expenses or request/synchronise refunds.
- The finance report is an operational cash summary, not double-entry accounting. Paystack settlement transaction matching must still be checked against the actual bank statement.
- Invoice and receipt print layouts use the browser's Print / Save as PDF dialog.

## Production validation checklist

- Install dependencies and run `npm run build:all`.
- Deploy Firestore rules, indexes and Functions to a staging Firebase project; test role restrictions and ownership checks.
- Test Cloudinary private upload/review/download, notification provider delivery and scheduled jobs.
- Test Paystack test-mode invoice payments, duplicate webhooks, refunds, settlement list and transaction reconciliation.
- Validate bank payout credits against bank statements; review financial controls, tax treatment and statutory invoice requirements with an accountant.
- Complete Nigerian legal/regulatory review, privacy review, security testing, backup/restore drills and monitoring before production.

## Phase 9 — staff administration and organisational controls

The Registration Desk now includes a staff administration panel for super administrators and desk managers. Super administrators can provision Firebase Authentication accounts, assign a role and department, set job title, change staff access status, and review the latest administrative audit records. New accounts are created with a random temporary password and the portal returns a Firebase password-reset link for secure delivery to the staff member. The link is shown once in the administrator's session; share it through a private channel and do not publish it in tickets or group chats.

Roles: `super_admin`, `desk_manager`, `registration_officer`, `document_reviewer`, `finance_officer`, `auditor`. Departments: Management, Registration, Document Review, Finance, Compliance, Client Services and Operations. Desk managers can view the staff directory and workload counts but cannot create accounts or change permissions. Only super administrators can provision staff or change roles and active status. At least one active super administrator must remain.

Application allocation now resolves the selected active staff member to a Firebase UID server-side and stores the assignee UID and email. The staff directory shows a recent workload count calculated from the latest 1,000 applications; it is an operational workload indicator, not a performance rating. Role checks remain enforced in callable Functions, not just in the browser.

### First super administrator bootstrap
If no super administrator exists yet, create the initial staff identity in Firebase Authentication, then create `users/{AUTH_UID}` in Firestore using the exact Authentication UID. Set `email`, `displayName`, `role: "super_admin"`, `department: "Management"`, `jobTitle`, `active: true`, and `createdAt` / `updatedAt` timestamps. Restrict this bootstrap operation to a trusted project owner using Firebase Console or a secure Admin SDK environment. Do not create a public bootstrap endpoint or put service-account credentials in the frontend.

### Phase 9 limitations
- The administrative audit panel displays the latest 100 audit records; deeper audit export/search is future work.
- Workload counts are based on the latest 1,000 applications and should not be treated as a complete historical staff KPI.
- Service catalogue content remains maintained in the source catalogue; in-app service activation, fee-template and content editing controls are deferred.
- Staff account provisioning returns a password-reset link rather than sending an invitation email. A verified email delivery workflow is a later enhancement.
- Run full frontend and Functions builds, then test account provisioning, role changes, deactivation, last-super-admin protection and application allocation in a staging Firebase project before production.


## Phase 10 — Regulatory filing operations

The `/filings` staff workspace manages internal regulatory filing records linked to client applications. It records the regulator and filing type, external regulator reference, lifecycle stage, next action date, regulatory queries/objections and response notes, plus certificate number, issue date and expiry date. Client-facing filing summaries appear in the Client Portal.

Filing mutations are callable Cloud Functions and are restricted to `super_admin`, `desk_manager`, and `registration_officer`. Direct Firestore access to regulatory filing, event and query collections is denied. This is an internal workflow tracker: it does not connect to regulator systems or perform statutory submissions. Verify all regulator-specific requirements and certificate details with the relevant authority.

## Phase 11 — CRM workspace

The staff CRM is available at `/crm`. It provides an email-matched client directory, editable client profiles, lead pipeline, interaction history and follow-up task queue. CRM access is restricted to `super_admin`, `desk_manager` and `registration_officer` roles. All CRM reads and writes use role-checked callable Functions; direct browser access to CRM collections is denied by Firestore rules.

Deploy the updated Firestore indexes and rules with the rest of the Firebase project. The CRM workspace uses bounded retrieval limits and displays a warning when the current client/lead view reaches those limits. Interactions are recorded internally; they do not themselves send email or WhatsApp messages.


## Phase 12 — Operations Work Queue
Open `/tasks` and sign in with an active staff account. Super Admins and Desk Managers can create tasks, assign them to active staff, choose department/priority and set deadlines. Registration Officers can update tasks assigned to their own account. Task records are accessed through role-checked callable Functions; direct Firestore access is denied. This phase does not yet auto-create tasks from new applications or send deadline notifications.

## Phase 13 additions

The `/operations` staff page provides cross-module operational snapshots, task workload summaries and bounded global search. The Work Queue now supports manager assignment of system-generated tasks. New applications, regulatory queries and document replacement/rejection decisions generate follow-up tasks automatically. All task mutations remain server-side and audited. See `IMPLEMENTATION_STATUS.md` for retrieval limits, unassigned-task handling and deployment/testing caveats.


## Phase 14 — staff notifications and deadline automation

The Work Queue now includes an opt-in staff email reminder preference. Active staff can enable or disable daily deadline reminders from `/tasks`. At 09:00 Africa/Lagos time, a scheduled Cloud Function checks the latest 500 active operations tasks and queues at most one reminder per task per calendar day when the task is due or overdue. Completed and cancelled tasks are excluded.

Queued reminders are delivered through SendGrid using the existing `SENDGRID_API_KEY` secret and `SENDGRID_FROM_EMAIL` parameter. Delivery outcomes are recorded in `operationsTaskReminders` and `notificationDeliveries`. Staff must have a valid email address and explicitly enable the preference. No staff WhatsApp messages are sent by this workflow. Direct client access to reminder and system-job collections is denied by Firestore rules.

Before deployment, configure the SendGrid secret and sender parameter, deploy Functions and Firestore rules, verify the sender domain with SendGrid, and test the scheduled and event-triggered functions in a staging Firebase project. Scheduled execution depends on the Firebase/Google Cloud scheduler and billing prerequisites. The scheduler scans at most 500 newest tasks per run; older tasks beyond that bound are not checked.

## Phase 15 — deployment readiness and quality assurance

- Added a local/deployment preflight script that validates Firebase configuration, package manifests, runtime version, environment-template hygiene and key Firestore rule declarations.
- Added a lightweight Node test suite for deployment configuration, frontend secret hygiene, protected collection declarations and release documentation.
- Added Windows PowerShell setup, staging deployment, provider-secret setup, emulator/staging QA, production go/no-go and rollback instructions in `docs/PHASE-15-DEPLOYMENT-RUNBOOK.md`.
- Added npm scripts: `npm run preflight`, `npm run preflight:deploy`, `npm test`, and a preflight-gated `npm run build:all` / `npm run deploy`.
- Declared Node.js 20+ as the frontend development/build requirement to align with the Cloud Functions runtime.

Phase 15 is deployment preparation, not a production certification. The preflight performs static checks only; it cannot prove Firebase IAM, Secret Manager contents, provider account ownership, App Check enforcement, Firestore rule semantics, live payments, notification delivery or recovery readiness. Complete the staging checklist and obtain legal/privacy review before production use.


## Phase 16 — staging security tests and controlled deployment

- Added Firebase Emulator Suite configuration for Auth, Firestore and Functions local ports.
- Added Firestore Rules Unit Testing coverage for unauthenticated access, callable-only application creation, protected task collections, audit-log role restrictions, inactive staff and default-deny behaviour.
- Added a staging alias template (`.firebaserc.example`) and a preflight guard that rejects missing/placeholder staging project IDs and mismatches between the staging alias and frontend Firebase project ID.
- Added `npm run test:rules`, `npm run preflight:staging` and `npm run deploy:staging`. The deployment command explicitly targets the `staging` alias and deploys rules, indexes and Functions only.
- Added the Windows-first Phase 16 staging and integration test runbook.

See `docs/PHASE-16-STAGING-TEST-RUNBOOK.md`. The emulator suite requires Java, Firebase CLI and installed npm dependencies. No live project was selected or deployed as part of this package.
