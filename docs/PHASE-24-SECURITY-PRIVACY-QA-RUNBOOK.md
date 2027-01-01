# Phase 24 — Security, NDPA Privacy, Backup & Production QA Runbook

## 1. Scope & Safeguard Principles
- **Independent Service Provider Safeguard**: ONE UNIVERSAL MARKETS is an independent private business service provider, never a government agency or regulator. No public copy, form, PDF or automated message may imply government affiliation or guarantee regulatory approval/timelines.
- **No Unverified Live-Readiness Claims**: Code-level controls below must be accompanied by executed emulator/staging checks, legal counsel sign-off and live secret configuration before production launch.

## 2. Firebase App Check & Endpoint Rate Limiting
- All `onCall` Cloud Functions enforce `enforceAppCheck: true` in `functions/src/index.ts`.
- Ensure `VITE_FIREBASE_APPCHECK_SITE_KEY` is configured in `.env` with a valid reCAPTCHA v3 site key registered in Firebase App Check for project `ubrrd-362d9`.
- Server-side rate limiting is enforced via `endpointRateLimits` and `submissionLimits`:
  - `submitApplication`: 5 req / 60 min (IP)
  - `trackApplication`: 20 req / 15 min (IP)
  - `verifyDocumentHash`: 30 req / 15 min (IP)
  - `requestIpSearch`: 15 req / 60 min (UID)
  - `sendApplicationMessage`: 40 req / 60 min (UID)
  - `signExecutionInstrument`: 15 req / 60 min (UID)
  - `initializeInvoicePayment`: 20 req / 60 min (UID)
  - `submitPrivacyRequest`: 5 req / 24 hours (UID)

## 3. Nigeria Data Protection Act (NDPA) Privacy & Retention Controls
- **Client Rights (`/portal`)**: Verified clients can download their full JSON personal data export (`exportClientPersonalData`) and submit NDPA data-subject requests (`submitPrivacyRequest`: export confirmation, rectification, erasure/anonymisation, consent withdrawal, processing restriction).
- **Statutory Retention Guard (`assessDeletionEligibility`)**:
  - Personal/business profiles (`clientProfiles`, `businessProfiles`): 3-year retention; anonymised/deactivated when no active applications or unpaid invoices remain.
  - Applications, regulatory filings & executed legal instruments: 6-year statutory retention.
  - Financial records (`invoices`, `payments`, `expenses`, `refundRequests`): 6-year immutable tax/accounting retention.
  - Security & signing evidence (`auditLogs`, `signingEvidence`): 7-year immutable non-repudiation retention.
- **Admin Processing (`/security-qa`)**: Only `super_admin` can process privacy requests (`processPrivacyRequest`) and trigger profile anonymisation; `auditor` has read-only oversight.

## 4. Firestore Rules & Role-by-Role Security Testing
- Run full Firestore security rules suite against the local emulator before every staging or production deploy:
  ```powershell
  npm run test:rules
  ```
- Verify all 6 staff roles (`super_admin`, `desk_manager`, `registration_officer`, `document_reviewer`, `finance_officer`, `auditor`) and verified vs. unverified client accounts in staging.

## 5. Backup, Restore Drill & Monitoring
1. **Enable Scheduled Firestore Backups** (Google Cloud CLI outside sandbox):
   ```powershell
   gcloud firestore backups schedules create --database="(default)" --recurrence=daily --retention=30d --project=ubrrd-362d9
   ```
2. **Execute Restore Drill**: Restore the latest Firestore backup into a temporary verification database or staging project, verify document counts across `applications`, `invoices`, `executionInstruments`, and `auditLogs`, and log the drill result in `/security-qa` (`recordSecurityQaDrill`).
3. **Monitoring & Alerting**: Configure Cloud Monitoring alerts in `ubrrd-362d9` for Cloud Functions `5xx` errors, `paystackWebhook` signature failures, `retryFailedNotifications` `exhausted` deliveries, and App Check rejected-request spikes.
4. **Legal & Regulatory Sign-Off**: Obtain Nigerian legal counsel review for e-signature / POA instruments and verify live CAC, NAFDAC, SON, SCUML, and IPO Nigeria fee/portal guidelines prior to Phase 25 launch.
