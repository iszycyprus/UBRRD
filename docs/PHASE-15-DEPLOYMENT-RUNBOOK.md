# ONE UME — Phase 15 Deployment & QA Runbook

This runbook prepares the portal for a controlled staging deployment. It does not certify the system as production-ready. Use a dedicated non-production Firebase project first.

## 1. Windows prerequisites

- Install Node.js 20 LTS and npm.
- Install the Firebase CLI: `npm install -g firebase-tools`.
- Sign in: `firebase login`.
- Open PowerShell in the extracted project directory.

Check versions:

```powershell
node --version
npm --version
firebase --version
```

## 2. Configure the web application

```powershell
Copy-Item .env.example .env
notepad .env
```

Fill in the Firebase Web App values and App Check site key. Keep `.env` out of source control. Never put Cloudinary API secrets, Paystack secret keys, SendGrid API keys, or Meta access tokens in any `VITE_` variable; Vite values are delivered to the browser.

## 3. Select a staging Firebase project

```powershell
firebase projects:list
firebase use --add
```

Select the staging project and give it a clear alias such as `staging`. Confirm the active project before every deploy:

```powershell
firebase use
```

## 4. Configure Functions parameters and secrets

Copy `functions/.env.example` to the project-specific Functions environment file expected by the Firebase CLI, for example `functions/.env.<PROJECT_ID>`, then populate non-secret parameters. Keep the file out of source control.

Set secrets through Secret Manager (never commit their values):

```powershell
firebase functions:secrets:set CLOUDINARY_API_SECRET
firebase functions:secrets:set PAYSTACK_SECRET_KEY
firebase functions:secrets:set SENDGRID_API_KEY
firebase functions:secrets:set META_WHATSAPP_TOKEN
```

Only configure providers that have been approved and are actually used. Verify Cloudinary upload restrictions, SendGrid sender/domain authentication, Meta WhatsApp template approval and Paystack webhook settings independently. Secret provisioning and provider ownership cannot be verified by the local preflight script.

## 5. Install and run local checks

```powershell
npm install
npm --prefix functions install
npm run preflight
npm test
npm run build
npm --prefix functions run build
```

Resolve every error before continuing. Review warnings manually. A successful local build does not prove deployed callable permissions, provider delivery, billing, or App Check enforcement.

## 6. Emulator and staging tests

Before production, use Firebase Emulator Suite or a dedicated staging project to verify:

- Public application submission with valid App Check; invalid or missing App Check is rejected.
- Client can access only their own applications and documents.
- Each staff role can perform only its permitted actions; inactive staff are denied.
- Browser clients cannot directly read/write staff, finance, CRM, filing, audit, task or reminder collections.
- Task generation is idempotent and generated tasks have correct application/query/document links.
- Reminder opt-in/out, due-today and overdue boundaries work in `Africa/Lagos`; no email is sent when provider configuration is absent.
- Paystack signature verification rejects invalid signatures and duplicate webhook deliveries do not duplicate payments.
- Cloudinary signatures expire and document downloads require an authorised client/staff identity.
- Backup restoration and staff-account recovery procedures work.

Use test payment credentials and provider test/sandbox facilities where available. Do not use real client identity documents in test environments.

## 7. Deploy to staging

```powershell
npm run preflight:deploy
npm run build:all
firebase deploy --only firestore:rules,firestore:indexes,functions
```

Deploy frontend hosting separately according to the chosen host (Netlify is configured in `netlify.toml`). Confirm the frontend points to the same Firebase project as the deployed Functions. Verify callable region `europe-west1`, App Check enforcement, Cloud Scheduler availability and required billing.

## 8. Production go/no-go checklist

- [ ] Independent Nigerian legal review of service terms, filing-authority instruments, consent and electronic signatures.
- [ ] NDPA privacy notice, lawful basis, retention schedule, data-subject request process and processor agreements reviewed.
- [ ] Official regulator requirements, statutory fees and service descriptions verified with source URL and last-verified date.
- [ ] Role matrix and Firestore rules tested using emulator security tests, not only text inspection.
- [ ] App Check enforced and abuse/rate limits tested.
- [ ] Payment, refund, reconciliation and invoice flows reconciled against provider/bank records.
- [ ] Provider sender identities/templates approved; notification consent and opt-out behaviour tested.
- [ ] Firestore backup/export schedule, restoration drill, monitoring alerts and incident response owner documented.
- [ ] Staging acceptance signed off by business owner and operational staff.
- [ ] Production secrets set in the production project; staging credentials are not reused.

## 9. Rollback and incident response

Keep the previous frontend deployment and record the deployed Functions versions before release. For an incident, pause affected scheduled/provider workflows, preserve audit and provider logs, rotate exposed credentials, restore from a verified backup if needed, and communicate with affected users through an approved channel. Do not delete audit records to hide an incident.

## Important scope boundary

ONE UNIVERSAL MARKETS is an independent private service provider, not a government agency or regulator. The portal coordinates administrative assistance and authorised client work; it does not establish automatic authority to represent a client or directly submit/approve a filing through CAC, NAFDAC, SON or another regulator unless a separate verified integration and legal authorisation exist.
