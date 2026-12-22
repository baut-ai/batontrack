// The second factor's pages: the code a sign-in asks for, and on the account
// the set-up, the recovery codes and turning it off.
import { button, field, form, hidden, renderAccountShell } from "./account.js";
import { escapeHtml } from "./escape.js";
import { qrSvg } from "./qr.js";

const back = (base) => '<p><a href="' + escapeHtml(base + "/account") + '">Back to your account</a></p>';
const code = (label, hint = "", focus = false) => field(label, "code", 'required maxlength="20" autocomplete="one-time-code" autocapitalize="characters" spellcheck="false"' + (focus ? " autofocus" : ""), hint);
const current = () => field("Current password", "current", 'type="password" autocomplete="current-password" required');
const side = (title, inner) => '<section class="side"><h2 class="section-label">' + title + "</h2>" + inner + "</section>";

/** The second step of a sign-in. */
export function renderCode({ server, action, next, login, notice }) {
  return renderAccountShell({
    server, title: "Your code", notice,
    body: form(action, hidden("next", next) + code("Code from your authenticator app", "Or one of your recovery codes.", true) + button("Sign in")) +
      '<p class="dim">Lost both? Ask an owner of the tracker to reset your second factor. <a href="' + escapeHtml(login) + '">Start again</a></p>',
  });
}

/** The recovery codes, on the answer that made them alone. */
export function renderRecoveryCodes({ server, base, codes }) {
  return renderAccountShell({
    server, title: "Your recovery codes", notice: { ok: true, text: "Two-factor sign-in is on." },
    body: "<p>Keep these where you keep your passwords. Each signs you in once when you do not have the app. They are not shown again.</p>" +
      '<ul class="codes">' + codes.map((c) => '<li class="key">' + escapeHtml(c) + "</li>").join("") + "</ul>" + back(base),
  });
}

/**
 * The second factor of the person signed in. factor { on, left }; `setup`
 * { uri, secret } while a set-up waits for its first code; `required` when
 * the tracker asks everyone at this level for one.
 */
export function renderFactor({ server, base, token, factor, setup, required, hasPassword, notice }) {
  const csrf = hidden("token", token);
  const to = (path) => base + "/account/factor/" + path;
  const must = required && !factor.on ? "<p>This tracker asks you for a second factor. Set it up to go on.</p>" : "";
  let body;
  if (factor.on) {
    body = side("On", "<p>Signing in asks for a code from your app. Recovery codes left: " + factor.left + ".</p>") +
      side("New recovery codes", form(to("codes"), csrf + code("Code from the app", "The codes you have now stop working.") + '<div class="btnrow">' + button("Make new codes", "") + "</div>")) +
      (required ? "" : side("Turn it off", form(to("off"), csrf + current() + code("Code from the app, or a recovery code") + '<div class="btnrow">' + button("Turn it off", "danger") + "</div>")));
  } else if (setup) {
    body = side("Scan this with your authenticator app", qrSvg(setup.uri, "QR code for an authenticator app") +
      "<p>Or type the secret in: <span class=\"key secret\">" + escapeHtml(setup.secret.match(/.{1,4}/g).join(" ")) + "</span></p>" +
      form(to("confirm"), csrf + code("The code it shows", "", true) + '<div class="btnrow">' + button("Turn it on") + "</div>"));
  } else if (!hasPassword) body = '<p class="empty">Set a password first: the second factor goes with it.</p>';
  else body = side("Off", "<p>With it on, signing in also asks for a code from an app on your phone, so a password alone is not enough.</p>" + form(to("start"), csrf + current() + '<div class="btnrow">' + button("Set it up") + "</div>"));
  return renderAccountShell({ server, title: "Two-factor sign-in", notice, wide: true, body: back(base) + must + body });
}
