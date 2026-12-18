/**
 * Web push sign-up for the signed-in person (services/botPush.js).
 *   GET    /api/push/key        VAPID public key ({ publicKey } or 503 when not set up)
 *   POST   /api/push/subscribe  { subscription } from PushManager.subscribe()
 *   DELETE /api/push/subscribe  { endpoint }
 *   POST   /api/push/test       sends "Notifications are on" to this person's devices
 */

'use strict';

const express = require('express');
const { authenticate } = require('../middleware/auth');
const push = require('../services/botPush');
const log = require('../utils/log');

const router = express.Router();

router.get('/key', authenticate, async (req, res) => {
  try {
    const publicKey = await push.publicKey();
    if (!publicKey) return res.status(503).json({ error: 'push_not_configured' });
    res.json({ publicKey });
  } catch (err) {
    log.error('[push] key failed', { error: err.message });
    res.status(500).json({ error: 'Push key failed' });
  }
});

router.post('/subscribe', authenticate, async (req, res) => {
  try {
    await push.saveSubscription(req.user.id, req.body?.subscription, req.get('user-agent'));
    res.json({ success: true });
  } catch (err) {
    if (err.status === 400) return res.status(400).json({ error: err.message });
    log.error('[push] subscribe failed', { error: err.message });
    res.status(500).json({ error: 'Push subscribe failed' });
  }
});

router.delete('/subscribe', authenticate, async (req, res) => {
  try {
    const endpoint = req.body?.endpoint;
    if (typeof endpoint !== 'string' || !endpoint) return res.status(400).json({ error: 'endpoint is required' });
    await push.removeSubscription(req.user.id, endpoint);
    res.json({ success: true });
  } catch (err) {
    log.error('[push] unsubscribe failed', { error: err.message });
    res.status(500).json({ error: 'Push unsubscribe failed' });
  }
});

router.post('/test', authenticate, async (req, res) => {
  try {
    const { sent, failures } = await push.notifyUserDetailed(req.user.id, {
      title: 'Notifications are on', body: 'Entomate will tell you when your bot joins, records, leaves and when the minutes are ready.', url: '/bot', tag: 'push-test'
    });
    // The push service's own reply, so a refused send can be diagnosed from the app.
    res.json({ sent, failures: failures.map((f) => ({ status: f.status, host: f.host, body: f.body.slice(0, 200) })) });
  } catch (err) {
    log.error('[push] test failed', { error: err.message });
    res.status(500).json({ error: 'Push test failed' });
  }
});

module.exports = router;
