// A team's Worker with accounts over FakeD1, for the tests of its pages: ada
// an owner with a password, cy a member without. `sent` holds the mail.
import { definePolicy } from '../index.js';
import { TOOL_NAMES } from '../mcp.js';
import { FakeD1 } from '../testing.js';
import { handleUi } from '../ui/index.js';
import { createWorker } from '../worker.js';
import { setPassword } from './accounts.js';

export const ORIGIN = 'https://team.test';
export const PASSWORD = 'correct horse battery';
export const NEW = 'staple gravel window';

export class Provider {
  constructor(options) { this.options = options; }
  fetch(request, env, ctx) { return this.options.defaultHandler.fetch(request, env, ctx); }
}

export async function team({ mail = true, accounts = {}, identity, env: extra = {} } = {}) {
  const db = new FakeD1();
  const now = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
  const add = (id, level, email) => db.prepare("INSERT INTO participants (id, type, level, name, email, created_by, created_at) VALUES (?, 'human', ?, ?, ?, 'ada', ?)")
    .bind(id, level, id === 'ada' ? 'Ada <b>' : 'Cy', email, now).run();
  await add('ada', 'owner', 'ada@example.test');
  await add('cy', 'member', 'cy@example.test');
  await setPassword(db, { participant: 'ada', password: PASSWORD, now });
  const sent = [];
  const waiting = [];
  const w = createWorker({
    policy: definePolicy({ api: '1.0', tools: { setFor: () => [...TOOL_NAMES] } }),
    basePath: '/t',
    ...(identity ? { identity } : {}),
    OAuthProvider: Provider,
    pages: { handleUi, ui: {} },
    accounts: { leaked: async (p) => (p === 'leaked leaked leaked' ? 9 : 0), ...(mail ? { mail: () => async (m) => { sent.push(m); } } : {}), ...accounts },
  });
  const env = { PUBLIC_ORIGIN: ORIGIN, DB: db, ...extra };
  const ctx = { waitUntil: (p) => waiting.push(p) };
  const send = (request) => w.fetch(request, env, ctx);
  const get = (path, cookie, headers = {}) => w.fetch(new Request(`${ORIGIN}${path}`, { headers: { ...(cookie ? { Cookie: cookie } : {}), ...headers } }), env, ctx);
  const post = (path, form, cookie, headers = {}) => w.fetch(new Request(`${ORIGIN}${path}`, {
    method: 'POST', body: new URLSearchParams(form), headers: { Origin: ORIGIN, 'CF-Connecting-IP': '192.0.2.1', ...(cookie ? { Cookie: cookie } : {}), ...headers },
  }), env, ctx);
  const enter = async (over = {}) => cookieOf(await post('/t/login', { email: 'ada@example.test', password: PASSWORD, next: '/t', ...over }));
  const settle = () => Promise.all(waiting.splice(0));
  return { db, send, get, post, enter, sent, settle };
}

export const cookieOf = (res) => res.headers.get('set-cookie')?.split(';')[0] ?? null;
export const where = (res) => res.headers.get('location');
export const tokenIn = async (res) => /name="token" value="([0-9a-f]{64})"/.exec(await res.text())[1];
