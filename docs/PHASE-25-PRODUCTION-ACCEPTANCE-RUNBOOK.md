# Phase 25 — Production Deployment and Acceptance Runbook

This runbook covers final build verification, staging acceptance on Firebase project `ubrrd-362d9`, production deployment, custom domain & HTTPS setup, staff onboarding, client launch verification, and rollback.

## 1. Pre-Deployment Verification
1. Run full build and unit tests:
   ```powershell
   npm --prefix "one-ume-regulatory-portal-phase16" run build:all
   npm --prefix "one-ume-regulatory-portal-phase16" test
   ```
2. Verify `.env` contains valid Firebase Web App values for `ubrrd-362d9`, including `VITE_FIREBASE_APPCHECK_SITE_KEY` (reCAPTCHA v3 site key).
3. Verify `functions/.env` and Firebase Secret Manager contain live or staging values for:
   - `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET`
   - `PAYSTACK_SECRET_KEY`, `PAYSTACK_CALLBACK_URL`
   - `SENDGRID_API_KEY`, `SENDGRID_FROM_EMAIL`
   - `META_WHATSAPP_TOKEN`, `META_PHONE_NUMBER_ID`
   - `SMS_API_KEY` (Termii / Twilio / Webhook)

## 2. Staging Deployment & Acceptance (`ubrrd-362d9`)
1. Deploy Firestore rules, indexes, and Cloud Functions to staging:
   ```powershell
   npm --prefix "one-ume-regulatory-portal-phase16" run deploy:staging
   ```
2. Deploy frontend to Netlify (or Firebase Hosting) using `netlify.toml` (includes `X-Frame-Options`, `X-Content-Type-Options`, `Referrer-Policy`, and `Permissions-Policy` headers).
3. Run live smoke tests in staging:
   - Client registration, login, and multi-business profile creation.
   - Dynamic application submission, Cloudinary document upload, and Universal Signature Pad execution.
   - Paystack payment initiation, webhook reconciliation, and receipt generation.
   - Email, WhatsApp, and SMS notification delivery + retry worker.
   - Open `/security-qa` as `super_admin`, review the **Phase 25 · Production Launch Readiness & Acceptance Gate**, and record staging acceptance.

## 3. Custom Domain, HTTPS & Staff Onboarding
1. Configure custom domain and enforce HTTPS/TLS in Netlify DNS / Hosting settings.
2. Provision production staff accounts (`super_admin`, `auditor`, `ops_manager`, `ops_officer`, `finance_officer`) in Firebase Auth and `staffProfiles` / `users` collections.
3. Verify external IP/regulatory agents in `/agents` and confirm service catalogue official-source verification in `/catalog`.
4. Confirm all public and client pages retain the independent private service provider notice (never implying government affiliation or guaranteed regulatory approval).

## 4. Production Launch & Rollback
1. Record final production launch acceptance in `/security-qa` (`recordLaunchAcceptance`).
2. Monitor Cloud Functions logs, Paystack webhook delivery, and notification retry queues during the first 24 hours.
3. **Rollback**: If a critical defect is detected, revert the Netlify deployment to the previous immutable deploy and re-deploy the prior tagged Cloud Functions / `firestore.rules` release.
