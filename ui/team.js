// The team page, an owner's: everyone, the invitations that stand, and the
// forms to invite, to add by hand and to change a person. And the page an
// invitation opens. Pure, on the account pages' shell.
import { button, field, form, hidden, newPassword, renderAccountShell } from "./account.js";
import { escapeHtml } from "./escape.js";

const LEVELS = ["member", "viewer", "owner"];
const SAYS = { owner: "manages the team and everything a member does", member: "reads and writes the board", viewer: "only reads" };
const levels = (chosen) => LEVELS.map((l) => '<option value="' + l + '"' + (l === chosen ? " selected" : "") + ">" + l + ": " + SAYS[l] + "</option>").join("");
const level = (name, chosen) => '<label class="field">Level<select name="' + name + '">' + levels(chosen) + "</select></label>";

function stateOf(p) {
  if (p.disabled_at) return "disabled";
  if (p.type === "agent") return "agent, connects with a token";
  if (!p.has_password) return "no password yet";
  return "last here " + (p.seen || "never") + (p.has_factor ? ", two-factor on" : "") + (p.email_verified_at ? "" : ", address not confirmed");
}

const act = (base, csrf, id, verb, text, kind = "") =>
  '<form method="post" action="' + escapeHtml(base + "/team/person") + '">' + csrf + hidden("id", id) + hidden("do", verb) + button(text, kind) + "</form>";

function manage(p, { base, csrf, me }) {
  if (p.disabled_at) return act(base, csrf, p.id, "enable", "Enable");
  const change = p.type === "human"
    ? form(base + "/team/person", csrf + hidden("id", p.id) + hidden("do", "level") + level("level", p.level) + '<div class="btnrow">' + button("Save the level", "") + "</div>") : "";
  return change + '<div class="btnrow">' + (p.type === "human" ? act(base, csrf, p.id, "link", p.has_password ? "Send a reset link" : "Send the password link again") : "") + (p.has_factor && p.id !== me ? act(base, csrf, p.id, "factor", "Reset two-factor") : "") + act(base, csrf, p.id, "disable", "Disable", "danger") + "</div>";
}

const personRow = (p, props) =>
  '<details class="fold"><summary><span class="person"><b>' + escapeHtml(p.name) + "</b>" + (p.id === props.me ? ' <span class="label you">you</span>' : "") + ' <span class="label">' + escapeHtml(p.level) + "</span><br>" +
  '<span class="faint">' + escapeHtml([p.id, p.email, stateOf(p)].filter(Boolean).join(" · ")) + '</span></span></summary><div class="manage">' + manage(p, props) + "</div></details>";

const inviteRow = (i, { base, csrf }) =>
  '<div class="btnrow invite"><span>' + escapeHtml(i.level) + ", " + (i.email ? "for " + escapeHtml(i.email) : "used " + i.uses + " of " + i.max_uses) + '<br><span class="faint">until ' + escapeHtml(i.until) + " UTC, by " + escapeHtml(i.created_by) + "</span></span>" +
  '<form method="post" action="' + escapeHtml(base + "/team/revoke") + '">' + csrf + hidden("id", i.id) + button("End it", "danger") + "</form></div>";

// A link made just now: nothing keeps it, so it is on this answer alone.
const linkBox = (link) => '<section class="side"><h2 class="section-label">The link for ' + escapeHtml(link.whose) + "</h2>" +
  (link.unsent ? "<p>The mail did not go out: pass it on yourself.</p>" : "<p>Pass it on yourself.</p>") +
  '<label class="field">It is shown this once, and works until ' + escapeHtml(link.until) + ' UTC<input readonly value="' + escapeHtml(link.url) + '"></label></section>';

/** The team. `values` re-fills a form that was refused; `link` { url, until, whose, unsent } is one made just now. */
export function renderTeam({ server, base, me, token, people, invites, notice, link, values, mails, defaults }) {
  const csrf = hidden("token", token);
  const props = { base, csrf, me };
  const v = (name, fallback = "") => escapeHtml(values[name] ?? fallback);
  return renderAccountShell({
    server, title: "Team", notice, wide: true,
    body:
      '<p><a href="' + escapeHtml(base || "/") + '">Back to the tracker</a></p>' + (link ? linkBox(link) : "") +
      '<section class="side folds">' + people.map((p) => personRow(p, props)).join("") + "</section>" +
      '<section class="side"><h2 class="section-label">Invite by link</h2>' +
      form(base + "/team/invite", csrf + level("level", values.level) +
        field("For one address (optional)", "email", 'type="email" maxlength="254" value="' + v("email") + '"', mails ? "Given one, the link is mailed there and works for it alone." : "Given one, the link works for it alone.") +
        '<div class="grid2">' + field("Days it works", "days", 'type="number" min="1" max="' + defaults.daysMax + '" value="' + v("days", defaults.days) + '"') +
        field("People who may use it", "uses", 'type="number" min="1" max="' + defaults.usesMax + '" value="' + v("uses", defaults.uses) + '"') + "</div>" +
        '<div class="btnrow">' + button("Make the link") + "</div>") + "</section>" +
      '<section class="side"><h2 class="section-label">Add by hand</h2>' +
      form(base + "/team/add", csrf + field("Name", "name", 'required maxlength="80" autocomplete="off" value="' + v("name") + '"') +
        field("Email", "email", 'type="email" required maxlength="254" autocomplete="off" value="' + v("person") + '"', "They get a link to set their password" + (mails ? " by mail." : ", which you pass on.")) +
        level("level", values.as) + '<div class="btnrow">' + button("Add the person") + "</div>") + "</section>" +
      '<section class="side"><h2 class="section-label">Invitations <span class="count">' + invites.length + "</span></h2>" +
      (invites.length ? invites.map((i) => inviteRow(i, props)).join("") : '<p class="empty">None stands.</p>') + "</section>",
  });
}

/** The page of an invitation { level, email, by }. */
export function renderInvite({ server, action, invite, login, min, notice, values = {} }) {
  const email = invite.email ?? values.email ?? "";
  return renderAccountShell({
    server, title: "Join " + server, notice,
    body: "<p>" + escapeHtml(invite.by) + " invites you as " + (invite.level === "owner" ? "an " : "a ") + "<b>" + escapeHtml(invite.level) + "</b>: " + SAYS[invite.level] + ".</p>" +
      form(action, field("Your name", "name", 'required maxlength="80" autocomplete="name" value="' + escapeHtml(values.name ?? "") + '"') +
        field("Email", "email", 'type="email" required maxlength="254" autocomplete="username" value="' + escapeHtml(email) + '"' + (invite.email ? " readonly" : "")) +
        field("Password", "password", newPassword(min), "At least " + min + " characters. A few unrelated words work well.") +
        field("The same again", "again", newPassword(min)) + button("Join")) +
      '<p class="dim">Have an account already? <a href="' + escapeHtml(login) + '">Sign in</a>.</p>',
  });
}
