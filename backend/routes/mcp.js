/**
 * The address AI apps connect to (services/mcpServer.js) and the sign-in endpoints they
 * use on the way (services/mcpAuth.js). Mounted at the root, before the /api rate limit:
 *   POST /mcp                                          the MCP endpoint (Bearer token)
 *   GET  /.well-known/oauth-protected-resource[/mcp]   who signs people in
 *   GET  /.well-known/oauth-authorization-server       where the steps below are
 *   POST /oauth/register                               an app registers itself
 *   POST /oauth/token                                  code or refresh token for new tokens
 * The person approves the app on the frontend's /connect-app page (routes/mcpConnections.js).
 */

const express = require('express');
const auth = require('../services/mcpAuth');
const server = require('../services/mcpServer');
const { appUrl } = require('../services/mailer');
const { rateLimiter } = require('../middleware/rateLimiter');
const { getOrgIdsForUser } = require('../utils/orgContext');
const { backendUrl } = require('../utils/backendUrl');
const log = require('../utils/log');

const router = express.Router();
const byIp = (req) => `ip:${req.ip}`;
// Hosted apps send everyone's requests from a few addresses, so the per-address limits are roomy.
const oauthLimiter = rateLimiter({ max: 120, keyGenerator: byIp });
const unknownCallerLimiter = rateLimiter({ max: 600, keyGenerator: byIp });
const callLimiter = rateLimiter({ max: 60, message: 'Too many requests, please wait a minute', keyGenerator: (req) => `mcp:${req.mcp.connectionId}` });

const APP_ORIGINS = ['https://claude.ai', 'https://claude.com', 'https://chatgpt.com'];

router.get(['/.well-known/oauth-protected-resource', '/.well-known/oauth-protected-resource/mcp'], (_req, res) => {
  const base = backendUrl();
  res.json({
    resource: `${base}/mcp`,
    authorization_servers: [base],
    scopes_supported: ['read'],
    bearer_methods_supported: ['header'],
    resource_name: 'Entomate',
  });
});

router.get('/.well-known/oauth-authorization-server', (_req, res) => {
  const base = backendUrl();
  res.json({
    issuer: base,
    authorization_endpoint: `${appUrl()}/connect-app`,
    token_endpoint: `${base}/oauth/token`,
    registration_endpoint: `${base}/oauth/register`,
    scopes_supported: ['read'],
    response_types_supported: ['code'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    token_endpoint_auth_methods_supported: ['none'],
    code_challenge_methods_supported: ['S256'],
    authorization_response_iss_parameter_supported: true,
  });
});

const oauthStep = (step, status, run) => async (req, res) => {
  res.set('Cache-Control', 'no-store');
  try {
    res.status(status).json(await run(req.body));
  } catch (error) {
    if (error instanceof auth.OAuthError) return res.status(error.status).json({ error: error.code, error_description: error.message });
    log.error(`[MCP] ${step} error:`, { error: error.message || error });
    res.status(500).json({ error: 'server_error' });
  }
};

router.post('/oauth/register', oauthLimiter, oauthStep('register', 201, auth.registerClient));
router.post('/oauth/token', oauthLimiter, oauthStep('token', 200, (body) => auth.exchange(body)));

async function requireConnection(req, res, next) {
  const origin = req.get('origin');
  if (origin && origin !== appUrl() && !APP_ORIGINS.includes(origin)) return res.status(403).json({ error: 'Origin not allowed' });
  try {
    const [, token] = /^Bearer (.+)$/i.exec(req.get('authorization') || '') || [];
    req.mcp = await auth.userForToken(token);
    if (req.mcp) return next();
    res.set('WWW-Authenticate', `Bearer resource_metadata="${backendUrl()}/.well-known/oauth-protected-resource/mcp", scope="read"${token ? ', error="invalid_token"' : ''}`);
    res.status(401).json({ error: 'Sign in to Entomate to use this connection.' });
  } catch (error) {
    log.error('[MCP] token check error:', { error: error.message || error });
    res.status(500).json({ error: 'Internal server error' });
  }
}

router.post('/mcp', unknownCallerLimiter, requireConnection, callLimiter, async (req, res) => {
  try {
    const caller = { userId: req.mcp.userId, orgIds: await getOrgIdsForUser(req.mcp.userId) };
    const { status, body } = await server.handle(req.body, caller, (name) => req.get(name));
    if (!body) return res.status(status).end();
    res.status(status).json(body);
  } catch (error) {
    log.error('[MCP] request error:', { error: error.message || error });
    res.status(500).json({ jsonrpc: '2.0', id: null, error: { code: -32603, message: 'Internal error' } });
  }
});

// No event stream and no sessions: a GET or DELETE has nothing to act on.
router.all('/mcp', (_req, res) => res.set('Allow', 'POST').status(405).json({ error: 'Method not allowed' }));

module.exports = router;
