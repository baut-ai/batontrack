// The account pages: sign in, ask for a reset, set a password, the account.
// Pure: each takes what it shows and answers a whole document. They stand
// outside the tracker's shell, since who is reading may not be signed in.
import { escapeHtml } from "./escape.js";
import { trackerStyle } from "./style.js";

let sheet = null;
const style = () => (sheet ??= trackerStyle());

export const hidden = (name, value) => '<input type="hidden" name="' + name + '" value="' + escapeHtml(value) + '">';
export const field = (label, name, attrs, hint = "") =>
  '<label class="field">' + escapeHtml(label) + '<input name="' + name + '" ' + attrs + ">" + (hint ? "<span>" + escapeHtml(hint) + "</span>" : "") + "</label>";
export const button = (text, kind = "primary") => '<button class="btn ' + kind + '" type="submit">' + escapeHtml(text) + "</button>";
export const form = (action, inner) => '<form class="edit" method="post" action="' + escapeHtml(action) + '">' + inner + "</form>";
const note = (notice) => (notice ? '<div class="verdict' + (notice.ok ? "" : " bad") + '" role="' + (notice.ok ? "status" : "alert") + '"><span>' + escapeHtml(notice.text) + "</span></div>" : "");
/** What a new password needs, in words (auth/passwords.js holds the rule). */
export const passwordRule = (min) => "At least " + min + " characters, with a capital letter, a small letter and a digit.";
export const newPassword = (min) => 'type="password" autocomplete="new-password" required minlength="' + min + '"';

/** A page of its own: a title, a notice, a body. */
export function renderAccountShell({ server, title, notice = null, body, wide = false }) {
  return (
    '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<meta name="robots" content="noindex"><title>' + escapeHtml(title + " · " + server) + "</title><style>" + style() + "</style></head><body>" +
    '<main class="account' + (wide ? " wide" : "") + '"><h1>' + escapeHtml(title) + "</h1>" + note(notice) + body + "</main></body></html>"
  );
}

/** Sign in. `forgot` is the reset page's address, or null when the tracker sends no mail. */
export function renderLogin({ server, action, next, email = "", notice, forgot }) {
  return renderAccountShell({
    server, title: "Sign in", notice,
    body: form(action, hidden("next", next) +
      field("Email", "email", 'type="email" autocomplete="username" required maxlength="254" value="' + escapeHtml(email) + '"' + (email ? "" : " autofocus")) +
      field("Password", "password", 'type="password" autocomplete="current-password" required' + (email ? " autofocus" : "")) + button("Sign in")) +
      '<p class="dim">' + (forgot ? '<a href="' + escapeHtml(forgot) + '">Forgot your password?</a>' : "Forgot your password? Ask an owner of the tracker for a link.") + "</p>",
  });
}

/** Ask for a reset link; with `sent`, that it was asked for. */
export function renderForgot({ server, action, login, sent = false, minutes, notice }) {
  const back = '<p><a href="' + escapeHtml(login) + '">Back to sign in</a></p>';
  return renderAccountShell({
    server, title: "Reset your password", notice,
    body: (sent
      ? "<p>If a person here has that address, a link to set a new password is on its way. It works once, for " + minutes + " minutes.</p>"
      : form(action, field("Email", "email", 'type="email" autocomplete="username" required maxlength="254" autofocus') + button("Send the link"))) + back,
  });
}

/** Set a password from a mailed link. */
export function renderSetPassword({ server, action, email, first, min, notice }) {
  return renderAccountShell({
    server, title: first ? "Set your password" : "Set a new password", notice,
    body: form(action, field("Email", "email", 'type="email" autocomplete="username" readonly value="' + escapeHtml(email) + '"') +
      field("New password", "password", newPassword(min) + " autofocus", passwordRule(min)) +
      field("The same again", "again", newPassword(min)) + button("Save the password")),
  });
}

/** A link that no longer works. */
export function renderDeadLink({ server, forgot, login }) {
  return renderAccountShell({
    server, title: "This link does not work",
    body: "<p>It was used already, or its time has passed.</p><p>" +
      (forgot ? '<a href="' + escapeHtml(forgot) + '">Ask for a new one</a>' : "Ask an owner of the tracker for a new one, or ") +
      (forgot ? " or " : "") + '<a href="' + escapeHtml(login) + '">sign in</a>.</p>',
  });
}

const sessionRow = (s) =>
  "<tr><td>" + escapeHtml(s.agent) + (s.current ? ' <span class="label you">this one</span>' : "") + '</td><td class="num">' + escapeHtml(s.created) + '</td><td class="num">' + escapeHtml(s.seen) + "</td></tr>";

/**
 * A person's tokens for their agents: { list: [{ id, label, created, until }],
 * max, days, url, issued }; `issued` { token, until } is one just made, the
 * only time it is shown. `days` are the lives to choose from.
 */
function tokenSection({ base, csrf, hasPassword, tokens }) {
  const { list, max, days, url, issued } = tokens;
  const code = (text) => '<pre><code>' + escapeHtml(text) + "</code></pre>";
  return '<section class="side" id="tokens"><h2 class="section-label">Agent tokens <span class="count">' + list.length + "</span></h2>" +
    (issued
      ? '<div class="verdict" role="status"><span>Copy the token now: it is not shown again. It works until ' + escapeHtml(issued.until) + ".</span></div>" + code(issued.token) +
        "<p>Claude Code, in a terminal:</p>" + code('claude mcp add --transport http tracker ' + url + ' --header "Authorization: Bearer ' + issued.token + '"') +
        "<p>Any other MCP client: the address " + escapeHtml(url) + " and the header <code>Authorization: Bearer</code> with the token.</p>"
      : "<p>For an agent that cannot open a browser to sign in. Whoever holds the token acts as you on this tracker, so keep it out of chats and repositories.</p>") +
    (list.length ? '<div class="table-wrap"><table class="list"><thead><tr><th>Name</th><th>Since</th><th>Until</th><th></th></tr></thead><tbody>' + list.map((t) =>
      "<tr><td>" + escapeHtml(t.label) + '</td><td class="num">' + escapeHtml(t.created) + '</td><td class="num">' + escapeHtml(t.until) + '</td><td><form method="post" action="' + escapeHtml(base + "/account/tokens/revoke") + '">' + csrf + hidden("id", t.id) +
      '<button class="btn danger" type="submit" aria-label="' + escapeHtml("Revoke " + t.label) + '">Revoke</button></form></td></tr>').join("") + "</tbody></table></div>" : "") +
    (!hasPassword ? '<p class="empty">Set a password first: making a token asks for it.</p>'
      : list.length >= max ? '<p class="empty">That is as many as one person has. Revoke one to make another.</p>'
        : form(base + "/account/tokens", csrf + field("Name", "label", 'required maxlength="80" placeholder="Laptop, Claude Code"') +
          '<label class="field">Works for<select name="days">' + days.map((d) => '<option value="' + d + '"' + (d === 90 ? " selected" : "") + ">" + d + " days</option>").join("") + "</select></label>" +
          field("Current password", "current", 'type="password" autocomplete="current-password" required') + '<div class="btnrow">' + button("Make a token") + "</div>")) + "</section>";
}

/**
 * The account. person { name, email, level }; `hasPassword` false offers to
 * set the first one; `sessions` [{ agent, created, seen, current }];
 * `clients` [{ name, since }], let in over OAuth; `tokens` is tokenSection's,
 * or null where a person makes none.
 */
export function renderAccount({ server, base, person, token, hasPassword, factor, sessions, clients, tokens = null, min, notice }) {
  const csrf = hidden("token", token);
  const agents = tokens ? tokenSection({ base, csrf, hasPassword, tokens }) : "";
  const others = sessions.filter((s) => !s.current).length;
  return renderAccountShell({
    server, title: "Your account", notice, wide: true,
    body:
      '<p><a href="' + escapeHtml(base || "/") + '">Back to the tracker</a></p>' +
      (tokens?.issued ? agents : "") +
      '<section class="side"><dl class="fields"><dt>Name</dt><dd>' + escapeHtml(person.name) + "</dd><dt>Email</dt><dd>" + escapeHtml(person.email) + "</dd><dt>Level</dt><dd>" + escapeHtml(person.level) + "</dd></dl></section>" +
      '<section class="side"><h2 class="section-label">Password</h2>' +
      form(base + "/account/password", csrf + '<input type="hidden" autocomplete="username" value="' + escapeHtml(person.email) + '">' +
        (hasPassword ? field("Current password", "current", 'type="password" autocomplete="current-password" required') : "<p>You have no password here yet.</p>") +
        field("New password", "password", newPassword(min), passwordRule(min) + " Saving it signs you out everywhere else and disconnects your clients" + (tokens ? " and agents." : ".")) +
        field("The same again", "again", newPassword(min)) + '<div class="btnrow">' + button(hasPassword ? "Change the password" : "Set the password") + "</div>") + "</section>" +
      '<section class="side"><h2 class="section-label">Two-factor sign-in</h2><p>' + (factor ? "On. " : "Off. ") + '<a href="' + escapeHtml(base + "/account/factor") + '">' + (factor ? "Recovery codes and more" : "Set it up") + "</a></p></section>" +
      '<section class="side"><h2 class="section-label">Signed in <span class="count">' + sessions.length + "</span></h2>" +
      (sessions.length ? '<div class="table-wrap"><table class="list"><thead><tr><th>Browser</th><th>Since</th><th>Last used</th></tr></thead><tbody>' + sessions.map(sessionRow).join("") + "</tbody></table></div>" : '<p class="empty">No session of this tracker\'s own.</p>') +
      '<div class="btnrow account-ends">' + (others ? '<form method="post" action="' + escapeHtml(base + "/account/sessions") + '">' + csrf + button("Sign out everywhere else", "danger") + "</form>" : "") +
      '<form method="post" action="' + escapeHtml(base + "/logout") + '">' + csrf + button("Sign out", "") + "</form></div></section>" +
      '<section class="side"><h2 class="section-label">Connected clients <span class="count">' + clients.length + "</span></h2>" +
      (clients.length ? '<div class="table-wrap"><table class="list"><thead><tr><th>Client</th><th>Since</th></tr></thead><tbody>' + clients.map((c) => "<tr><td>" + escapeHtml(c.name) + '</td><td class="num">' + escapeHtml(c.since) + "</td></tr>").join("") + "</tbody></table></div>" +
        '<div class="btnrow account-ends"><form method="post" action="' + escapeHtml(base + "/account/clients") + '">' + csrf + button("Disconnect them all", "danger") + "</form></div>" : '<p class="empty">No MCP client acts as you.</p>') + "</section>" +
      (tokens?.issued ? "" : agents),
  });
}
