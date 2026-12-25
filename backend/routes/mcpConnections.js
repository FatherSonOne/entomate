/**
 * The signed-in person's side of AI app connections, mounted at /api/mcp-connections.
 *   GET    /          { url, connections }: the address to paste, and the apps connected now
 *   GET    /request   the app behind a sign-in request and the workspaces it would read, for /connect-app
 *   POST   /approve   allow it; answers with the address to send the browser to
 *   DELETE /:id       disconnect an app at once
 */

const express = require('express');
const { authenticate } = require('../middleware/auth');
const auth = require('../services/mcpAuth');
const { backendUrl } = require('../utils/backendUrl');
const log = require('../utils/log');

const router = express.Router();

const handle = (action, run) => async (req, res) => {
  try {
    const data = await run(req);
    if (data === null) return res.status(404).json({ success: false, error: 'Connection not found' });
    res.json({ success: true, data });
  } catch (error) {
    if (error instanceof auth.OAuthError) return res.status(error.status).json({ success: false, error: error.message });
    log.error(`[McpConnections] ${action} error:`, { error: error.message || error });
    res.status(500).json({ success: false, error: 'Internal server error' });
  }
};

router.get('/', authenticate, handle('list', async (req) => ({
  url: `${backendUrl()}/mcp`, connections: await auth.listConnections(req.user.id),
})));
router.get('/request', authenticate, handle('request', async (req) => ({
  ...await auth.readRequest({ clientId: req.query.client_id, redirectUri: req.query.redirect_uri }),
  workspaces: await auth.workspaceNames(req.user.id),
})));
router.post('/approve', authenticate, handle('approve', async (req) => ({
  redirect: await auth.approve(req.user.id, {
    clientId: req.body?.client_id,
    redirectUri: req.body?.redirect_uri,
    codeChallenge: req.body?.code_challenge,
    codeChallengeMethod: req.body?.code_challenge_method,
    state: req.body?.state,
    issuer: backendUrl(),
  }),
})));
router.delete('/:id', authenticate, handle('disconnect', async (req) => (
  (await auth.disconnect(req.user.id, req.params.id)) ? { disconnected: true } : null
)));

module.exports = router;
