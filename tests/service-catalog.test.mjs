import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  defaultServiceCatalog,
  isFieldVisible,
  sanitizeServiceCatalogInput,
  validateServiceAnswers
} from '../functions/lib/serviceCatalog.js';

const root = process.cwd();

test('all 18 default services have complete governance, fees, docs and dynamic fields', () => {
  assert.equal(defaultServiceCatalog.length, 18);
  for (const svc of defaultServiceCatalog) {
    assert.ok(svc.id && svc.acronym && svc.title, `Missing identity on ${svc.id}`);
    assert.ok(svc.authority, `Missing authority on ${svc.id}`);
    assert.match(svc.officialUrl, /^https?:\/\//, `Invalid officialUrl on ${svc.id}`);
    assert.ok(svc.officialSources.length >= 1, `Missing officialSources on ${svc.id}`);
    assert.ok(svc.feeStructure?.governmentFeeNote, `Missing governmentFeeNote on ${svc.id}`);
    assert.ok(svc.feeStructure?.professionalFeeNote, `Missing professionalFeeNote on ${svc.id}`);
    assert.ok([1, 2, 3].includes(svc.authorityLevelRequired), `Invalid authority level on ${svc.id}`);
    assert.ok(svc.requiredDocuments.length >= 1, `Missing requiredDocuments on ${svc.id}`);
    assert.ok(svc.workflowStages.length >= 3, `Missing workflowStages on ${svc.id}`);
    assert.ok(svc.fields.length >= 7, `Missing fields on ${svc.id}`);
  }
});

test('frontend and backend default service catalogues share identical service IDs', () => {
  const frontendSource = fs.readFileSync(path.join(root, 'src/data/services.ts'), 'utf8');
  for (const svc of defaultServiceCatalog) {
    assert.ok(
      frontendSource.includes(`id: "${svc.id}"`),
      `Frontend services.ts missing service id "${svc.id}"`
    );
  }
});

test('conditional visibility and dynamic validation enforce visible required fields only', () => {
  const cac = defaultServiceCatalog.find(s => s.id === 'cac');
  assert.ok(cac);

  const baseAnswers = {
    applicantType: 'Limited liability company',
    businessName: 'One UME Test Ltd',
    contactName: 'Ada Lovelace',
    email: 'ADA@EXAMPLE.COM ',
    phone: '+2348000000000',
    state: 'Lagos',
    businessActivity: 'Trading and logistics',
    cacService: 'Private Company Limited by Shares',
    proposedName1: 'One UME Test Ltd',
    proposedName2: 'One UME Ventures Ltd',
    existingRcNumber: 'SHOULD_BE_STRIPPED',
    directors: '2'
  };

  const cleaned = validateServiceAnswers(cac, baseAnswers);
  assert.equal(cleaned.email, 'ada@example.com');
  assert.equal(cleaned.proposedName1, 'One UME Test Ltd');
  assert.equal(cleaned.existingRcNumber, undefined);

  assert.throws(
    () =>
      validateServiceAnswers(cac, {
        ...baseAnswers,
        proposedName1: ''
      }),
    /First proposed entity name/
  );

  assert.throws(
    () =>
      validateServiceAnswers(cac, {
        ...baseAnswers,
        cacService: 'Annual returns',
        existingRcNumber: ''
      }),
    /Existing RC \/ BN \/ IT number/
  );

  assert.throws(
    () =>
      validateServiceAnswers(cac, {
        ...baseAnswers,
        state: 'InvalidState'
      }),
    /valid option/
  );
});

test('isFieldVisible supports value and oneOf rules', () => {
  assert.equal(
    isFieldVisible(
      { name: 'hsCode', label: 'HS Code', showWhen: { field: 'sonService', value: 'SONCAP / import conformity' } },
      { sonService: 'SONCAP / import conformity' }
    ),
    true
  );
  assert.equal(
    isFieldVisible(
      { name: 'hsCode', label: 'HS Code', showWhen: { field: 'sonService', value: 'SONCAP / import conformity' } },
      { sonService: 'MANCAP / locally manufactured product' }
    ),
    false
  );
  assert.equal(
    isFieldVisible(
      { name: 'logoDescription', label: 'Logo', showWhen: { field: 'markType', oneOf: ['Logo / device', 'Word and logo'] } },
      { markType: 'Word mark' }
    ),
    false
  );
});

test('sanitizeServiceCatalogInput validates verification dates, URLs and dynamic fields', () => {
  const valid = sanitizeServiceCatalogInput({
    id: 'fintech-sandbox',
    acronym: 'CBN',
    title: 'Regulatory Sandbox Intake',
    category: 'Financial compliance',
    summary: 'Independent readiness support for fintech sandbox documentation.',
    details: 'Detailed scope guidance.',
    authority: 'Central Bank of Nigeria',
    officialUrl: 'https://www.cbn.gov.ng/',
    officialSources: [{ label: 'CBN Portal', url: 'https://www.cbn.gov.ng/' }],
    verificationStatus: 'verified',
    lastVerified: '2026-12-11',
    active: true,
    sortOrder: 19,
    authorityLevelRequired: 2,
    requiredDocuments: [{ code: 'cac', label: 'CAC Certificate', category: 'regulatory_certificate', required: true }],
    fields: [
      { name: 'businessName', label: 'Business name', type: 'text', required: true },
      { name: 'contactName', label: 'Contact name', type: 'text', required: true },
      { name: 'email', label: 'Email', type: 'email', required: true },
      { name: 'phone', label: 'Phone', type: 'tel', required: true },
      { name: 'licenseTier', label: 'Tier', type: 'select', required: true, options: ['Tier 1', 'Tier 2'] }
    ]
  });
  assert.equal(valid.id, 'fintech-sandbox');
  assert.equal(valid.verificationStatus, 'verified');

  assert.throws(
    () =>
      sanitizeServiceCatalogInput({
        id: 'bad-verified',
        acronym: 'BAD',
        title: 'Bad Verified',
        category: 'Test',
        summary: 'Missing date',
        authority: 'Test Authority',
        officialUrl: 'https://example.com',
        verificationStatus: 'verified',
        lastVerified: ''
      }),
    /last-verified date/
  );
});
