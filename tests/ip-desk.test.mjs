import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  isIpRenewalDueSoon,
  matterSpecialtyForType,
  normalizeNiceClasses,
  sanitizeIpAgentInput,
  sanitizeIpMatterInput,
  sanitizeIpSearchInput
} from '../functions/lib/ipDesk.js';

const root = process.cwd();

test('Nice Classification dataset covers all 45 classes (34 goods, 11 services)', () => {
  const niceSrc = fs.readFileSync(path.join(root, 'src/data/niceClasses.ts'), 'utf8');
  for (let i = 1; i <= 45; i++) {
    assert.ok(niceSrc.includes(`classNumber: ${i},`), `Missing Nice Class ${i}`);
  }
});

test('normalizeNiceClasses validates 1-45 bounds and deduplicates sorted output', () => {
  assert.deepEqual(normalizeNiceClasses([42, 9, 35, 9]), [9, 35, 42]);
  assert.throws(() => normalizeNiceClasses([0]), /between 1 and 45/);
  assert.throws(() => normalizeNiceClasses([46]), /between 1 and 45/);
  assert.throws(() => normalizeNiceClasses([9.5]), /between 1 and 45/);
});

test('isIpRenewalDueSoon identifies overdue, due_soon and ok renewal dates', () => {
  assert.equal(isIpRenewalDueSoon('2026-12-01', '2026-12-11'), 'overdue');
  assert.equal(isIpRenewalDueSoon('2027-02-01', '2026-12-11'), 'due_soon');
  assert.equal(isIpRenewalDueSoon('2028-06-01', '2026-12-11'), 'ok');
  assert.equal(isIpRenewalDueSoon('', '2026-12-11'), 'none');
});

test('sanitizeIpAgentInput enforces credential, NBA/IPO number and specialty validation', () => {
  const agent = sanitizeIpAgentInput({
    fullName: 'Chidi Okafor Esq.',
    firmName: 'Okafor IP Chambers',
    credentialType: 'ip_lawyer',
    registrationNumber: 'SCN/098765',
    email: 'chidi@okaforip.example ',
    specialties: ['trademark', 'patent'],
    verified: true,
    active: true
  });
  assert.equal(agent.email, 'chidi@okaforip.example');
  assert.deepEqual(agent.specialties, ['trademark', 'patent']);

  assert.throws(
    () =>
      sanitizeIpAgentInput({
        fullName: 'Bad Agent',
        credentialType: 'ip_lawyer',
        registrationNumber: '123',
        email: 'bad@example.com',
        specialties: []
      }),
    /at least one IP specialty/
  );
});

test('sanitizeIpSearchInput and sanitizeIpMatterInput enforce trademark/patent/design rules', () => {
  const search = sanitizeIpSearchInput({
    markName: 'ONE UME',
    markType: 'Word and logo',
    niceClasses: [35, 42, 35],
    goodsServices: 'Business registration advisory and compliance software'
  });
  assert.deepEqual(search.niceClasses, [35, 42]);

  assert.throws(
    () =>
      sanitizeIpMatterInput({
        matterType: 'trademark_registration',
        title: 'ONE UME',
        clientEmail: 'client@example.com',
        niceClasses: []
      }),
    /at least one Nice class/
  );

  const patent = sanitizeIpMatterInput({
    matterType: 'patent',
    title: 'Solar Dehydrator',
    clientEmail: 'inventor@example.com',
    disclosureStatus: 'Not disclosed',
    priorityClaimDate: '2026-11-01'
  });
  assert.equal(patent.matterType, 'patent');
  assert.equal(matterSpecialtyForType(patent.matterType), 'patent');
});
