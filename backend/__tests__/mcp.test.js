const mockDb = { current: null };
jest.mock('../config/supabase', () => ({ supabase: { from: (table) => mockDb.current.from(table) } }));

const { createHash } = require('node:crypto');
const express = require('express');
const request = require('supertest');
const { fakeSupabase } = require('./fixtures/fakeSupabase');

process.env.FRONTEND_URL = 'https://app.example.com';
process.env.RENDER_EXTERNAL_URL = 'https://api.example.com';
const auth = require('../services/mcpAuth');
const { TOOL_LIST } = require('../services/mcpServer');
const { TOOLS } = require('../services/entoAi/tools');
const { _clearCache } = require('../utils/orgContext');

const USER = '33333333-3333-4333-8333-333333333333';
const ORG = '11111111-1111-4111-8111-111111111111';
const OTHER_ORG = '99999999-9999-4999-8999-999999999999';
const MINE = '22222222-2222-4222-8222-222222222222';
const THEIRS = '66666666-6666-4666-8666-666666666666';
const CALLBACK = 'https://claude.ai/api/mcp/auth_callback';
const VERIFIER = 'v'.repeat(50);
const CHALLENGE = createHash('sha256').update(VERIFIER).digest('base64url');

let app;
beforeEach(() => {
  _clearCache();
  mockDb.current = fakeSupabase({
    org_members: [{ org_id: ORG, user_id: USER, role: 'owner' }],
    meetings: [
      { id: MINE, org_id: ORG, title: 'Mine', transcript: 'a'.repeat(20001) },
      { id: THEIRS, org_id: OTHER_ORG, title: 'Theirs', transcript: 'secret words' },
    ],
  });
  app = express();
  app.use(express.json());
  app.use(express.urlencoded({ extended: true }));
  app.use(require('../routes/mcp'));
});

const register = (uris = [CALLBACK]) => request(app).post('/oauth/register').send({ client_name: 'Claude', redirect_uris: uris });
const codeFor = async (clientId, redirectUri = CALLBACK) => new URL(await auth.approve(USER, {
  clientId, redirectUri, codeChallenge: CHALLENGE, codeChallengeMethod: 'S256', state: 'abc', issuer: 'https://api.example.com',
})).searchParams;
const token = (fields) => request(app).post('/oauth/token').type('form').send(fields);
async function connect() {
  const { body: client } = await register();
  const code = (await codeFor(client.client_id)).get('code');
  const { body } = await token({ grant_type: 'authorization_code', code, client_id: client.client_id, redirect_uri: CALLBACK, code_verifier: VERIFIER });
  return { client, code, tokens: body };
}
const rpc = (access, body, headers = {}) => request(app).post('/mcp').set({ Authorization: `Bearer ${access}`, ...headers }).send({ jsonrpc: '2.0', id: 1, ...body });

describe('sign-in', () => {
  test('no token: 401 that points at the metadata, which points at the approval page', async () => {
    const res = await request(app).post('/mcp').send({ jsonrpc: '2.0', id: 1, method: 'initialize' });
    expect(res.status).toBe(401);
    expect(res.headers['www-authenticate']).toContain('resource_metadata="https://api.example.com/.well-known/oauth-protected-resource/mcp"');
    const resource = (await request(app).get('/.well-known/oauth-protected-resource/mcp')).body;
    expect(resource).toMatchObject({ resource: 'https://api.example.com/mcp', authorization_servers: ['https://api.example.com'] });
    const server = (await request(app).get('/.well-known/oauth-authorization-server')).body;
    expect(server).toMatchObject({ issuer: 'https://api.example.com', authorization_endpoint: 'https://app.example.com/connect-app', code_challenge_methods_supported: ['S256'] });
  });

  test('approve, swap the code, call, refresh', async () => {
    const { client, tokens } = await connect();
    expect(tokens).toMatchObject({ token_type: 'Bearer', expires_in: 3600 });
    expect((await rpc(tokens.access_token, { method: 'ping' })).status).toBe(200);
    const next = await token({ grant_type: 'refresh_token', refresh_token: tokens.refresh_token, client_id: client.client_id });
    expect(next.status).toBe(200);
    expect((await rpc(tokens.access_token, { method: 'ping' })).status).toBe(401);
    expect((await rpc(next.body.access_token, { method: 'ping' })).status).toBe(200);
    const replay = await token({ grant_type: 'refresh_token', refresh_token: tokens.refresh_token, client_id: client.client_id });
    expect(replay.body.error).toBe('invalid_grant');
  });

  test('names only the workspaces this person belongs to', async () => {
    mockDb.current = fakeSupabase({ org_members: [
      { org_id: ORG, user_id: USER, tenant_organizations: { name: 'Mine' } },
      { org_id: OTHER_ORG, user_id: 'someone-else', tenant_organizations: { name: 'Theirs' } },
    ] });
    expect(await auth.workspaceNames(USER)).toEqual(['Mine']);
  });

  test('secrets are stored only as hashes', async () => {
    const { code, tokens } = await connect();
    const stored = JSON.stringify(mockDb.current.tables.mcp_connections);
    for (const value of [code, tokens.access_token, tokens.refresh_token]) expect(stored).not.toContain(value);
  });

  test('a code works once, with its own app, address and verifier', async () => {
    const { client, code } = await connect();
    const good = { grant_type: 'authorization_code', client_id: client.client_id, redirect_uri: CALLBACK, code_verifier: VERIFIER };
    expect((await token({ ...good, code })).body.error).toBe('invalid_grant');
    const { body: other } = await register();
    for (const wrong of [{ code_verifier: 'w'.repeat(50) }, { client_id: other.client_id }, { redirect_uri: 'https://evil.example' }]) {
      const fresh = (await codeFor(client.client_id)).get('code');
      expect((await token({ ...good, code: fresh, ...wrong })).body.error).toBe('invalid_grant');
    }
  });

  test('two swaps of one code at the same moment: only one wins', async () => {
    const { body: client } = await register();
    const code = (await codeFor(client.client_id)).get('code');
    const swap = { grant_type: 'authorization_code', code, client_id: client.client_id, redirect_uri: CALLBACK, code_verifier: VERIFIER };
    const results = await Promise.allSettled([auth.exchange(swap), auth.exchange(swap)]);
    expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
  });

  test('expired code and expired access token are refused', async () => {
    const { body: client } = await register();
    const code = (await codeFor(client.client_id)).get('code');
    await expect(auth.exchange({ grant_type: 'authorization_code', code, client_id: client.client_id, redirect_uri: CALLBACK, code_verifier: VERIFIER }, Date.now() + 6 * 60000))
      .rejects.toMatchObject({ code: 'invalid_grant' });
    const { tokens } = await connect();
    expect(await auth.userForToken(tokens.access_token, Date.now() + 61 * 60000)).toBeNull();
  });

  test('return addresses: registered only, any port on the person\'s own computer', async () => {
    for (const bad of ['javascript:alert(1)', 'http://example.com/cb', 'https://a.co/#x', 'data:text/html,x']) {
      expect((await register([bad])).status).toBe(400);
    }
    const { redirectAllowed } = auth._internal;
    expect(redirectAllowed(['http://localhost/callback'], 'http://localhost:3118/callback')).toBe(true);
    expect(redirectAllowed(['http://localhost/callback'], 'http://localhost:3118/other')).toBe(false);
    expect(redirectAllowed([CALLBACK], 'https://claude.ai:444/api/mcp/auth_callback')).toBe(false);
    const { body: client } = await register();
    await expect(auth.readRequest({ clientId: client.client_id, redirectUri: 'https://evil.example/cb' })).rejects.toMatchObject({ status: 400 });
    expect(await auth.readRequest({ clientId: client.client_id, redirectUri: CALLBACK })).toEqual({ name: 'Claude', host: 'claude.ai', local: false });
  });

  test('approval returns state and issuer, and needs S256', async () => {
    const { body: client } = await register();
    const back = await codeFor(client.client_id);
    expect([back.get('state'), back.get('iss')]).toEqual(['abc', 'https://api.example.com']);
    await expect(auth.approve(USER, { clientId: client.client_id, redirectUri: CALLBACK, codeChallenge: CHALLENGE, codeChallengeMethod: 'plain' })).rejects.toMatchObject({ code: 'invalid_request' });
  });

  test('disconnect stops access at once, and only for your own connection', async () => {
    const { client, tokens } = await connect();
    const [{ id }] = await auth.listConnections(USER);
    expect(await auth.disconnect(ORG, id)).toBe(false);
    expect(await auth.disconnect(USER, id)).toBe(true);
    expect((await rpc(tokens.access_token, { method: 'ping' })).status).toBe(401);
    expect((await token({ grant_type: 'refresh_token', refresh_token: tokens.refresh_token, client_id: client.client_id })).body.error).toBe('invalid_grant');
    expect(await auth.listConnections(USER)).toEqual([]);
  });
});

describe('protocol', () => {
  let access;
  beforeEach(async () => { access = (await connect()).tokens.access_token; });
  const modern = (method, params = {}, headers = {}) => rpc(access, {
    method, params: { ...params, _meta: { 'io.modelcontextprotocol/protocolVersion': '2026-07-28' } },
  }, { 'MCP-Protocol-Version': '2026-07-28', 'Mcp-Method': method, ...headers });

  test('handshake era: initialize, notification, list', async () => {
    const init = await rpc(access, { method: 'initialize', params: { protocolVersion: '2025-06-18' } });
    expect(init.body.result).toMatchObject({ protocolVersion: '2025-06-18', capabilities: { tools: {} } });
    const note = await request(app).post('/mcp').set('Authorization', `Bearer ${access}`).send({ jsonrpc: '2.0', method: 'notifications/initialized' });
    expect(note.status).toBe(202);
    const list = await rpc(access, { method: 'tools/list' }, { 'MCP-Protocol-Version': '2025-06-18' });
    expect(list.body.result.tools).toHaveLength(9);
    expect(list.body.result.resultType).toBeUndefined();
    expect((await request(app).get('/mcp')).status).toBe(405);
  });

  test('per-request era: discover, headers must match, unknown version', async () => {
    const found = await modern('server/discover');
    expect(found.body.result).toMatchObject({ resultType: 'complete', supportedVersions: expect.arrayContaining(['2026-07-28', '2025-11-25']) });
    const call = await modern('tools/call', { name: 'get_transcript', arguments: { meeting_id: MINE } }, { 'Mcp-Name': 'other' });
    expect([call.status, call.body.error.code]).toEqual([400, -32020]);
    const missing = await modern('nope/nope');
    expect([missing.status, missing.body.error.code]).toEqual([404, -32601]);
    const old = await rpc(access, { method: 'tools/list', params: { _meta: { 'io.modelcontextprotocol/protocolVersion': '1900-01-01' } } });
    expect([old.status, old.body.error.code]).toEqual([400, -32022]);
  });

  test('a page from another site cannot call it', async () => {
    expect((await rpc(access, { method: 'ping' }, { Origin: 'https://evil.example' })).status).toBe(403);
  });
});

describe('tools', () => {
  const call = async (access, name, args) => {
    const res = await rpc(access, { method: 'tools/call', params: { name, arguments: args } });
    return { ...res.body.result, data: res.body.result && JSON.parse(res.body.result.content[0].text) };
  };

  test('a transcript comes in pages', async () => {
    const { tokens } = await connect();
    const first = await call(tokens.access_token, 'get_transcript', { meeting_id: MINE });
    expect(first.data).toMatchObject({ found: true, totalChars: 20001, nextOffset: 20000 });
    const rest = await call(tokens.access_token, 'get_transcript', { meeting_id: MINE, offset: 20000 });
    expect(rest.data).toMatchObject({ transcript: 'a', nextOffset: null });
  });

  test('another workspace\'s meeting is not found; leaving the workspace ends access', async () => {
    const { tokens } = await connect();
    for (const name of ['get_transcript', 'get_meeting']) {
      expect((await call(tokens.access_token, name, { meeting_id: THEIRS })).data).toEqual({ found: false });
    }
    mockDb.current.tables.org_members.length = 0;
    expect((await call(tokens.access_token, 'get_transcript', { meeting_id: MINE })).data).toEqual({ found: false });
  });

  test('bad input is a tool error; an unlisted tool is refused', async () => {
    const { tokens } = await connect();
    expect((await call(tokens.access_token, 'get_transcript', { meeting_id: 'x' })).isError).toBe(true);
    const res = await rpc(tokens.access_token, { method: 'tools/call', params: { name: 'get_calendar', arguments: {} } });
    expect(res.body.error.code).toBe(-32602);
  });

  // These run on the service-role client, so the org filter is the only tenant fence.
  test.each(TOOL_LIST.map((t) => t.name).filter((n) => TOOLS[n]))('%s puts the org filter on every query', async (name) => {
    const seen = [];
    const db = { from(table) {
      const entry = { table, scoped: false };
      seen.push(entry);
      const done = { data: null, error: null, count: 0 };
      const q = new Proxy({}, { get: (_t, prop) => {
        if (prop === 'then') {
          const data = entry.single ? { id: MINE, org_id: ORG, settings: {} } : [];
          return (ok, bad) => Promise.resolve({ ...done, data }).then(ok, bad);
        }
        return (column, value) => {
          if (prop === 'in' && column === 'org_id') entry.scoped = Array.isArray(value) && value.every((v) => v === ORG);
          if (prop === 'maybeSingle' || prop === 'single') entry.single = true;
          return q;
        };
      } });
      return q;
    } };
    const args = { query: 'budget', meeting_id: MINE, task_id: MINE, project_id: MINE };
    await TOOLS[name].run(args, { db, orgIds: [ORG], userId: USER });
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.filter((s) => !s.scoped)).toEqual([]);
  });
});
