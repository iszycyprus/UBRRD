import test from 'node:test';
import assert from 'node:assert/strict';
import {
  assertFilingReadyForSubmission,
  buildInitialChecklist,
  getWorkflowTemplateForService,
  regulatoryWorkflowTemplates
} from '../functions/lib/regulatoryWorkflows.js';

test('all 13 dedicated regulatory workflows are defined with independent disclaimers and official portals', () => {
  const expectedIds = [
    'cac',
    'cac-post',
    'smedan',
    'nafdac',
    'scuml',
    'son',
    'nepc',
    'firs',
    'itf',
    'nsitf',
    'pencom',
    'copyright',
    'nipc'
  ];
  for (const id of expectedIds) {
    const tpl = regulatoryWorkflowTemplates.find(t => t.serviceId === id);
    assert.ok(tpl, `Missing regulatory workflow template for ${id}`);
    assert.match(tpl.officialPortalUrl, /^https?:\/\//);
    assert.match(tpl.independentNotice, /independent private service provider/i);
    assert.ok(tpl.steps.length >= 2);
  }
});

test('getWorkflowTemplateForService resolves by serviceId or regulator name fallback', () => {
  const nafdac = getWorkflowTemplateForService('nafdac');
  assert.equal(nafdac.workflowCode, 'WF-NAFDAC');
  assert.equal(nafdac.authorityLevelRequired, 3);

  const byReg = getWorkflowTemplateForService('', 'Standards Organisation of Nigeria');
  assert.equal(byReg.workflowCode, 'WF-SON');
});

test('assertFilingReadyForSubmission enforces required checklist, official source verification and authority level', () => {
  const cac = getWorkflowTemplateForService('cac');
  const checklist = buildInitialChecklist(cac);

  assert.throws(
    () =>
      assertFilingReadyForSubmission({
        checklistItems: checklist,
        officialSourceVerified: true,
        authorityLevelRequired: 2,
        hasVerifiedAuthority: true
      }),
    /Complete required workflow checklist/
  );

  const completedChecklist = checklist.map(item => ({ ...item, completed: true }));
  assert.throws(
    () =>
      assertFilingReadyForSubmission({
        checklistItems: completedChecklist,
        officialSourceVerified: false,
        authorityLevelRequired: 2,
        hasVerifiedAuthority: true
      }),
    /Verify and record the current official authority source URL/
  );

  assert.throws(
    () =>
      assertFilingReadyForSubmission({
        checklistItems: completedChecklist,
        officialSourceVerified: true,
        authorityLevelRequired: 2,
        hasVerifiedAuthority: false
      }),
    /verified Level 2 filing authority/
  );

  assert.doesNotThrow(() =>
    assertFilingReadyForSubmission({
      checklistItems: completedChecklist,
      officialSourceVerified: true,
      authorityLevelRequired: 2,
      hasVerifiedAuthority: true
    })
  );
});
