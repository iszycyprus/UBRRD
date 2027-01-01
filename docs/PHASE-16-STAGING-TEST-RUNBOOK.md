# ONE UME — Phase 16 Staging & Integration Test Runbook

Phase 16 adds a repeatable Firestore Emulator security-rules test suite and an explicit staging-only deployment path. It does not deploy anything automatically and does not make a live Firebase project available.

## 1. Install prerequisites (Windows PowerShell)

- Node.js 20 LTS or later
- Java 21 (required by current Firebase Emulator releases)
- Firebase CLI: `npm install -g firebase-tools`
- Access to a dedicated Firebase **staging** project

Check versions:

```powershell
node --version
npm --version
java -version
firebase --version
```

## 2. Prepare the staging project alias

Copy the example alias file and replace the placeholder with the actual Firebase project ID for your non-production project:

```powershell
Copy-Item .firebaserc.example .firebaserc
notepad .firebaserc
firebase login
firebase projects:list
firebase use
```

The alias must be named `staging`. Do not use a production project ID for this alias. Keep `.firebaserc` local; it is ignored by Git.

## 3. Configure frontend and Functions

```powershell
Copy-Item .env.example .env
Copy-Item functions/.env.example functions/.env.<STAGING_PROJECT_ID>
notepad .env
notepad functions/.env.<STAGING_PROJECT_ID>
```

Replace `<STAGING_PROJECT_ID>` with the exact project ID. Configure the Firebase Web App and reCAPTCHA v3 App Check site key in root `.env`. Configure all non-secret Functions string parameters in the project-specific Functions environment file: `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `SENDGRID_FROM_EMAIL`, `META_WHATSAPP_PHONE_NUMBER_ID` and `PAYSTACK_CALLBACK_URL`. If a provider is not being used yet, enter an approved staging/test value and keep the corresponding secret unset until the integration is enabled. Configure private API keys through Firebase Secret Manager as described in the Phase 15 runbook. The staging preflight checks these parameter values and refuses deployment if they are missing.

Never commit `.env`, `.firebaserc`, provider secrets, customer documents or production data.

## 4. Install dependencies and run static checks

```powershell
npm install
npm --prefix functions install
npm run preflight
npm test
npm run build
npm --prefix functions run build
```

Resolve all failures before continuing. The Node test suite is not a substitute for emulator or live integration testing.

## 5. Run Firestore security rules tests

```powershell
npm run test:rules
```

The Firebase CLI starts the Firestore emulator, runs the test suite against `firestore.rules`, and shuts down the emulator. The tests verify that unauthenticated access, direct application creation, direct operations-task access, inactive staff access and unclassified collections are denied; permitted staff and auditors receive only the intended read access.

These tests exercise Firestore rules only. They do not prove callable Function role checks, App Check enforcement, Cloudinary permissions, Paystack webhooks or notification delivery.

## 6. Deploy backend to staging only

Confirm that the `.firebaserc` `staging` alias and root `.env` `VITE_FIREBASE_PROJECT_ID` point to the same staging project. Then run:

```powershell
npm run preflight:staging
npm run deploy:staging
```

The deployment script explicitly targets the `staging` alias and deploys Firestore rules, indexes and Cloud Functions. It does not deploy frontend hosting. Confirm the Firebase CLI output names the intended staging project before approving deployment.

## 7. Manual integration acceptance

Using test accounts and synthetic data, verify:

- Public submission is accepted with valid App Check and rejected when App Check is invalid/missing.
- The application record and deterministic intake task are created together.
- Each staff role is permitted/denied correctly by callable Functions; inactive users are rejected.
- Client tracking and portal reads expose only the matching client's records.
- Document upload, replacement, approval and secure download work with test files.
- Filing authority expiry/revocation and filing-query task generation behave correctly.
- Invoice totals, Paystack test transactions, webhook signatures, duplicate webhook handling, refunds and settlement reconciliation are correct.
- SendGrid and WhatsApp sandbox/test sends use approved sender identities/templates and respect consent/opt-out.
- Scheduler reminders run at the expected Africa/Lagos time and do not duplicate sends.
- Firestore indexes deploy without errors and all UI pages load against staging.

Record test date, project ID, tester, evidence, failures and sign-off. Do not use real customer identity documents or live payment credentials in staging.

## 8. Production promotion gate

Do not change the staging alias to production as a shortcut. Production needs a separately reviewed release plan, legal/NDPA sign-off, production secrets, backups and restoration test, monitoring, incident response ownership, and a verified rollback path. ONE UME remains an independent private service provider, not a regulator or government agency.
