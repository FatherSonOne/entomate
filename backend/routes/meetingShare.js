/**
 * Share link of one meeting, mounted at /api/meetings/:meetingId/share-link.
 *   GET     the live link, or null
 *   PUT     { includeTranscript } creates the link or changes what it shows
 *   DELETE  turns the link off; the old address stops working at once
 * The public read is in routes/shared.js.
 */

const express = require('express');
const { authenticate } = require('../middleware/auth');
const { NotesError } = require('../services/meetingNotesService');
const share = require('../services/meetingShare');
const log = require('../utils/log');

const router = express.Router({ mergeParams: true });

const handle = (action, run) => async (req, res) => {
  try {
    res.json({ success: true, data: await run(req) });
  } catch (error) {
    if (error instanceof NotesError) return res.status(error.status).json({ success: false, error: error.message });
    log.error(`[MeetingShare] ${action} error:`, { error: error.message || error });
    res.status(500).json({ success: false, error: 'Internal server error' });
  }
};

router.get('/', authenticate, handle('read', (req) => share.getLink(req.user.id, req.params.meetingId)));
router.put('/', authenticate, handle('save', (req) => share.saveLink(req.user.id, req.params.meetingId, {
  includeTranscript: req.body?.includeTranscript === true,
})));
router.delete('/', authenticate, handle('revoke', async (req) => {
  await share.revokeLink(req.user.id, req.params.meetingId);
  return null;
}));

module.exports = router;
