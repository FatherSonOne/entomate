/**
 * Sign-in for AI apps that connect to Entomate's MCP endpoint (Claude, ChatGPT, Claude Code).
 *
 * OAuth 2.1, public clients only: an app registers itself, sends the person to our
 * /connect-app page, and swaps the one-time code (PKCE S256) for a one-hour access token and
 * a rotating refresh token. Codes and tokens are random and stored as sha256 only.
 */

const { createHash, randomBytes, timingSafeEqual } = require('node:crypto');
const { supabase } = require('../config/supabase');

const CODE_MS = 5 * 60 * 1000;
const ACCESS_MS = 60 * 60 * 1000;
const REFRESH_MS = 90 * 24 * 60 * 60 * 1000;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CHALLENGE_RE = /^[A-Za-z0-9_-]{43}$/;
const VERIFIER_RE = /^[A-Za-z0-9._~-]{43,128}$/;
const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);

class OAuthError extends Error {
  constructor(code, message, status = 400) { super(message); this.code = code; this.status = status; }
}

const sha256 = (value) => createHash('sha256').update(value).digest('hex');
const secret = () => randomBytes(32).toString('base64url');
const later = (ms, now = Date.now()) => new Date(now + ms).toISOString();

function parseRedirect(value) {
  if (typeof value !== 'string' || value.length > 2000) return null;
  let url;
  try { url = new URL(value); } catch { return null; }
  if (url.hash || url.username || url.password) return null;
  if (url.protocol === 'https:' || (url.protocol === 'http:' && LOOPBACK.has(url.hostname))) return url;
  return null;
}

/** Exact match, except that an app on the person's own computer may use any port (RFC 8252). */
function redirectAllowed(registered, requested) {
  const want = parseRedirect(requested);
  if (!want) return false;
  if (registered.includes(requested)) return true;
  if (want.protocol !== 'http:') return false;
  return registered.some((item) => {
    const have = parseRedirect(item);
    return have?.protocol === 'http:' && have.hostname === want.hostname
      && have.pathname === want.pathname && have.search === want.search;
  });
}

async function registerClient(body) {
  const uris = Array.isArray(body?.redirect_uris) ? body.redirect_uris : [];
  if (!uris.length || uris.length > 10 || !uris.every(parseRedirect)) {
    throw new OAuthError('invalid_redirect_uri', 'redirect_uris must be https addresses, or http on this computer');
  }
  // eslint-disable-next-line no-control-regex
  const name = (typeof body.client_name === 'string' ? body.client_name : '').replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, 80) || 'Unnamed app';
  const { data, error } = await supabase.from('mcp_clients').insert({ name, redirect_uris: uris }).select('id, created_at').single();
  if (error) throw error;
  return {
    client_id: data.id,
    client_id_issued_at: Math.floor(Date.parse(data.created_at) / 1000),
    client_name: name,
    redirect_uris: uris,
    grant_types: ['authorization_code', 'refresh_token'],
    response_types: ['code'],
    token_endpoint_auth_method: 'none',
  };
}

/** The app behind an authorize request. Throws before anything is sent to an unregistered address. */
async function readRequest({ clientId, redirectUri }) {
  if (typeof clientId !== 'string' || !UUID_RE.test(clientId)) throw new OAuthError('invalid_client', 'This app is not registered.');
  const { data, error } = await supabase.from('mcp_clients').select('id, name, redirect_uris').eq('id', clientId).maybeSingle();
  if (error) throw error;
  if (!data) throw new OAuthError('invalid_client', 'This app is not registered.');
  if (!redirectAllowed(data.redirect_uris, redirectUri)) throw new OAuthError('invalid_redirect_uri', 'This app asked to return to an address it did not register.');
  const url = parseRedirect(redirectUri);
  return { name: data.name, host: url.host, local: url.protocol === 'http:' };
}

/** Names of the workspaces an app would be able to read for this person. */
async function workspaceNames(userId) {
  const { data, error } = await supabase.from('org_members').select('org_id, tenant_organizations(name)').eq('user_id', userId);
  if (error) throw error;
  return (data || []).map((row) => row.tenant_organizations?.name).filter(Boolean).sort();
}

/** The signed-in person allowed the app: store a one-time code and return where to send them. */
async function approve(userId, { clientId, redirectUri, codeChallenge, codeChallengeMethod, state, issuer }) {
  await readRequest({ clientId, redirectUri });
  if (codeChallengeMethod !== 'S256' || typeof codeChallenge !== 'string' || !CHALLENGE_RE.test(codeChallenge)) {
    throw new OAuthError('invalid_request', 'This app did not send the security check we need (PKCE S256).');
  }
  const code = secret();
  const { error } = await supabase.from('mcp_connections').insert({
    user_id: userId, client_id: clientId, redirect_uri: redirectUri, code_challenge: codeChallenge,
    code_hash: sha256(code), code_expires_at: later(CODE_MS),
  });
  if (error) throw error;
  const back = new URL(redirectUri);
  back.searchParams.set('code', code);
  if (typeof state === 'string' && state) back.searchParams.set('state', state);
  back.searchParams.set('iss', issuer);
  return back.toString();
}

/**
 * Give a connection fresh tokens. `match` pins the old code or refresh token in the update
 * itself, so of two requests racing with the same one, only the first gets tokens.
 */
async function issue(id, match) {
  const access = secret();
  const refresh = secret();
  let query = supabase.from('mcp_connections').update({
    code_hash: null, code_expires_at: null,
    access_hash: sha256(access), access_expires_at: later(ACCESS_MS),
    refresh_hash: sha256(refresh), refresh_expires_at: later(REFRESH_MS),
  }).eq('id', id).is('revoked_at', null);
  for (const [column, value] of Object.entries(match)) query = query.eq(column, value);
  const { data, error } = await query.select('id').maybeSingle();
  if (error) throw error;
  if (!data) throw new OAuthError('invalid_grant', 'This sign-in was already used.');
  return { access_token: access, token_type: 'Bearer', expires_in: ACCESS_MS / 1000, refresh_token: refresh, scope: 'read' };
}

function verifierMatches(verifier, challenge) {
  if (typeof verifier !== 'string' || !VERIFIER_RE.test(verifier)) return false;
  const got = Buffer.from(createHash('sha256').update(verifier).digest('base64url'));
  const want = Buffer.from(challenge);
  return got.length === want.length && timingSafeEqual(got, want);
}

async function exchange(body, now = Date.now()) {
  const grant = body?.grant_type;
  if (grant !== 'authorization_code' && grant !== 'refresh_token') throw new OAuthError('unsupported_grant_type', 'Unsupported grant type');
  const isCode = grant === 'authorization_code';
  const given = isCode ? body.code : body.refresh_token;
  if (typeof given !== 'string' || !given) throw new OAuthError('invalid_request', isCode ? 'code is required' : 'refresh_token is required');
  const column = isCode ? 'code_hash' : 'refresh_hash';
  const { data: row, error } = await supabase.from('mcp_connections')
    .select('id, client_id, redirect_uri, code_challenge, code_expires_at, refresh_expires_at')
    .eq(column, sha256(given)).is('revoked_at', null).maybeSingle();
  if (error) throw error;
  const expires = isCode ? row?.code_expires_at : row?.refresh_expires_at;
  const valid = row && row.client_id === body.client_id && Date.parse(expires) > now
    && (!isCode || ((body.redirect_uri === undefined || row.redirect_uri === body.redirect_uri) && verifierMatches(body.code_verifier, row.code_challenge)));
  if (!valid) throw new OAuthError('invalid_grant', 'This sign-in has expired or is not valid. Connect again.');
  return issue(row.id, { [column]: sha256(given) });
}

/** The person behind an access token, or null. */
async function userForToken(token, now = Date.now()) {
  if (typeof token !== 'string' || !CHALLENGE_RE.test(token)) return null;
  const { data, error } = await supabase.from('mcp_connections').select('id, user_id, access_expires_at, last_used_at')
    .eq('access_hash', sha256(token)).is('revoked_at', null).maybeSingle();
  if (error) throw error;
  if (!data || !(Date.parse(data.access_expires_at) > now)) return null;
  // "Last used" is for a person to read, so once every five minutes is enough.
  if (!data.last_used_at || now - Date.parse(data.last_used_at) > 5 * 60 * 1000) {
    await supabase.from('mcp_connections').update({ last_used_at: new Date(now).toISOString() }).eq('id', data.id);
  }
  return { userId: data.user_id, connectionId: data.id };
}

async function listConnections(userId, now = Date.now()) {
  const { data, error } = await supabase.from('mcp_connections')
    .select('id, redirect_uri, created_at, last_used_at, refresh_expires_at, mcp_clients(name)')
    .eq('user_id', userId).is('revoked_at', null).not('refresh_hash', 'is', null)
    .order('created_at', { ascending: false });
  if (error) throw error;
  return (data || []).filter((row) => Date.parse(row.refresh_expires_at) > now).map((row) => ({
    id: row.id,
    name: row.mcp_clients?.name || 'Unnamed app',
    host: parseRedirect(row.redirect_uri)?.hostname || '',
    createdAt: row.created_at,
    lastUsedAt: row.last_used_at,
  }));
}

async function disconnect(userId, id) {
  if (!UUID_RE.test(String(id))) return false;
  const { data, error } = await supabase.from('mcp_connections').update({ revoked_at: new Date().toISOString() })
    .eq('id', id).eq('user_id', userId).is('revoked_at', null).select('id').maybeSingle();
  if (error) throw error;
  return Boolean(data);
}

module.exports = {
  OAuthError, registerClient, readRequest, workspaceNames, approve, exchange, userForToken, listConnections, disconnect,
  _internal: { redirectAllowed, parseRedirect, sha256 },
};
