import { before, after, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  initializeTestEnvironment,
  assertSucceeds,
  assertFails,
} from '@firebase/rules-unit-testing';
import { doc, getDoc, setDoc, collection, getDocs } from 'firebase/firestore';

const projectId = 'demo-one-ume-regulatory-portal';
let env;

before(async () => {
  if (!process.env.FIRESTORE_EMULATOR_HOST) {
    throw new Error('Run this suite through `firebase emulators:exec --only firestore ...`.');
  }
  env = await initializeTestEnvironment({
    projectId,
    firestore: { rules: fs.readFileSync(new URL('../firestore.rules', import.meta.url), 'utf8') },
  });
});

after(async () => { await env?.cleanup(); });

beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore();
    await setDoc(doc(db, 'users', 'manager-1'), { role: 'desk_manager', active: true, email: 'manager@example.test' });
    await setDoc(doc(db, 'users', 'officer-1'), { role: 'registration_officer', active: true, email: 'officer@example.test' });
    await setDoc(doc(db, 'users', 'auditor-1'), { role: 'auditor', active: true, email: 'auditor@example.test' });
    await setDoc(doc(db, 'users', 'inactive-1'), { role: 'desk_manager', active: false, email: 'inactive@example.test' });
    await setDoc(doc(db, 'applications', 'app-1'), { reference: 'UME-TEST-001', status: 'submitted' });
    await setDoc(doc(db, 'auditLogs', 'audit-1'), { action: 'test' });
    await setDoc(doc(db, 'operationsTasks', 'task-1'), { title: 'Private task' });
    await setDoc(doc(db, 'serviceCatalog', 'cac'), { title: 'CAC', active: true });
    await setDoc(doc(db, 'serviceCatalog', 'draft-service'), { title: 'Draft', active: false });
  });
});

test('unauthenticated users cannot read applications', async () => {
  const db = env.unauthenticatedContext().firestore();
  await assertFails(getDoc(doc(db, 'applications', 'app-1')));
});

test('active staff can read application records', async () => {
  const db = env.authenticatedContext('officer-1').firestore();
  await assertSucceeds(getDoc(doc(db, 'applications', 'app-1')));
});

test('clients cannot create applications directly from the browser', async () => {
  const db = env.authenticatedContext('client-1').firestore();
  await assertFails(setDoc(doc(db, 'applications', 'client-created'), { status: 'submitted' }));
});

test('staff cannot directly read or write operations tasks', async () => {
  const db = env.authenticatedContext('manager-1').firestore();
  await assertFails(getDoc(doc(db, 'operationsTasks', 'task-1')));
  await assertFails(setDoc(doc(db, 'operationsTasks', 'task-2'), { title: 'Bypass' }));
});

test('only super administrators and auditors can read audit logs', async () => {
  const auditorDb = env.authenticatedContext('auditor-1').firestore();
  const officerDb = env.authenticatedContext('officer-1').firestore();
  await assertSucceeds(getDoc(doc(auditorDb, 'auditLogs', 'audit-1')));
  await assertFails(getDoc(doc(officerDb, 'auditLogs', 'audit-1')));
});

test('inactive staff cannot read protected records', async () => {
  const db = env.authenticatedContext('inactive-1').firestore();
  await assertFails(getDoc(doc(db, 'applications', 'app-1')));
});

test('unknown collections are denied by the catch-all rule', async () => {
  const db = env.authenticatedContext('manager-1').firestore();
  await assertFails(getDocs(collection(db, 'unclassifiedPrivateData')));
});

test('active serviceCatalog records are readable publicly while drafts and writes are restricted', async () => {
  const anonDb = env.unauthenticatedContext().firestore();
  const officerDb = env.authenticatedContext('officer-1').firestore();
  const managerDb = env.authenticatedContext('manager-1').firestore();
  await assertSucceeds(getDoc(doc(anonDb, 'serviceCatalog', 'cac')));
  await assertFails(getDoc(doc(anonDb, 'serviceCatalog', 'draft-service')));
  await assertSucceeds(getDoc(doc(officerDb, 'serviceCatalog', 'draft-service')));
  await assertFails(setDoc(doc(managerDb, 'serviceCatalog', 'cac'), { title: 'Tampered', active: true }));
});

test('Phase 18 IP Desk collections deny direct client and staff browser reads and writes', async () => {
  const managerDb = env.authenticatedContext('manager-1').firestore();
  await assertFails(getDocs(collection(managerDb, 'ipMatters')));
  await assertFails(getDocs(collection(managerDb, 'ipSearches')));
  await assertFails(getDocs(collection(managerDb, 'ipAgents')));
  await assertFails(setDoc(doc(managerDb, 'ipMatters', 'm-1'), { title: 'Bypass' }));
});

test('Phase 19 signing collections deny direct browser reads and writes', async () => {
  const managerDb = env.authenticatedContext('manager-1').firestore();
  await assertFails(getDocs(collection(managerDb, 'executionInstruments')));
  await assertFails(getDocs(collection(managerDb, 'signingEvidence')));
  await assertFails(setDoc(doc(managerDb, 'executionInstruments', 'inst-1'), { status: 'executed' }));
});

test('Phase 20 client experience collections deny direct browser reads and writes', async () => {
  const clientDb = env.authenticatedContext('client-1').firestore();
  await assertFails(getDocs(collection(clientDb, 'clientProfiles')));
  await assertFails(getDocs(collection(clientDb, 'businessProfiles')));
  await assertFails(getDocs(collection(clientDb, 'applicationMessages')));
  await assertFails(getDocs(collection(clientDb, 'quotations')));
  await assertFails(setDoc(doc(clientDb, 'quotations', 'q-1'), { status: 'accepted' }));
});

test('Phase 21 administrative collections deny direct browser reads and writes', async () => {
  const managerDb = env.authenticatedContext('manager-1').firestore();
  await assertFails(getDocs(collection(managerDb, 'agentRegistry')));
  await assertFails(getDocs(collection(managerDb, 'workflowRules')));
  await assertFails(setDoc(doc(managerDb, 'workflowRules', 'r-1'), { active: true }));
});

test('Phase 24 security, rate-limit and NDPA privacy collections deny direct browser reads and writes', async () => {
  const clientDb = env.authenticatedContext('client-1').firestore();
  const managerDb = env.authenticatedContext('manager-1').firestore();
  await assertFails(getDocs(collection(clientDb, 'privacyRequests')));
  await assertFails(getDocs(collection(managerDb, 'endpointRateLimits')));
  await assertFails(getDocs(collection(managerDb, 'securityQaChecks')));
  await assertFails(getDocs(collection(managerDb, 'launchAcceptances')));
  await assertFails(setDoc(doc(clientDb, 'privacyRequests', 'p-1'), { status: 'fulfilled' }));
});
