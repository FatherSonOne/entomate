/**
 * Public read of shared minutes, mounted at /api/shared. The token in the address is the
 * permission (services/meetingShare.js); a wrong or turned-off one is a plain 404.
 */

const express = require('express');
const share = require('../services/meetingShare');
const { rateLimiter } = require('../middleware/rateLimiter');
const log = require('../utils/log');

const router = express.Router();
const limiter = rateLimiter({ max: 60, keyGenerator: (req) => `ip:${req.ip}` });

router.get('/:token', limiter, async (req, res) => {
  res.set({ 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow' });
  try {
    const minutes = await share.readShared(req.params.token);
    if (!minutes) return res.status(404).json({ success: false, error: 'This link is not available.' });
    res.json({ success: true, data: minutes });
  } catch (error) {
    log.error('[Shared] read error:', { error: error.message || error });
    res.status(500).json({ success: false, error: 'Internal server error' });
  }
});

module.exports = router;
