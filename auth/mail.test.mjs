// The accounts' mail: every kind has its words, a value never becomes markup
// or a header, and the sender is there only with its binding.
import test from 'node:test';
import assert from 'node:assert/strict';
import { emailSender } from '../worker.js';
import { TEXTS, composeMail, spanOf } from './mail.js';

const message = (over = {}) => ({ kind: 'reset_password', to: 'ada@example.test', name: 'Ada', server: 'tracker', url: 'https://team.test/reset/abc', minutes: 30, ...over });

test('every kind says what it is, for whom and where to go, as text and as HTML', () => {
  for (const kind of Object.keys(TEXTS)) {
    const { subject, text, html } = composeMail(message({ kind }));
    assert.match(subject, /tracker/, kind);
    for (const body of [text, html]) for (const part of ['Hello Ada,', 'https://team.test/reset/abc']) assert.ok(body.includes(part), `${kind}: ${part}`);
  }
  assert.match(composeMail(message()).text, /for 30 minutes/);
  assert.throws(() => composeMail(message({ kind: 'other' })), /no mail of the kind other/);
  assert.deepEqual([30, 60, 90, 4320].map(spanOf), ['30 minutes', 'an hour', '90 minutes', '72 hours']);
});

test('a name with markup or a line break stays a name', () => {
  const { subject, html, text } = composeMail(message({ name: '<img src=x>\r\nBcc: eve@example.test', server: 'a\nb' }));
  assert.ok(!html.includes('<img'));
  assert.ok(!/[\r\n]/.test(subject));
  assert.match(text, /^Hello <img src=x> Bcc: eve@example.test,\n/);
});

test('a team may say it in its own words', () => {
  const texts = { reset_password: (m) => ({ subject: `Nueva contraseña: ${m.server}`, lines: ['Hola & <adiós>'], action: 'Abrir' }) };
  const { subject, html } = composeMail(message(), texts);
  assert.equal(subject, 'Nueva contraseña: tracker');
  assert.match(html, /Hola &amp; &lt;adiós&gt;/);
});

test('the sender hands the binding a whole message; with no binding there is none', async () => {
  const from = { email: 'tracker@example.test', name: 'Tracker' };
  assert.equal(emailSender({ from })({}), null);
  assert.throws(() => emailSender({}), /needs from/);
  const sent = [];
  const env = { POST: { send: async (m) => { sent.push(m); } } };
  await emailSender({ from, binding: 'POST' })(env)(message());
  assert.deepEqual(Object.keys(sent[0]).sort(), ['from', 'html', 'subject', 'text', 'to']);
  assert.deepEqual([sent[0].from, sent[0].to], [from, 'ada@example.test']);
  await assert.rejects(emailSender({ from })({ EMAIL: { send: async () => { throw new Error('E'); } } })(message()));
});
