/** What the account and team pages answer with, and how they read a form. */
const HEADERS = {
  'content-type': 'text/html; charset=utf-8',
  'cache-control': 'no-store',
  'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
  'x-frame-options': 'DENY',
  // A link's secret is in the address: it is told to no other site.
  'referrer-policy': 'same-origin',
};

export const page = (html, status = 200) => new Response(html, { status, headers: HEADERS });
export const text = (status, body) => new Response(body, { status, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' } });
export const goTo = (location, cookie) => new Response(null, { status: 303, headers: { location, 'cache-control': 'no-store', ...(cookie ? { 'set-cookie': cookie } : {}) } });

export const good = (message) => ({ ok: true, text: message });
export const bad = (message) => ({ ok: false, text: message });

/** The posted form; an empty one for a body that is not a form. */
export async function formOf(request) {
  try {
    return await request.formData();
  } catch {
    return new FormData();
  }
}

/** A field of the form as text; '' when it is not there. */
export const field = (form, name) => String(form.get(name) ?? '');
