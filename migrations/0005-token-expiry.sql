-- A token may end by itself. One a person makes on their account page always
-- does; an agent's, issued by an owner, has no end unless revoked.
ALTER TABLE agent_tokens ADD COLUMN expires_at TEXT;
