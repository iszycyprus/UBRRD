import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildInstrumentDocument,
  computeEvidenceChainHash,
  generateSignedPdfBuffer,
  sanitizeStrokes,
  sha256Hex
} from '../functions/lib/signingEngine.js';

test('buildInstrumentDocument produces deterministic SHA-256 body hash and legal safeguards', () => {
  const doc = buildInstrumentDocument({
    instrumentType: 'special_power_of_attorney',
    applicationReference: 'UME-2026-TEST01',
    serviceTitle: 'Trademark Registration',
    authority: 'Nigerian Trademarks Registry',
    authorityLevel: 3,
    clientName: 'Ada Lovelace',
    businessName: 'Lovelace Foods Ltd',
    clientEmail: 'ada@example.com',
    agentName: 'Chidi Okafor Esq.',
    agentRegistrationNumber: 'SCN/098765'
  });
  assert.match(doc.documentBodyHash, /^[a-f0-9]{64}$/);
  assert.match(doc.bodyText, /independent private business service provider/i);
  assert.match(doc.bodyText, /Chidi Okafor Esq\./);
  assert.equal(sha256Hex(doc.bodyText), doc.documentBodyHash);
});

test('sanitizeStrokes validates normalized coordinates and rejects empty or out-of-range input', () => {
  const clean = sanitizeStrokes([[{ x: 0.1, y: 0.2 }, { x: 0.85, y: 0.45 }]]);
  assert.equal(clean.length, 1);
  assert.equal(clean[0][0].x, 0.1);
  assert.throws(() => sanitizeStrokes([]), /strokes are required/);
  assert.throws(() => sanitizeStrokes([[{ x: 1.5, y: 0.2 }]]), /between 0 and 1/);
});

test('computeEvidenceChainHash changes when witness or countersignature changes', () => {
  const base = {
    documentBodyHash: 'a'.repeat(64),
    clientEmail: 'ada@example.com',
    signerName: 'Ada Lovelace',
    clientSignatureHash: 'b'.repeat(64),
    signedAtISO: '2026-12-11T22:00:00.000Z'
  };
  const h1 = computeEvidenceChainHash(base);
  const h2 = computeEvidenceChainHash({ ...base, witnessSignatureHash: 'c'.repeat(64) });
  const h3 = computeEvidenceChainHash({
    ...base,
    witnessSignatureHash: 'c'.repeat(64),
    countersignatureHash: 'd'.repeat(64)
  });
  assert.notEqual(h1, h2);
  assert.notEqual(h2, h3);
  assert.match(h3, /^[a-f0-9]{64}$/);
});

test('generateSignedPdfBuffer builds valid PDF 1.4 with vector signatures, hashes and xref table', () => {
  const doc = buildInstrumentDocument({
    instrumentType: 'ip_authorisation_form_1',
    applicationReference: 'UME-2026-TM99',
    serviceTitle: 'Trademark Registration',
    authority: 'Nigerian Trademarks Registry',
    authorityLevel: 3,
    clientName: 'Ada Lovelace',
    businessName: 'Lovelace Foods Ltd',
    clientEmail: 'ada@example.com'
  });
  const strokes = sanitizeStrokes([[{ x: 0.1, y: 0.3 }, { x: 0.4, y: 0.7 }, { x: 0.8, y: 0.2 }]]);
  const clientSigHash = sha256Hex('sig');
  const evidenceHash = computeEvidenceChainHash({
    documentBodyHash: doc.documentBodyHash,
    clientEmail: 'ada@example.com',
    signerName: 'Ada Lovelace',
    clientSignatureHash: clientSigHash,
    signedAtISO: '2026-12-11T22:00:00.000Z'
  });
  const { buffer, pdfSha256 } = generateSignedPdfBuffer({
    instrumentReference: 'UME-SIG-2026-ABC123',
    title: doc.title,
    status: 'executed',
    bodyText: doc.bodyText,
    documentBodyHash: doc.documentBodyHash,
    evidenceHash,
    clientSigner: {
      name: 'Ada Lovelace',
      email: 'ada@example.com',
      signedAt: '2026-12-11T22:00:00.000Z',
      hash: clientSigHash,
      strokes
    },
    witnessSigner: {
      name: 'Grace Hopper',
      email: 'grace@example.com',
      relationship: 'Director',
      signedAt: '2026-12-11T22:01:00.000Z',
      hash: sha256Hex('witness'),
      strokes
    },
    countersigner: {
      name: 'Desk Manager',
      roleTitle: 'Desk Manager',
      signedAt: '2026-12-11T22:05:00.000Z',
      hash: sha256Hex('counter'),
      strokes
    },
    notarisation: {
      required: true,
      status: 'verified',
      notaryName: 'Notary Public Abuja',
      notaryLicenseNumber: 'NP-1044',
      notarisedDate: '2026-12-11'
    }
  });

  const text = buffer.toString('latin1');
  assert.ok(text.startsWith('%PDF-1.4\n'));
  assert.ok(text.includes('xref\n'));
  assert.ok(text.includes('%%EOF\n'));
  assert.ok(text.includes(doc.documentBodyHash));
  assert.ok(text.includes(evidenceHash));
  assert.ok(text.includes('Notary Public Abuja'));
  assert.match(pdfSha256, /^[a-f0-9]{64}$/);
  assert.equal(sha256Hex(buffer), pdfSha256);
});
