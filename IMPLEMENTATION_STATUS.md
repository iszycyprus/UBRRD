# ONE UNIVERSAL MARKETS — Implementation Status

## Phase 3 — Client workspace and secure document intake

### Implemented in this package
- Client portal route at `/portal`.
- Firebase email/password client account creation and sign-in.
- Verification email workflow; callable client operations require a verified email.
- Client dashboard retrieves applications by the verified account email, not a browser-supplied application ID alone.
- Application list, current status and client-visible progress timeline.
- Document upload UI for PDF, JPG and PNG, limited to 10 MB.
- Callable Cloudinary signature issuance; API secret remains in Cloud Functions Secret Manager.
- Cloudinary uploads use `type=authenticated`, not public delivery.
- Server-side Cloudinary Admin API verification before document metadata is accepted.
- Document metadata stored in Firestore; raw private asset identifiers are not returned to clients.
- Upload event and audit record created server-side.
- Per-account daily upload signature limit.
- Firestore composite indexes and staff-only document metadata reads.

### Important setup before runtime testing
1. Enable Email/Password in Firebase Authentication.
2. Configure Firebase web app values in the root `.env`.
3. Configure Firebase App Check and set `VITE_FIREBASE_APPCHECK_SITE_KEY`.
4. In the `functions` environment, configure `CLOUDINARY_CLOUD_NAME` and `CLOUDINARY_API_KEY` using Firebase Functions parameter configuration.
5. Set the secret with `firebase functions:secrets:set CLOUDINARY_API_SECRET`.
6. Deploy Firestore rules/indexes and Cloud Functions.
7. Test with a verified client email that exactly matches the email used on an application.

### Not yet implemented
- Staff-side document review/approval/rejection interface.
- Secure authenticated document download endpoint and short-lived download links.
- Client profile editing and multi-business profiles.
- Email/WhatsApp notification delivery.
- Full production build and live Firebase/Cloudinary integration test (requires dependency installation and project credentials).

### Security notes
- Client application records and document metadata are retrieved through callable functions.
- Firestore direct client reads of applications remain staff-only.
- Client uploads require verified Firebase email, ownership by matching application email, allowed MIME type, size and category.
- Cloudinary API secret is never included in frontend code.
- Cloudinary assets are uploaded as authenticated assets; do not change the upload `type` to `upload` (public).
- A signature pad or upload alone does not establish legal authority or regulatory agent eligibility.


## Phase 4 — administrative document review and secure downloads

### Implemented in this package
- Staff document review queue embedded in the Registration Desk.
- Staff can inspect document metadata and issue a short-lived private download link for an authenticated Cloudinary asset. The link forces attachment download rather than claiming an in-app preview.
- Document decisions: approve, reject, request replacement, or return to pending review.
- Rejection and replacement requests require an explanatory note.
- Review decisions update document status, reviewer identity and timestamps.
- Every decision creates an application event and immutable audit-log entry.
- Client dashboard now displays document review status and staff feedback; public progress events notify the client of the outcome.
- Auditor and finance roles can inspect/download but cannot make document decisions.
- Cloudinary SDK is used server-side to generate a five-minute authenticated private-download URL; API secret remains in Functions Secret Manager.

### Deployment additions
- Install the new Cloud Functions dependency with `npm --prefix functions install` before building/deploying Functions.
- Ensure `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY` and `CLOUDINARY_API_SECRET` are configured as described in Phase 3.
- Deploy the updated Functions and frontend together. Existing Firestore rules already permit staff metadata reads and deny direct client writes.

### Remaining / production validation
- Verify the exact Cloudinary `private_download_url` behaviour against the target Cloudinary account and delivery configuration.
- Run a full Functions TypeScript build and frontend production build after dependencies are installed.
- Exercise approval/rejection/replacement and link expiry with real Firebase and Cloudinary test assets.
- Email/WhatsApp push notifications are not yet connected; client notifications currently appear in the authenticated dashboard and application timeline.
- PDF inline preview is delivered as a secure attachment download; a dedicated in-app PDF viewer can be added later.


## Phase 5 — universal filing-authority framework

### Implemented in this package
- Defined three authority levels: Level 1 administrative assistance only; Level 2 prescribed regulatory agent appointment; Level 3 transaction-specific Special Power of Attorney.
- Client portal authority request flow linked to a signed authority instrument uploaded under the dedicated `authority_instrument` document category.
- Authority request is scoped to one or more service IDs and tied to the owning application and verified client email.
- Staff verification queue with separate checks for appointment instrument, Special Power of Attorney and agent eligibility.
- Level 2 cannot be marked verified without appointment-instrument and agent-eligibility checks; Level 3 cannot be marked verified without the SPA check; agent eligibility is mandatory where acting through an agent.
- Authority activation requires the linked instrument document to have been approved by the document-review desk.
- Filing authority assessment callable checks current status, scope, expiry, level and required verification flags; Level 1 is never accepted for regulated filing.
- Authority decisions and filing-readiness assessments create application events and audit records.
- Optional expiry dates are recorded at staff verification and checked by the filing-readiness assessment; staff can also explicitly mark an authority expired or revoked.
- Firestore rules restrict direct authority-record writes and staff-only reads.

### Important limitations and legal safeguards
- This is an authority-record and verification workflow, not a legal document generator or e-signature service. The client must upload a properly executed instrument obtained through an appropriate legal process.
- The framework does not determine whether a particular regulator requires an appointment letter, Power of Attorney, personal appearance or direct client filing. Staff must confirm current rules for each service before activation.
- The authority assessment callable is a readiness gate for staff workflows; it does not itself submit filings to a regulator. Any future filing integration must call this gate server-side immediately before submission.
- Expiry/revocation is staff-managed; automated expiry notifications and scheduled status sweeps are not included.

### Production validation still required
- Install dependencies and run frontend and Functions production builds.
- Deploy Firestore rules, indexes and Functions to a Firebase test project.
- Test client ownership checks, instrument-document approval prerequisite, role restrictions, scope matching, expiry, revocation and Level 1/2/3 rules.
- Have Nigerian regulatory counsel or the relevant authority validate service-specific appointment and POA requirements before production use.


### Phase 5 validation performed
- TypeScript/TSX syntax transpilation passed for the frontend, Cloud Functions and authority helper.
- JSON parsing passed for package manifests, Firebase configuration and Firestore indexes.
- Authority helper checks passed for missing authority, Level 1 restriction, valid Level 2 scope, mismatched scope and expired authority.
- Full `npm run build:all` was attempted but cannot complete because project dependencies are not installed in this runtime (`react`, `firebase`, `vite` and related type declarations are unavailable). Install dependencies locally before deployment; this is not a successful production build.


## Phase 6 — electronic consent records and client notifications

### Implemented in this package
- Client portal form records a typed-name consent confirmation against a specific application and purpose.
- Consent records include the exact consent statement, version, server timestamp, authenticated client UID/email, signature method, hashed request IP and bounded user-agent metadata.
- Consent records are read back in the client application workspace and an application timeline event is created.
- Client notification preference callable stores explicit email and WhatsApp preferences; WhatsApp requires an international-format number and explicit opt-in.
- Firestore event trigger can deliver transactional email via SendGrid and WhatsApp template messages via Meta WhatsApp Cloud API.
- Delivery attempts record channel, destination hash, provider HTTP status and outcome; raw destinations are not stored in delivery logs.
- Daily scheduled reminder job creates idempotent timeline events for verified authorities expiring within seven days and client applications awaiting client action for at least three days. These events use the same notification delivery pipeline.
- WhatsApp sends use a configurable approved template name and language; clients can withdraw WhatsApp opt-in from the portal.

### Configuration
- Configure `SENDGRID_FROM_EMAIL` as a verified sender and set `SENDGRID_API_KEY` using Firebase Secret Manager.
- Configure `META_WHATSAPP_PHONE_NUMBER_ID`, `META_WHATSAPP_TEMPLATE` and `META_WHATSAPP_LANGUAGE`; set `META_WHATSAPP_TOKEN` using Firebase Secret Manager.
- The WhatsApp template must be approved in Meta and contain two body parameters: application reference and update message.
- Deploy updated Functions, Firestore indexes and frontend. Scheduled Functions require billing-enabled Firebase/Google Cloud project and appropriate scheduler permissions.

### Legal and operational limitations
- Typed-name confirmation is an auditable electronic consent record, not a guarantee of enforceability or a substitute for wet-ink, witnessed, notarised or regulator-prescribed signatures. Obtain legal review and retain any required signed instrument.
- The app must not treat a consent record as a Power of Attorney or filing-authority appointment. Phase 5 verification remains a separate prerequisite.
- Notification delivery depends on configured provider accounts, sender verification, WhatsApp opt-in and approved templates. A queued event is not proof of successful delivery; check `notificationDeliveries`.
- Reminder job currently covers expiring verified authorities and applications in `awaiting_client`; document-specific missing-document reminders and staff preference controls remain future enhancements.

### Validation still required
- Run frontend and Functions production builds after installing dependencies.
- Test SendGrid and Meta delivery in sandbox/test recipients; verify approved WhatsApp template parameter order.
- Test scheduled reminder execution, deduplication and timezone in a Firebase staging project.
- Review privacy notices, consent wording, retention periods and electronic-signature requirements with Nigerian counsel before production.


## Phase 7 — payment, invoicing and financial management

### Implemented in this package
- Finance Desk at `/finance`, restricted to active `super_admin`, `desk_manager`, `finance_officer` and `auditor` accounts.
- Invoice creation callable restricted to super administrators, desk managers and finance officers.
- Invoice line categories separately identify government registration fees, ONE UME professional fees, third-party professional charges, other expenses and taxes.
- Invoice amounts are stored in integer kobo; invoice totals and category breakdowns are calculated server-side.
- Client invoice list is returned only to a verified Firebase user whose email matches the application email on the invoice.
- Client payment initiation creates a server-side Paystack transaction for the exact outstanding balance and redirects to Paystack-hosted checkout.
- Paystack webhook validates `x-paystack-signature` using HMAC SHA-512, then independently verifies the transaction with Paystack before updating invoice/payment records.
- Webhook processing is idempotent by Paystack transaction reference; amount, currency, client email, invoice association and payment attempt amount are checked before applying payment.
- Client workspace displays invoice line items, totals, outstanding balance, payment status and confirmed payment references/receipt details.
- Finance Desk provides invoice register, outstanding/collected totals, Paystack transaction reconciliation and a server-side refund request workflow.
- Refund requests are submitted to Paystack only against a verified successful payment; the invoice is marked `refund_pending`, not falsely marked refunded.
- Firestore direct reads/writes for invoices, payments, payment attempts and refund requests are denied; access is through role-checked callable functions.
- Composite indexes added for client invoice lookup and payment receipt history.

### Configuration
- Set `PAYSTACK_SECRET_KEY` using Firebase Secret Manager: `firebase functions:secrets:set PAYSTACK_SECRET_KEY`.
- Configure `PAYSTACK_CALLBACK_URL` in the Functions environment as the absolute client portal URL (for example `https://your-domain/portal`).
- Configure the live or test Paystack key appropriate to the Firebase environment. Never place the secret key in a frontend `VITE_` variable.
- Deploy Functions, Firestore rules and indexes. Configure Paystack webhook URL to the deployed `paystackWebhook` HTTPS function endpoint and enable `charge.success` events.
- Run a test-mode transaction before enabling live payments. Confirm webhook delivery and payment records before relying on financial reports.

### Financial controls and limitations
- Browser checkout success/redirect is not treated as payment confirmation; only the signed webhook plus Paystack server verification updates the invoice.
- No government or ONE UME fees are pre-populated or assumed. Staff must enter current, approved amounts; the invoice separates fee categories for transparency.
- The current refund workflow submits a refund request and records `refund_pending`. Final provider refund settlement/status synchronisation and partial-refund accounting remain to be completed before production use. Do not treat a pending refund as a completed refund.
- Invoice data and payment receipt references are available in the portal; branded PDF invoice/receipt rendering and formal tax invoice numbering/compliance are future enhancements.
- Finance reports are operational summaries from recorded invoices and verified payments, not a full accounting ledger. Expenses, bank settlement matching, tax treatment and month-end close require a later accounting phase.

### Validation performed
- TypeScript/TSX transpilation passed for frontend and Cloud Functions source.
- JSON parsing passed for package manifests, Firebase configuration and Firestore indexes.
- Full `npm run build:all` was attempted but cannot complete in this runtime because React, Firebase, Vite and their type declarations are not installed. Install dependencies locally and run the full build before deployment.
- Live Paystack, Firebase and webhook tests have not been run; they require your own credentials and a Firebase staging project.


## Phase 8 — operational accounting, reports and payout reconciliation

### Implemented in this package
- Expense recording callable restricted to super administrators, desk managers and finance officers. Each expense records description, category, amount in kobo, date, vendor/payee, optional reference, creator and audit log.
- Finance report callable returns invoice totals, verified Paystack collections, outstanding balances, fee-category invoice breakdown, recorded expenses and refund status for a requested date range. Each dataset is capped (500 invoices, 500 payments, 500 expenses and 300 refunds); the response exposes a truncation flag.
- Finance Desk report filters by date, displays invoiced/collected/outstanding/expense/net recorded cash and fee breakdown KPIs, and exports invoices, payments, expenses and refunds to CSV.
- Browser print layouts for invoices and verified payment receipts support Print / Save as PDF without introducing a PDF-generation dependency. These are operational print documents, not tax-compliance certification.
- Paystack settlement list integration retrieves settlement summaries for the selected reporting period.
- Settlement reconciliation fetches up to 1,000 transactions for a selected Paystack settlement and matches each transaction reference and amount against local verified payment records. Match and mismatch details are saved to `settlementReconciliations` and audit logged.
- Refund status synchronisation retrieves pending refund records from Paystack and updates local status to processed, failed, processing or needs-attention with provider timestamps and audit entries.
- Firestore direct access to `expenses` and `settlementReconciliations` is explicitly denied; all operations use role-checked callable Functions.

### Operational and accounting boundaries
- Settlement matching compares Paystack's settlement transaction list with ONE UME's local successful-payment records. It does not prove the bank account was credited; finance staff must compare the settlement's effective payout with the actual bank statement.
- A settlement reconciliation is limited to the first 1,000 transactions. The response flags larger settlements as truncated; use a paginated follow-up workflow for high-volume periods before treating them as fully reconciled.
- `netCashKobo` is a management estimate: verified collections less recorded expenses and processed refunds. It excludes Paystack fees, taxes not separately recorded, cash/bank transfers outside this portal, accruals, and other ledger adjustments. It is not statutory profit or a full accounting ledger.
- Report datasets have fixed caps and should be filtered to shorter periods when the truncation flag is true.
- Expenses are currently recorded as operational expense entries; maker-checker approval, receipt attachment, chart of accounts, bank statement import, and month-end close remain future work.
- Invoice and receipt PDF output uses the browser print dialog. It is not yet a branded, digitally signed PDF or a certified tax invoice.
- Refund synchronisation is staff-triggered and checks up to 50 pending records per run. Configure Paystack refund webhooks or scheduled reconciliation for fully automated production operations.

### Configuration and deployment
- Existing `PAYSTACK_SECRET_KEY` Secret Manager configuration is reused for settlement and refund API calls. No Paystack secret is exposed to the browser.
- Ensure the Paystack account/key has access to the Settlement and Refund APIs. Test settlement listing, transaction matching and refund status synchronisation with test/live environment keys appropriate to the data being checked.
- Deploy Functions, Firestore rules and indexes after installing dependencies. No new composite Firestore index is required for the date-range queries added in this phase (they filter and order on the same timestamp field).

### Validation performed
- Frontend and Functions TypeScript syntax transpilation and project JSON validation were run after the changes.
- Security source scan confirms Paystack secret remains in Functions only; Firestore rules deny direct browser access to finance collections.
- ZIP integrity was checked after packaging.
- Full frontend/Functions type build and live Paystack/Firebase tests remain pending because dependencies and provider credentials are not installed/configured in this runtime.

### Phase 8 validation performed
- TypeScript syntax transpilation passed for `src/App.tsx` and `functions/src/index.ts` using the installed TypeScript compiler API.
- JSON parsing passed for frontend/Functions manifests, Firebase configuration and Firestore indexes.
- Frontend source scan found no `PAYSTACK_SECRET_KEY` reference.
- Full `tsc` builds were attempted but remain blocked because frontend and Functions dependencies/type declarations are not installed in this runtime. The errors are missing modules/types, so production type-checking is still unverified.
- No live Paystack settlement, refund, Firebase or bank-statement reconciliation test has been run. Configure credentials and test in staging before production.


## Phase 9 — staff administration and organisational control

### Implemented in this package
- Added super-administrator staff provisioning through Firebase Admin Authentication. The callable creates a disabled-from-user-password perspective random-password account, creates the matching staff profile, and returns a Firebase password-reset link for the administrator to share securely.
- Added supported role and department allowlists. Super administrators can update role, department, job title and active status; desk managers can view the directory and workload but cannot change access.
- Added protection against deactivating the current super administrator and against removing/deactivating the last active super administrator.
- Staff deactivation also disables the corresponding Firebase Authentication account; reactivation enables it.
- Added a server-side staff directory callable with safe profile fields and workload counts calculated from up to the latest 1,000 applications.
- Added an administrative audit view showing the latest 100 records to super administrators. Desk managers do not receive audit-log data.
- Application assignment now validates the target as an active staff account and stores its Firebase UID plus email. The UI uses staff-directory selections for super administrators and desk managers instead of arbitrary free-text assignment.
- Added staff administration UI in the Registration Desk, including staff creation, role/department/job-title editing, access activation/deactivation, workload visibility and audit history.

### Roles and departments
- Roles: `super_admin`, `desk_manager`, `registration_officer`, `document_reviewer`, `finance_officer`, `auditor`.
- Departments: Management, Registration, Document Review, Finance, Compliance, Client Services, Operations.
- Super administrators control account provisioning and permissions. Desk managers can view the staff directory and allocate applications but cannot change account permissions.

### Bootstrap and operational requirements
- The first active super administrator must be provisioned through a trusted Firebase Admin SDK / Firebase Console process. Create a Firebase Authentication user, then a `users/{uid}` Firestore profile with matching UID, `role: super_admin`, `active: true`, email, display name, department and timestamps. No public bootstrap endpoint is provided.
- Staff provisioning returns a Firebase password-reset link to the signed-in super administrator. Share it securely and do not expose it in public channels. An automatic invitation email is not included yet.
- Workload counts cover at most the latest 1,000 applications and are operational indicators, not formal performance evaluations.
- The service catalogue is still source-controlled. In-app service activation, fee-template and content management remain deferred.
- The audit interface is limited to the latest 100 records; audit search/export and retention controls remain future work.

### Validation performed
- TypeScript/TSX syntax transpilation passed for the updated frontend and Functions source.
- JSON configuration files remain valid and no new frontend secrets were introduced.
- Full TypeScript production builds and live Firebase Authentication/Firestore tests remain pending because project dependencies and Firebase credentials are not installed/configured in this packaging environment.


## Phase 10 — Regulatory operations and filing management

Implemented on top of Phase 9:
- Staff filing workspace creation linked to an existing client application.
- Regulator name, filing type, external regulator reference, next action date, and lifecycle stage tracking.
- Filing lifecycle stages: preparation, ready to submit, submitted, under examination, query received, response submitted, approved, rejected, certificate issued, renewal due, and closed.
- Regulatory query/objection register with response deadlines, response notes, and status transitions.
- Certificate register fields for certificate number, issue date, and expiry date; certificate issuance requires a number and issue date.
- Application timeline events for client-visible filing milestones and query updates.
- Client portal read-only summary of regulator, filing stage, external reference, and certificate metadata.
- Callable-function-only access to regulatory filing, event, and query collections; Firestore direct access denied.
- Staff permissions limited to Super Admin, Desk Manager, and Registration Officer for filing mutations.
- Audit records for filing creation, updates, query creation, and query status changes.

Validation performed: source-level TypeScript/TSX transpilation, JSON parsing, secret scan, and ZIP integrity. Full dependency-backed TypeScript build and live Firebase/Cloudinary/Paystack testing remain deployment tasks. Regulatory dates, eligibility, filing procedures, and certificate validity must be verified against the relevant authority; this workspace is not a regulator integration and does not submit filings directly to government systems.

## Phase 11 — client relationship management and business intelligence

### Implemented in this package
- Added a staff-only CRM workspace at `/crm` and a CRM navigation link.
- Added a central client directory. Existing applications are grouped by normalized contact email and enriched with saved CRM client profiles; the callable returns a bounded directory and flags when source limits are reached.
- Added editable client profiles with business name, contact, phone, industry, acquisition source, tags and internal notes.
- Added lead capture with contact details, service interest, source, notes, follow-up date and pipeline stages: new, contacted, qualified, proposal sent, converted and lost.
- Added lead-stage updates. Marking a lead converted creates or updates a client profile using the lead email.
- Added client interaction history for calls, email, WhatsApp, meetings and internal notes.
- Added dated follow-up tasks linked to a client interaction, open follow-up queue and completion status.
- Added CRM KPI cards for client count, active clients, open leads and overdue follow-ups.
- Added role-checked callable Functions for CRM reads and mutations. CRM access is restricted to super administrators, desk managers and registration officers; finance, auditor and document-review roles do not receive CRM contact data.
- Added audit events for client profile changes, lead creation and updates, interaction records and follow-up completion.
- Added Firestore rules denying direct browser reads and writes to CRM collections, plus composite indexes for follow-up and interaction queries.

### Data and operational boundaries
- Existing applications are grouped into CRM client records using the normalized email address supplied in the application. This is a practical matching key, not a verified legal identity or CAC entity identifier; staff should resolve shared/inaccurate emails before merging business records.
- CRM workspace queries are bounded (up to 500 applications/profiles and 300 leads/follow-ups per load). The interface shows a truncation notice; cursor-based pagination and advanced filtering remain future work.
- Client interactions are internal notes and activity records. This phase does not send email/WhatsApp messages; actual delivery remains in the Phase 6 notification workflows and requires configured provider credentials.
- Follow-up dates are task records visible in the CRM. Calendar integration, automatic staff reminders, lead assignment rules, conversion attribution and advanced cohort/revenue analytics remain future work.
- CRM records are operational customer-management data, not a substitute for a complete ERP or statutory accounting ledger.

### Validation performed
- TypeScript/TSX syntax transpilation passed for the updated frontend and Cloud Functions source using the globally available TypeScript compiler API.
- Frontend and Functions package manifests, Firebase configuration and Firestore index JSON parse successfully.
- Firestore rules explicitly deny direct client access to all CRM collections; access is mediated by callable Functions with server-side role checks.
- Full production type-check/build and live Firebase integration tests remain pending because dependencies and project credentials are not installed/configured in this runtime.


## Phase 12 — Workflow automation and management intelligence
- Added staff Work Queue at `/tasks` with staff authentication.
- Added manager-controlled task creation, department, priority, due date and active staff assignment.
- Added task lifecycle: open, in progress, completed and cancelled.
- Added overdue, due-today, open and completed-this-month operational KPIs.
- Added server-side role checks, active-staff validation and audit events.
- Registration Officers can update only tasks assigned to their own UID; Super Admins and Desk Managers create tasks.
- Task data is callable-function-only; direct Firestore access is denied.
- Deferred: automatic task creation from incoming applications/queries, scheduled email/WhatsApp escalations, richer staff productivity reports and task pagination.
- Validation: source syntax and JSON checks; production build/live Firebase tests require dependency installation and project credentials.

## Phase 13 — Operational integration and oversight

Implemented in this phase:
- New applications automatically create a deterministic intake/review task in the same Firestore transaction as the application record, preventing a task from being created without its application.
- Recording a regulatory query automatically creates a high-priority Compliance task with the query due date (or a default three-day target).
- Rejecting a document or requesting a replacement automatically creates/updates a deterministic Document Review follow-up task with the review instructions.
- Managers can assign or reassign generated tasks to active eligible staff from the Work Queue. Assignment is server-validated and audited.
- New Operations management page (`/operations`) provides bounded cross-module counts for applications, invoices, regulatory filings, CRM clients, tasks and overdue work.
- Staff workload reporting summarises task totals, completed tasks and overdue tasks by assignee.
- Global search callable and UI search applications, invoices, filings, CRM clients and leads across a bounded recent-record window.
- New callable endpoints enforce staff-role checks; operations task data remains inaccessible through direct Firestore client access.

Important limitations:
- The overview and global search are bounded snapshots, not complete historical reporting. The UI flags when a source collection reaches its retrieval cap; search returns at most 40 matches.
- Automatically generated tasks begin unassigned. A Super Admin or Desk Manager must allocate them in the Work Queue.
- Overdue-task email/WhatsApp escalation is not activated in this phase. No messages are sent without a configured, consent-aware notification workflow and verified provider credentials.
- Automatic task generation covers application intake, regulatory queries and rejected/replacement-requested documents. Other workflow triggers remain future work.
- Full dependency-backed TypeScript builds, live Firebase tests and external-provider integration tests have not been run in this environment. Deploy only after installing dependencies, configuring Firebase secrets/rules/indexes and testing in a staging project.


## Phase 14 — Notifications and deadline automation

Implemented:
- Added staff-controlled opt-in/opt-out for daily task deadline email reminders in the Work Queue.
- Added a daily 09:00 Africa/Lagos scheduled function that checks active tasks due today or overdue.
- Added idempotent per-task/per-day reminder queue records to prevent duplicate reminders on repeated scheduler execution.
- Added SendGrid delivery trigger using the existing server-side API key and sender configuration. Delivery status and provider response codes are recorded.
- Completed/cancelled tasks, inactive staff, unassigned tasks, invalid email addresses and staff who have not opted in are excluded.
- Added Firestore deny rules for `operationsTaskReminders` and `systemJobs`.

Operational limits and deployment requirements:
- The scheduler scans at most the 500 newest task records on each daily run; this is not a complete historical sweep when the collection exceeds that bound.
- This phase sends staff email only. It does not send staff WhatsApp messages or escalate to managers. Existing client notification preferences and delivery flow remain separate.
- Configure `SENDGRID_API_KEY` and `SENDGRID_FROM_EMAIL`, verify the sender identity, deploy the Cloud Functions and Firestore rules, and test in staging. Scheduled functions require the relevant Google Cloud Scheduler infrastructure and billing configuration.
- Failed provider sends are logged for review but are not automatically retried.
- Full TypeScript build, Firebase emulator tests, and live provider delivery tests have not been run in this environment.

## Phase 15 — deployment readiness and quality assurance

Implemented:
- Added a preflight utility for JSON/configuration references, Node runtime, required Firebase web environment values, frontend secret hygiene and selected sensitive Firestore collection rule declarations.
- Added Node's built-in test runner checks for Firebase config paths, frontend secret hygiene, sensitive collection rule declarations and required release documentation.
- Added Windows-first deployment runbook covering Node/Firebase CLI setup, staging project selection, Firebase parameter and Secret Manager configuration, local builds, emulator/staging test cases, deployment, production go/no-go and rollback.
- Added npm scripts for preflight, deploy preflight, tests, full frontend/Functions build and deployment; full build/deploy scripts are gated by preflight.
- Declared Node.js 20+ for local frontend development/build, aligned with the Functions runtime.

Validation performed in this phase:
- Node test suite and static preflight checks are run during packaging; see the release summary for exact results.
- JSON files and ZIP integrity are checked.
- No live Firebase project, emulator, external provider or production account was accessed. A green static preflight is not a security certification or proof that deployed rules and integrations behave correctly.

Still required before production:
- Install dependencies and complete full frontend and Functions builds.
- Run Firebase Emulator Suite security/rules and callable-function integration tests.
- Configure and verify App Check, IAM, Secret Manager, Cloud Scheduler/billing and external provider accounts in staging.
- Complete Nigerian legal and NDPA privacy review, official regulator-content verification, backup/restore drill, monitoring and incident-response sign-off.


## Phase 16 — staging security tests and controlled deployment

Implemented:
- Configured local Firebase Emulator Suite ports for Auth, Firestore and Functions.
- Added Firestore Rules Unit Testing suite covering anonymous access denial, callable-only application creation, direct task access denial, auditor-only audit log access, inactive staff denial and catch-all default denial.
- Added `.firebaserc.example` with a staging alias template and a preflight guard requiring a valid, non-placeholder staging project ID.
- Added a check that the frontend `VITE_FIREBASE_PROJECT_ID` matches the `.firebaserc` staging alias before staging deployment.
- Added npm scripts for emulator rules tests, staging preflight and staging-only backend deployment (rules, indexes and Functions; frontend hosting is intentionally excluded).
- Added Windows staging integration and acceptance runbook.

Validation performed for packaging:
- JSON manifests and Firebase emulator configuration parse successfully.
- Static preflight/test files are present and the staging deployment command explicitly targets the `staging` alias.
- Full emulator tests and dependency-backed frontend/Functions builds require `npm install`, `npm --prefix functions install`, Java and Firebase CLI on the user's Windows machine. They were not run in this packaging environment.
- No Firebase project was selected, no secrets were configured, and no remote deployment was attempted.

Remaining:
- Run the Phase 16 runbook on a dedicated staging Firebase project.
- Fix any emulator-discovered rule or callable permission defects before acceptance.
- Complete provider sandbox tests and legal/privacy/security sign-off before production.


## Phases 17–25 — Full PRD Completion & Production Acceptance

Implemented in codebase:
- **Phase 17 (Service Catalogue & Dynamic Application Engine)**: 18 configurable services with eligibility, official sources, verification status, separate fee structures, required documents, workflow stages, conditional intake fields, and `/catalog` admin.
- **Phase 18 (IPO Nigeria & Intellectual Property Desk)**: Nice Classification (Classes 1–45) assistant, trademark availability searches, trademark/patent/industrial design intake, renewals, and external IP agents (`/ip`).
- **Phase 19 (Universal Signature & Legal Document Execution)**: Universal Signature Pad, zero-dependency PDF 1.4 vector generator, SHA-256 body/evidence/PDF hashing, witness/countersignature/notarisation workflows (`/signing`).
- **Phase 20 (Complete Client Experience)**: Personal profile editor, multi-business profiles with intake prefill, client-staff messaging, quotations (accept/decline), outstanding requirements aggregator, and signed documents vault.
- **Phase 21 (Complete Administrative Management)**: `/agents` registry, workflow auto-assignment rules, paginated global search across 8 modules, CRM lead assignment/analytics/pagination, and SLA operational CSV reports.
- **Phase 22 (Regulatory Service Workflows)**: 13 service-specific workflows (CAC, NAFDAC, SMEDAN, SCUML, SON, SONCAP, NEPC, tax, ITF, NSITF, PenCom, copyright, IPO) with checklist steps and official-source verification gates (`/filings`).
- **Phase 23 (Notifications & Financial Integration Completion)**: Termii/Twilio/Webhook SMS, retry worker (`retryFailedNotifications`), invoice reminders, `/notifications` console, `convertQuotationToInvoice`, and `checkPaystackConnectivity`.
- **Phase 24 (Security, Privacy & Production QA)**: Endpoint rate limiting (`endpointRateLimits`), NDPA export/requests/anonymisation (`privacyRequests`), audit integrity SHA-256 digest, `/security-qa` console (`super_admin` & `auditor`), and `securityQaChecks` drills.
- **Phase 25 (Production Deployment & Acceptance)**: `getLaunchReadinessChecklist` and `recordLaunchAcceptance` callables, `launchAcceptances` deny-by-default rules, `vite.config.ts` manual chunking, `netlify.toml` security headers, and `docs/PHASE-25-PRODUCTION-ACCEPTANCE-RUNBOOK.md`.

Live acceptance still required before production launch:
- Populate `VITE_FIREBASE_APPCHECK_SITE_KEY` and live provider secrets (`Cloudinary`, `Paystack`, `SendGrid`, `Meta WhatsApp`, `SMS`) in `ubrrd-362d9` / Netlify.
- Run Firebase Emulator Suite rules tests (`npm run test:rules`) in an environment with Java + Firebase CLI.
- Execute live staging smoke tests, backup/restore drill, NDPA & Nigerian legal e-signature review, and record final launch acceptance in `/security-qa`.
