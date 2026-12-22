/**
 * The clients a person let in over OAuth (Claude, Codex, ...): the grants the
 * provider keeps under their id. Whatever ends a person's sessions because
 * the password or the second factor may be in other hands ends these too, or
 * a client let in by a stranger would stay.
 */
const PAGE = 100;

/** Their grants: [{ id, client, since }], newest first; none where the env has no provider. */
export async function listClients(env, participant) {
  const provider = env.OAUTH_PROVIDER;
  if (typeof provider?.listUserGrants !== 'function') return [];
  const grants = [];
  let cursor;
  do {
    const read = await provider.listUserGrants(participant, { limit: PAGE, ...(cursor ? { cursor } : {}) });
    grants.push(...read.items);
    cursor = read.cursor;
  } while (cursor);
  return grants.map((g) => ({ id: g.id, client: g.clientId, since: g.createdAt })).sort((a, b) => b.since - a.since);
}

/** Ends them all: how many. The provider's store may take up to a minute to forget one everywhere. */
export async function endClients(env, participant) {
  const grants = await listClients(env, participant);
  await Promise.all(grants.map((g) => env.OAUTH_PROVIDER.revokeGrant(g.id, participant)));
  return grants.length;
}
