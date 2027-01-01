import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const read = (name) => fs.readFileSync(path.join(root, name), 'utf8');

test('Firebase deployment configuration references existing files', () => {
  const config = JSON.parse(read('firebase.json'));
  assert.equal(config.functions.source, 'functions');
  assert.ok(fs.existsSync(path.join(root, config.firestore.rules)));
  assert.ok(fs.existsSync(path.join(root, config.firestore.indexes)));
});

test('frontend environment template contains no server-side secrets', () => {
  const env = read('.env.example');
  assert.doesNotMatch(env, /VITE_(?:CLOUDINARY_API_SECRET|PAYSTACK_SECRET_KEY|SENDGRID_API_KEY|META_WHATSAPP_TOKEN)/i);
});

test('staff and system collections are protected from direct client access', () => {
  const rules = read('firestore.rules');
  for (const collection of ['operationsTasks', 'operationsTaskReminders', 'systemJobs', 'crmClients', 'crmLeads', 'regulatoryFilings', 'ipMatters', 'ipSearches', 'ipAgents', 'executionInstruments', 'signingEvidence', 'clientProfiles', 'businessProfiles', 'applicationMessages', 'quotations', 'agentRegistry', 'workflowRules', 'endpointRateLimits', 'privacyRequests', 'securityQaChecks', 'launchAcceptances']) {
    const escaped = collection.replace(/[.*+?^${}()|[\\]\\]/g, '\\$&');
    const block = new RegExp(`match\\s+/${escaped}/\\{[^}]+\\}\\s*\\{([^}]*)\\}`).exec(rules);
    assert.ok(block, `${collection} rule missing`);
    assert.match(block[1], /allow\s+read\s*,\s*write\s*:\s*if\s+false\s*;/, `${collection} must deny direct browser access`);
  }
});

test('deployment runbook and implementation status exist', () => {
  assert.ok(fs.existsSync(path.join(root, 'docs/PHASE-15-DEPLOYMENT-RUNBOOK.md')));
  assert.match(read('IMPLEMENTATION_STATUS.md'), /Phase 15/);
});


test('Phase 16 emulator security suite and staging deployment guard are present', () => {
  const config = JSON.parse(read('firebase.json'));
  assert.equal(config.emulators.firestore.port, 8080);
  assert.ok(fs.existsSync(path.join(root, 'emulator-tests/firestore-rules.spec.mjs')));
  const pkg = JSON.parse(read('package.json'));
  assert.match(pkg.scripts['test:rules'], /emulators:exec/);
  assert.match(pkg.scripts['deploy:staging'], /--project staging/);
  assert.ok(fs.existsSync(path.join(root, '.firebaserc.example')));
  assert.ok(fs.existsSync(path.join(root, 'docs/PHASE-16-STAGING-TEST-RUNBOOK.md')));
});

test('Phase 17 serviceCatalog rule denies direct writes and gates inactive reads to staff', () => {
  const rules = read('firestore.rules');
  const block = /match\s+\/serviceCatalog\/\{serviceId\}\s*\{([^}]*)\}/.exec(rules);
  assert.ok(block, 'serviceCatalog rule missing');
  assert.match(block[1], /allow\s+write\s*:\s*if\s+false\s*;/);
  assert.match(block[1], /resource\.data\.active\s*==\s*true/);
});
