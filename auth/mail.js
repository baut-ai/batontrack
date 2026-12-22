/**
 * The mail of the accounts: what each message says, and a sender over a
 * Cloudflare Email Service binding ([[send_email]] in wrangler.toml, the
 * sender's domain onboarded).
 *
 *   accounts: { mail: emailSender({ from: { email: 'tracker@example.com', name: 'Tracker' } }) }
 *
 * A message is { kind, to, name, server, url, minutes }:
 *   reset_password    a link to set a new password was asked for
 *   set_password      an owner added the person: a link to set the first one
 *   invited           an owner made an invitation for the address: the link to join
 *   password_changed  the password changed; url is where to ask for a reset
 *
 *   factor_on, factor_off, factor_reset  the second factor changed, by the
 *                     person or (reset) an owner; url is the account page
 *
 *   token_issued    the person made a token for an agent; url is the account page
 *
 * `texts` replaces a kind's words: { <kind>: (message) => ({ subject, lines,
 * action }) }, `lines` the paragraphs before the link and `action` the
 * link's text. The values of a message are escaped here, never there.
 */
import { escapeHtml } from '../ui/escape.js';

/** "30 minutes", "72 hours". */
export const spanOf = (minutes) => (minutes % 60 === 0 && minutes > 60 ? (minutes % 1440 === 0 && minutes > 4320 ? `${minutes / 1440} days` : `${minutes / 60} hours`) : minutes === 60 ? 'an hour' : `${minutes} minutes`);

export const TEXTS = Object.freeze({
  reset_password: (m) => ({
    subject: `Set a new password for ${m.server}`,
    lines: [`Someone asked to reset your password for ${m.server}. This link sets a new one. It works once, for ${spanOf(m.minutes)}.`, 'If that was not you, do nothing: your password stays as it is.'],
    action: 'Set a new password',
  }),
  set_password: (m) => ({
    subject: `You were added to ${m.server}`,
    lines: [`You now have an account on ${m.server}. Set your password to sign in. The link works once, for ${spanOf(m.minutes)}.`],
    action: 'Set your password',
  }),
  invited: (m) => ({
    subject: `You are invited to ${m.server}`,
    lines: [`You are invited to join ${m.server}. The link is for this address alone and works once, for ${spanOf(m.minutes)}.`],
    action: 'Join',
  }),
  password_changed: (m) => ({
    subject: `Your password for ${m.server} was changed`,
    lines: [`Your password for ${m.server} was just changed, and your other sessions were ended.`, 'If that was not you, reset it now and tell an owner of the tracker.'],
    action: 'Reset the password',
  }),
  token_issued: (m) => ({
    subject: `A new agent token for ${m.server}`,
    lines: [`A token was just made on your account: an agent that holds it acts as you on ${m.server}.`, 'If that was not you, change your password now, which ends every token, and tell an owner of the tracker.'],
    action: 'Open your account',
  }),
  factor_on: (m) => ({
    subject: `Two-factor sign-in is on for ${m.server}`,
    lines: [`Signing in to ${m.server} now asks for a code from your authenticator app.`, 'If that was not you, change your password now and tell an owner of the tracker.'],
    action: 'Open your account',
  }),
  factor_off: (m) => ({
    subject: `Two-factor sign-in is off for ${m.server}`,
    lines: [`Signing in to ${m.server} no longer asks for a code.`, 'If that was not you, change your password now and tell an owner of the tracker.'],
    action: 'Open your account',
  }),
  factor_reset: (m) => ({
    subject: `Your second factor for ${m.server} was reset`,
    lines: [`An owner of ${m.server} reset your second factor and signed you out. Sign in with your password and set it up again.`, 'If you did not ask for that, tell an owner of the tracker.'],
    action: 'Open your account',
  }),
});

const oneLine = (text) => String(text).replace(/[\r\n\u2028\u2029]+/g, ' ').trim();

/** A message as { subject, text, html }. An unknown kind throws. */
export function composeMail(message, texts = {}) {
  const words = texts[message.kind] ?? TEXTS[message.kind];
  if (!words) throw new TypeError(`no mail of the kind ${message.kind}`);
  const { subject, lines, action } = words(message);
  const hello = message.name ? `Hello ${oneLine(message.name)},` : 'Hello,';
  const p = (text) => `<p style="margin:0 0 16px">${text}</p>`;
  return {
    subject: oneLine(subject),
    text: [hello, ...lines, ...(message.url ? [`${action}:\n${message.url}`] : [])].join('\n\n') + '\n',
    html: `<!doctype html><html lang="en"><body style="margin:0;padding:24px;font:16px/1.5 system-ui,sans-serif;color:#1b1f27;background:#ffffff"><div style="max-width:480px">${
      [hello, ...lines].map((line) => p(escapeHtml(line))).join('')}${
      message.url ? `${p(`<a href="${escapeHtml(message.url)}" style="display:inline-block;padding:10px 16px;border-radius:6px;background:#2f4f9e;color:#ffffff;text-decoration:none">${escapeHtml(action)}</a>`)
      }<p style="margin:0;font-size:13px;color:#5f6778">Or open this address:<br>${escapeHtml(message.url)}</p>` : ''}</div></body></html>`,
  };
}

/**
 * createWorker's `accounts.mail` over an Email Service binding: (env) => a
 * sender, or null while the env lacks the binding, so a deploy before the
 * domain is ready has no reset page instead of a broken one.
 */
export function emailSender({ from, binding = 'EMAIL', texts = {} } = {}) {
  if (!(typeof from === 'string' ? from : from?.email)) throw new TypeError('emailSender needs from: the address the mail comes from, or { email, name }.');
  return (env) => (typeof env?.[binding]?.send === 'function'
    ? async (message) => { await env[binding].send({ from, to: message.to, ...composeMail(message, texts) }); }
    : null);
}
