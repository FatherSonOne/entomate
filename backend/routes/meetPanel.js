/**
 * The panel inside Google Meet, mounted at /api/meet-panel.
 *   POST /session                        a one-time code that signs the panel in as the caller
 *   GET  /bot?workspaceId=&code=         this call's bot, polled
 *   GET  /context?workspaceId=&code=     last meeting, its decisions and what is still open
 * Sending, stopping, pausing and marking use the ordinary /api/admin/bots routes.
 */

const express = require('express');
const { authenticate, authorizeOrgRole } = require('../middleware/auth');
const { rateLimiter } = require('../middleware/rateLimiter');
const panel = require('../services/meetPanel');
const log = require('../utils/log');

const router = express.Router();
const MEMBER_ROLES = ['owner', 'admin', 'manager', 'member', 'viewer'];
const member = authorizeOrgRole(MEMBER_ROLES, (req) => req.query?.workspaceId || null);
const signInLimiter = rateLimiter({ windowMs: 15 * 60_000, max: 10, message: 'Too many sign-ins. Try again in a few minutes.' });

const forCall = (action, run) => async (req, res) => {
  const code = panel.meetingCode(req.query.code);
  if (!code) return res.status(400).json({ success: false, error: 'That is not a Google Meet code.' });
  try {
    res.set('Cache-Control', 'no-store');
    res.json({ success: true, data: await run(req, code) });
  } catch (error) {
    log.error(`[MeetPanel] ${action} error:`, { error: error.message || error });
    res.status(500).json({ success: false, error: 'Internal server error' });
  }
};

router.post('/session', authenticate, signInLimiter, async (req, res) => {
  if (!req.user.email) return res.status(400).json({ success: false, error: 'This account has no email address.' });
  try {
    res.set('Cache-Control', 'no-store');
    res.json({ success: true, data: { tokenHash: await panel.signInCode(req.user.email) } });
  } catch (error) {
    log.error('[MeetPanel] session error:', { error: error.message || error });
    res.status(500).json({ success: false, error: 'Internal server error' });
  }
});

router.get('/bot', authenticate, member, forCall('bot', (req, code) => panel.currentBot(req.orgId, code)));
router.get('/context', authenticate, member, forCall('context', (req, code) => panel.callContext(req.user, req.orgId, code)));

module.exports = router;
