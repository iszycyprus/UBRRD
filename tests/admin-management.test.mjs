import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeLeadConversionAnalytics,
  resolveAutoAssignee,
  sanitizeAgentRegistryInput,
  sanitizeWorkflowRuleInput
} from '../functions/lib/adminManagement.js';

test('sanitizeAgentRegistryInput validates multi-regulator agent entries and expiry dates', () => {
  const entry = sanitizeAgentRegistryInput({
    fullName: 'Amina Bello',
    firmName: 'Bello Compliance Partners',
    agentCategory: 'cac_accredited_agent',
    regulatorDomains: ['CAC', 'SCUML', 'cac'],
    accreditationBody: 'CAC',
    registrationNumber: 'CAC/IND/00421',
    accreditationExpiry: '2027-12-31',
    email: 'AMINA@BELLO.EXAMPLE',
    verificationStatus: 'verified',
    active: true
  });
  assert.equal(entry.email, 'amina@bello.example');
  assert.deepEqual(entry.regulatorDomains, ['cac', 'scuml']);

  assert.throws(
    () =>
      sanitizeAgentRegistryInput({
        fullName: 'Bad Entry',
        agentCategory: 'cac_accredited_agent',
        regulatorDomains: [],
        accreditationBody: 'CAC',
        registrationNumber: '1234',
        email: 'bad@example.com'
      }),
    /at least one regulatory domain/
  );
});

test('sanitizeWorkflowRuleInput and resolveAutoAssignee select least-loaded active staff in department', () => {
  const rule = sanitizeWorkflowRuleInput({
    name: 'CAC Auto-Assign',
    triggerEvent: 'application_submitted',
    serviceId: 'cac',
    targetDepartment: 'Registration',
    assignmentMode: 'least_loaded_in_department',
    taskPriority: 'high',
    slaDays: 2
  });
  assert.equal(rule.slaDays, 2);

  const selected = resolveAutoAssignee(rule, [
    { uid: 'u1', name: 'Busy Officer', email: 'u1@test.com', department: 'Registration', role: 'registration_officer', active: true, openTaskCount: 7 },
    { uid: 'u2', name: 'Free Officer', email: 'u2@test.com', department: 'Registration', role: 'registration_officer', active: true, openTaskCount: 1 },
    { uid: 'u3', name: 'Finance User', email: 'u3@test.com', department: 'Finance', role: 'finance_officer', active: true, openTaskCount: 0 }
  ]);
  assert.equal(selected?.uid, 'u2');
});

test('computeLeadConversionAnalytics calculates conversion rate, stages and sources', () => {
  const analytics = computeLeadConversionAnalytics([
    { stage: 'converted', source: 'Website', assignedToUid: 'u1' },
    { stage: 'qualified', source: 'Website', assignedToUid: null },
    { stage: 'converted', source: 'Referral', assignedToUid: 'u2' },
    { stage: 'lost', source: 'Referral', assignedToUid: 'u2' }
  ]);
  assert.equal(analytics.total, 4);
  assert.equal(analytics.converted, 2);
  assert.equal(analytics.unassigned, 1);
  assert.equal(analytics.conversionRatePct, 50);
  assert.equal(analytics.bySource.Website.total, 2);
  assert.equal(analytics.bySource.Website.converted, 1);
});
