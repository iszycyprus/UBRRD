import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildSmsRequest,
  classifyInvoiceReminder,
  computeRetryBackoffMinutes,
  sanitizeNotificationPreferencesInput
} from '../functions/lib/notificationsEngine.js';

test('sanitizeNotificationPreferencesInput enforces international phone for WhatsApp or SMS opt-in', () => {
  const valid = sanitizeNotificationPreferencesInput({
    emailEnabled: true,
    whatsappEnabled: false,
    smsEnabled: true,
    phone: '+234 801 234 5678'
  });
  assert.equal(valid.smsEnabled, true);
  assert.equal(valid.phone, '+2348012345678');

  assert.throws(
    () =>
      sanitizeNotificationPreferencesInput({
        emailEnabled: true,
        whatsappEnabled: false,
        smsEnabled: true,
        phone: '08012345678'
      }),
    /international format/
  );
});

test('buildSmsRequest formats Termii, Twilio and Webhook payloads cleanly', () => {
  const termii = buildSmsRequest({
    provider: 'termii',
    apiKey: 'secret-key',
    senderId: 'ONEUME',
    to: '+2348012345678',
    message: 'Application update'
  });
  assert.equal(termii.url, 'https://api.ng.termii.com/api/sms/send');
  const termiiJson = JSON.parse(termii.body);
  assert.equal(termiiJson.to, '2348012345678');

  const twilio = buildSmsRequest({
    provider: 'twilio',
    apiKey: 'AC123:tok456',
    senderId: 'ONEUME',
    to: '+2348012345678',
    message: 'Application update'
  });
  assert.match(twilio.url, /Accounts\/AC123\/Messages\.json/);
  assert.match(twilio.headers.Authorization, /^Basic /);

  const webhook = buildSmsRequest({
    provider: 'webhook',
    apiKey: 'wh-key',
    senderId: 'ONEUME',
    to: '+2348012345678',
    message: 'Hello',
    customWebhookUrl: 'https://sms.example/send'
  });
  assert.equal(webhook.url, 'https://sms.example/send');
});

test('computeRetryBackoffMinutes and classifyInvoiceReminder behave deterministically', () => {
  assert.equal(computeRetryBackoffMinutes(0), 15);
  assert.equal(computeRetryBackoffMinutes(1), 60);
  assert.equal(computeRetryBackoffMinutes(2), 240);

  assert.equal(classifyInvoiceReminder('2026-12-05', 50000, '2026-12-11'), 'overdue');
  assert.equal(classifyInvoiceReminder('2026-12-13', 50000, '2026-12-11'), 'due_soon');
  assert.equal(classifyInvoiceReminder('2026-12-25', 50000, '2026-12-11'), 'none');
  assert.equal(classifyInvoiceReminder('2026-12-05', 0, '2026-12-11'), 'none');
});
