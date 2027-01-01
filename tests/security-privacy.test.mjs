import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  assessDeletionEligibility,
  buildRateLimitKey,
  computeAuditIntegrityDigest,
  endpointRatePolicies,
  evaluateRateLimitWindow,
  ndpaRetentionSchedule,
  sanitizePrivacyRequestInput
} from '../functions/lib/securityPrivacy.js';

const root = process.cwd();

test('every onCall Cloud Function enforces App Check', () => {
  const indexSrc = fs.readFileSync(path.join(root, 'functions/src/index.ts'), 'utf8');
  const matches = [...indexSrc.matchAll(/export\s+const\s+([A-Za-z0-9_]+)\s*=\s*onCall\s*\(\s*\{([^}]*)\}/g)];
  assert.ok(matches.length >= 30, `Expected at least 30 onCall endpoints, found ${matches.length}`);
  for (const [, name, opts] of matches) {
    assert.match(opts, /enforceAppCheck\s*:\s*true/, `onCall function ${name} must set enforceAppCheck: true`);
  }
});

test('evaluateRateLimitWindow enforces request caps and resets after window expiry', () => {
  const now = 1_700_000_000_000;
  const r1 = evaluateRateLimitWindow({ previousWindowStart: null, previousCount: null, nowMs: now, windowMs: 60000, maxRequests: 2 });
  assert.equal(r1.allowed, true);
  assert.equal(r1.nextCount, 1);

  const r2 = evaluateRateLimitWindow({ previousWindowStart: r1.nextWindowStart, previousCount: r1.nextCount, nowMs: now + 1000, windowMs: 60000, maxRequests: 2 });
  assert.equal(r2.allowed, true);
  assert.equal(r2.nextCount, 2);

  const r3 = evaluateRateLimitWindow({ previousWindowStart: r2.nextWindowStart, previousCount: r2.nextCount, nowMs: now + 2000, windowMs: 60000, maxRequests: 2 });
  assert.equal(r3.allowed, false);

  const rReset = evaluateRateLimitWindow({ previousWindowStart: r2.nextWindowStart, previousCount: r2.nextCount, nowMs: now + 61000, windowMs: 60000, maxRequests: 2 });
  assert.equal(rReset.allowed, true);
  assert.equal(rReset.nextCount, 1);
  assert.match(buildRateLimitKey('trackApplication', '127.0.0.1'), /^trackApplication_[a-f0-9]{32}$/);
  assert.ok(Object.keys(endpointRatePolicies).length >= 8);
});

test('NDPA privacy validation and deletion eligibility protect active cases and statutory financial records', () => {
  const req = sanitizePrivacyRequestInput({
    requestType: 'erasure_anonymisation',
    reason: 'Please anonymise my personal contact profile.'
  });
  assert.equal(req.requestType, 'erasure_anonymisation');
  assert.throws(() => sanitizePrivacyRequestInput({ requestType: 'rectification', reason: 'hi' }), /brief details/);

  const blocked = assessDeletionEligibility({
    activeApplicationCount: 1,
    unpaidInvoiceCount: 0,
    paidInvoiceCount: 1,
    activeFilingCount: 0,
    executedInstrumentCount: 0
  });
  assert.equal(blocked.canHardDeleteAll, false);
  assert.equal(blocked.canAnonymiseProfile, false);
  assert.ok(blocked.retainedReasons.length >= 2);

  const anonymisable = assessDeletionEligibility({
    activeApplicationCount: 0,
    unpaidInvoiceCount: 0,
    paidInvoiceCount: 1,
    activeFilingCount: 0,
    executedInstrumentCount: 1
  });
  assert.equal(anonymisable.canHardDeleteAll, false);
  assert.equal(anonymisable.canAnonymiseProfile, true);
  assert.ok(ndpaRetentionSchedule.length >= 5);
});

test('computeAuditIntegrityDigest detects any mutation in audit sequence', () => {
  const base = [
    { id: '1', action: 'application_submitted', actorUid: 'u1', targetType: 'application', targetId: 'a1' },
    { id: '2', action: 'invoice_created', actorUid: 's1', targetType: 'invoice', targetId: 'i1' }
  ];
  const d1 = computeAuditIntegrityDigest(base);
  const d2 = computeAuditIntegrityDigest([base[0], { ...base[1], action: 'tampered' }]);
  assert.match(d1, /^[a-f0-9]{64}$/);
  assert.notEqual(d1, d2);
});
