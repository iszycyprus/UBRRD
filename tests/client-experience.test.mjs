import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeOutstandingRequirements,
  sanitizeBusinessProfileInput,
  sanitizeClientProfileInput,
  sanitizeQuotationInput
} from '../functions/lib/clientExperience.js';

test('sanitizeClientProfileInput and sanitizeBusinessProfileInput validate required fields and defaults', () => {
  const profile = sanitizeClientProfileInput({
    fullName: 'Ada Lovelace',
    phone: '+2348000000000',
    state: 'Lagos',
    preferredChannel: 'whatsapp'
  });
  assert.equal(profile.fullName, 'Ada Lovelace');
  assert.equal(profile.preferredChannel, 'whatsapp');
  assert.throws(() => sanitizeClientProfileInput({ fullName: 'A', preferredChannel: 'email' }), /full name/);

  const biz = sanitizeBusinessProfileInput({
    businessName: 'Lovelace Foods Ltd',
    entityType: 'Limited liability company',
    rcNumber: 'RC 900123',
    isDefault: true
  });
  assert.equal(biz.businessName, 'Lovelace Foods Ltd');
  assert.equal(biz.isDefault, true);
});

test('sanitizeQuotationInput computes kobo totals and separate category breakdowns', () => {
  const quote = sanitizeQuotationInput({
    applicationId: 'AppRecord123456',
    validUntil: '2026-12-31',
    items: [
      { description: 'CAC filing fee', category: 'government_fee', amount: 10500 },
      { description: 'ONE UME service fee', category: 'professional_fee', amount: 25000 }
    ]
  });
  assert.equal(quote.totalKobo, 3550000);
  assert.equal(quote.breakdown.government_fee, 1050000);
  assert.equal(quote.breakdown.professional_fee, 2500000);
});

test('computeOutstandingRequirements surfaces missing docs, unverified authority, signatures, quotes, invoices and queries', () => {
  const pending = computeOutstandingRequirements({
    requiredDocuments: [
      { code: 'id_docs', label: 'Director ID', category: 'identity_document', required: true },
      { code: 'opt_doc', label: 'Optional proof', category: 'other', required: false }
    ],
    uploadedDocuments: [{ category: 'identity_document', status: 'rejected' }],
    authorityLevelRequired: 2,
    representationRequested: true,
    authorities: [],
    instruments: [{ instrumentReference: 'UME-SIG-1', title: 'Letter of Authorisation', status: 'awaiting_client_signature' }],
    quotations: [{ quotationNumber: 'UME-QT-1', status: 'sent' }],
    invoices: [{ invoiceNumber: 'UME-INV-1', balanceKobo: 500000 }],
    openQueries: [{ title: 'Clarify director address', dueDate: '2026-12-20' }]
  });

  assert.equal(pending.length, 6);
  assert.ok(pending.some(x => x.title.includes('Replace document')));
  assert.ok(pending.some(x => x.category === 'authority'));
  assert.ok(pending.some(x => x.category === 'signature'));
  assert.ok(pending.some(x => x.category === 'quotation'));
  assert.ok(pending.some(x => x.category === 'payment'));
  assert.ok(pending.some(x => x.category === 'regulatory_query'));
});
