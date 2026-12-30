/**
 * In-browser meeting recorder API. See services/meetingRecorder.js for the flow.
 *
 *   GET    /api/recordings/bot-check          a bot of yours in a call now, if any (record beside it)
 *   POST   /api/recordings                    start: makes the meeting, returns its id
 *                                             ({ botSessionId }: add to that bot's meeting;
 *                                              { separate: true }: a different meeting; else 409
 *                                              with code 'bot_in_call' when a bot is in a call)
 *   POST   /api/recordings/import             make a meeting that waits for an audio file
 *   PUT    /api/recordings/:id/import/:part   one part of an audio file (raw body)
 *   POST   /api/recordings/:id/import         all parts sent: use the file as the meeting's audio
 *   PUT    /api/recordings/:id/pieces/:seq    one 30-second piece of audio (raw body)
 *   POST   /api/recordings/:id/finish         all pieces sent: transcribe in the background
 *                                             ({ salvage: true }: the tab closed; use what was saved)
 *   POST   /api/recordings/:id/retry          transcribe again after a failure
 *   POST   /api/recordings/:id/rebuild-transcript   regenerate a saved browser transcript
 *   DELETE /api/recordings/:id                discard an unfinished recording
 *   GET    /api/recordings/:id/playback       a signed link to the seekable copy, or to the pieces in order
 *   GET    /api/recordings/:id/waveform       audio peaks for a saved or linked recording
 *   DELETE /api/recordings/:id/audio          remove a finished recording's audio; keep the transcript
 *
 * Progress is read from the meeting itself (`recording_job` on GET /api/meetings/:id).
 */

'use strict';

const express = require('express');
const { createReadStream } = require('node:fs');
const { Readable } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const { ZipFile } = require('yazl');
const { supabase } = require('../config/supabase');
const { authenticate } = require('../middleware/auth');
const { getOrgIdForUser } = require('../utils/orgContext');
const meetingNotes = require('../services/meetingNotesService');
const recorder = require('../services/meetingRecorder');
const recordingImport = require('../services/recordingImport');
const clips = require('../services/recordingClips');
const mixes = require('../services/recordingMixes');
const echoRepair = require('../services/recordingEchoRepair');
const transcriptRepair = require('../services/transcriptRepair');
const log = require('../utils/log');

const router = express.Router();

const rawAudio = express.raw({ type: () => true, limit: recorder.PIECE_MAX_BYTES });

function sendError(res, err, what) {
  if (err instanceof recorder.RecorderError || err instanceof meetingNotes.NotesError) {
    const body = { error: err.status === 401 ? 'Unauthorized' : err.message };
    if (Array.isArray(err.missing)) body.missing = err.missing;
    if (err.code) body.code = err.code;
    if (err.bot) body.bot = err.bot;
    return res.status(err.status).json(body);
  }
  if (err?.type === 'entity.too.large') return res.status(413).json({ error: 'The piece is too large.' });
  log.error(`[Recordings] ${what} error:`, { error: err?.message || err });
  return res.status(500).json({ error: 'Internal server error' });
}

router.get('/bot-check', authenticate, async (req, res) => {
  try {
    if (!supabase) return res.status(503).json({ error: 'Database not configured' });
    const orgId = await getOrgIdForUser(req.user?.id);
    const bots = orgId ? await recorder.botsInCall({ orgId, userId: req.user.id }) : [];
    res.set('Cache-Control', 'no-store');
    res.json({ success: true, bot: bots[0] || null });
  } catch (err) {
    sendError(res, err, 'bot check');
  }
});

router.post('/', authenticate, async (req, res) => {
  try {
    if (!supabase) return res.status(503).json({ error: 'Database not configured' });
    const { title, attendees, mode, mimeType, consentAcknowledged, botSessionId, separate, splitAudio } = req.body || {};
    if (consentAcknowledged !== true) {
      return res.status(400).json({ error: 'Confirm that everyone in the meeting knows it is being recorded.' });
    }
    const orgId = await getOrgIdForUser(req.user?.id);
    if (!orgId) return res.status(403).json({ error: 'Join or create a workspace before recording.' });
    const result = await recorder.startRecording({
      userId: req.user.id, orgId, title, attendees, mode, mimeType,
      botSessionId: typeof botSessionId === 'string' && botSessionId ? botSessionId : null,
      separate: separate === true,
      splitAudio: splitAudio === true,
    });
    res.status(201).json({ success: true, ...result });
  } catch (err) {
    sendError(res, err, 'start');
  }
});

// An audio file made elsewhere, as a new meeting or as new audio for one recorded here.
router.post('/import', authenticate, async (req, res) => {
  try {
    const { title, recordedAt, consentAcknowledged } = req.body || {};
    if (consentAcknowledged !== true) {
      return res.status(400).json({ error: 'Confirm that everyone in the meeting knows it was recorded.' });
    }
    const orgId = await getOrgIdForUser(req.user?.id);
    if (!orgId) return res.status(403).json({ error: 'Join or create a workspace before adding a recording.' });
    res.status(201).json({ success: true, ...(await recordingImport.startImport({ userId: req.user.id, orgId, title, recordedAt })) });
  } catch (err) {
    sendError(res, err, 'start import');
  }
});

router.put('/:id/import/:part', authenticate, rawAudio, async (req, res) => {
  try {
    const orgId = await meetingNotes.assertMeetingAccess(req.user?.id, req.params.id);
    await recordingImport.savePart({ orgId, meetingId: req.params.id, part: Number(req.params.part), buffer: req.body });
    res.status(204).end();
  } catch (err) {
    sendError(res, err, 'import part');
  }
});

router.post('/:id/import', authenticate, async (req, res) => {
  try {
    const orgId = await meetingNotes.assertMeetingAccess(req.user?.id, req.params.id);
    res.status(202).json({ success: true, ...(await recordingImport.finishImport({ orgId, meetingId: req.params.id, parts: req.body?.parts })) });
  } catch (err) {
    sendError(res, err, 'finish import');
  }
});

async function uploadRecordingPiece(req, res) {
  try {
    const orgId = await meetingNotes.assertMeetingAccess(req.user?.id, req.params.id);
    await recorder.savePiece({
      orgId, userId: req.user.id,
      meetingId: req.params.id,
      seq: Number(req.params.seq),
      durationMs: Number(req.query.durationMs),
      track: req.params.track ?? req.query.track,
      buffer: Buffer.isBuffer(req.body) ? req.body : null,
    });
    res.status(204).end();
  } catch (err) {
    sendError(res, err, 'piece');
  }
}

router.put('/:id/pieces/:seq', authenticate, rawAudio, uploadRecordingPiece);
// A distinct URL makes older backends reject isolated chunks before they can reach the mix.
router.put('/:id/pieces/:seq/:track', authenticate, rawAudio, uploadRecordingPiece);

router.get('/:id/recovery', authenticate, async (req, res) => {
  try {
    await meetingNotes.assertMeetingAccess(req.user?.id, req.params.id);
    res.set('Cache-Control', 'no-store');
    res.json(await recorder.recordingRecovery(req.params.id));
  } catch (err) {
    sendError(res, err, 'recovery');
  }
});

router.post('/:id/finish', authenticate, async (req, res) => {
  try {
    await meetingNotes.assertMeetingAccess(req.user?.id, req.params.id);
    const result = await recorder.finishRecording({
      meetingId: req.params.id,
      pieces: Number(req.body?.pieces),
      salvage: req.body?.salvage === true,
      micAudioGaps: req.body?.micAudioGaps,
      tabAudioGaps: req.body?.tabAudioGaps,
      echoRanges: req.body?.echoRanges,
      missedAudio: req.body?.missedAudio,
    });
    res.status(202).json({ success: true, ...result });
  } catch (err) {
    sendError(res, err, 'finish');
  }
});

router.post('/:id/retry', authenticate, async (req, res) => {
  try {
    await meetingNotes.assertMeetingAccess(req.user?.id, req.params.id);
    const result = await recorder.retryTranscription({ meetingId: req.params.id });
    res.status(202).json({ success: true, ...result });
  } catch (err) {
    sendError(res, err, 'retry');
  }
});

router.post('/:id/rebuild-transcript', authenticate, async (req, res) => {
  try {
    const orgId = await meetingNotes.assertMeetingAccess(req.user?.id, req.params.id);
    const result = await recorder.rebuildTranscript({ orgId, meetingId: req.params.id });
    res.status(202).json({ success: true, ...result });
  } catch (err) {
    sendError(res, err, 'rebuild transcript');
  }
});

router.get('/:id/playback', authenticate, async (req, res) => {
  try {
    const orgId = await meetingNotes.assertMeetingAccess(req.user?.id, req.params.id);
    // Signed links expire; a cached copy would hand out dead ones.
    res.set('Cache-Control', 'no-store');
    res.json({ success: true, ...(await recorder.getPlayback({ orgId, meetingId: req.params.id, track: req.query.track })) });
  } catch (err) {
    sendError(res, err, 'playback');
  }
});

router.get('/:id/waveform', authenticate, async (req, res) => {
  try {
    const orgId = await meetingNotes.assertMeetingAccess(req.user?.id, req.params.id);
    const peaks = await recorder.getRecordingWaveform({ orgId, meetingId: req.params.id, track: req.query.track });
    res.set('Cache-Control', 'no-store');
    res.json({ success: true, peaks });
  } catch (err) {
    sendError(res, err, 'waveform');
  }
});

// The meeting's saved audio as one file, named after the meeting (Export menu).
router.get('/:id/audio-download', authenticate, async (req, res) => {
  try {
    const orgId = await meetingNotes.assertMeetingAccess(req.user?.id, req.params.id);
    res.set('Cache-Control', 'no-store');
    res.json(await recorder.audioDownload(orgId, req.params.id));
  } catch (err) {
    sendError(res, err, 'audio download');
  }
});

router.get('/:id/track-downloads/:track', authenticate, async (req, res) => {
  try {
    const { id, track } = req.params;
    const orgId = await meetingNotes.assertMeetingAccess(req.user?.id, id);
    const files = await recorder.alignedDownloads(orgId, id, track);
    res.set('Cache-Control', 'no-store');
    if (track !== 'all') return res.json(files[0]);

    const archive = new ZipFile();
    const abort = new AbortController();
    const timeout = setTimeout(() => abort.abort(), 120_000);
    res.once('close', () => {
      clearTimeout(timeout);
      abort.abort();
    });
    for (const file of files) {
      archive.addReadStreamLazy(file.name, { compress: false }, callback => {
        const unavailable = () => callback(new Error('A saved track could not be downloaded.'));
        fetch(file.url, { signal: abort.signal }).then(response => {
          if (!response.ok || !response.body) return unavailable();
          callback(null, Readable.fromWeb(response.body));
        }, unavailable);
      });
    }
    res.attachment('Entomate-aligned-tracks.zip');
    archive.end();
    await pipeline(archive.outputStream, res);
  } catch (err) {
    if (res.headersSent || res.destroyed) return res.destroy();
    sendError(res, err, 'track download');
  }
});

router.get('/:id/clips', authenticate, async (req, res) => {
  try {
    const { id } = req.params;
    const orgId = await meetingNotes.assertMeetingAccess(req.user?.id, id);
    const items = await clips.listClips(orgId, id);
    res.set('Cache-Control', 'no-store').json({ clips: items });
  } catch (err) {
    sendError(res, err, 'list clips');
  }
});

router.post('/:id/clips', authenticate, async (req, res) => {
  try {
    const { id } = req.params;
    const orgId = await meetingNotes.assertMeetingAccess(req.user?.id, id);
    const clip = await clips.saveClip(orgId, id, req.body || {});
    res.status(201).json({ clip });
  } catch (err) {
    sendError(res, err, 'save clip');
  }
});

router.get('/:id/clips/:clipId', authenticate, async (req, res) => {
  try {
    const { id, clipId } = req.params;
    const orgId = await meetingNotes.assertMeetingAccess(req.user?.id, id);
    const clip = await clips.getClip(orgId, id, clipId);
    res.set('Cache-Control', 'no-store').json({ clip });
  } catch (err) {
    sendError(res, err, 'read clip');
  }
});

router.get('/:id/clips/:clipId/download/:track', authenticate, async (req, res) => {
  try {
    const { id, clipId, track } = req.params;
    const orgId = await meetingNotes.assertMeetingAccess(req.user?.id, id);
    const send = file => sendWebm(res, file, 'Entomate-clip.webm');
    if (track === 'adjusted') await mixes.downloadMix(orgId, id, send, await clips.getClip(orgId, id, clipId));
    else await clips.downloadClip(orgId, id, clipId, track, send);
  } catch (err) {
    if (res.headersSent || res.destroyed) return res.destroy();
    sendError(res, err, 'clip download');
  }
});

function sendWebm(res, file, name) {
  res.set('Cache-Control', 'no-store');
  if (name) res.attachment(name);
  res.type('audio/webm');
  return pipeline(createReadStream(file), res);
}

function recapRoute(action, operation = 'recording mix') {
  return async (req, res) => {
    try {
      const { id } = req.params;
      const orgId = await meetingNotes.assertMeetingAccess(req.user?.id, id);
      res.set('Cache-Control', 'no-store');
      await action(req, res, orgId, id);
    } catch (err) {
      if (res.headersSent || res.destroyed) return res.destroy();
      sendError(res, err, operation);
    }
  };
}

router.patch('/:id/transcript-repair', authenticate, recapRoute(async (req, res, orgId, id) => {
  res.json(await transcriptRepair.applyRepairs(orgId, id, req.body?.edits));
}, 'transcript repair'));
router.post('/:id/transcript-repair/suggestions', authenticate, recapRoute(async (req, res, orgId, id) => {
  res.json({ suggestions: await transcriptRepair.suggestRepairs(orgId, id, req.body ?? {}) });
}, 'transcript repair suggestions'));

router.get('/:id/mix', authenticate, recapRoute(async (req, res, orgId, id) => {
  res.json({ mix: await mixes.getMix(orgId, id) });
}));
router.put('/:id/mix', authenticate, recapRoute(async (req, res, orgId, id) => {
  res.json({ mix: await mixes.saveMix(orgId, id, req.body?.gains, req.body?.bleedEdits) });
}));
router.post('/:id/mix/balance', authenticate, recapRoute(async (req, res, orgId, id) => {
  res.json({ gains: await mixes.balanceVoices(orgId, id) });
}));
router.post('/:id/mix/preview', authenticate, recapRoute(async (req, res, orgId, id) => {
  await mixes.renderMix(orgId, id, req.body?.gains, file => sendWebm(res, file), null, req.body?.bleedEdits);
}));
router.post('/:id/mix/mic-bleed', authenticate, recapRoute(async (req, res, orgId, id) => {
  res.json(await mixes.analyzeMicBleed(orgId, id, req.body?.startMs));
}));
router.get('/:id/mix/download', authenticate, recapRoute(async (req, res, orgId, id) => {
  await mixes.downloadMix(orgId, id, file => sendWebm(res, file, 'Entomate-adjusted-mix.webm'));
}));

router.post('/:id/echo-preview', authenticate, recapRoute(async (req, res, orgId, id) => {
  const audio = await echoRepair.renderEchoClip(orgId, id, req.body || {});
  res.type('audio/wav').send(audio);
}));

router.delete('/:id/audio', authenticate, async (req, res) => {
  try {
    const orgId = await meetingNotes.assertMeetingAccess(req.user?.id, req.params.id);
    res.json({ success: true, recordingJob: await recorder.removeAudio({ orgId, meetingId: req.params.id }) });
  } catch (err) {
    sendError(res, err, 'remove audio');
  }
});

router.delete('/:id', authenticate, async (req, res) => {
  try {
    const orgId = await meetingNotes.assertMeetingAccess(req.user?.id, req.params.id);
    await recorder.discardRecording({ orgId, meetingId: req.params.id });
    res.json({ success: true });
  } catch (err) {
    sendError(res, err, 'discard');
  }
});

// express.raw rejects an oversized body before the handler runs.
// eslint-disable-next-line no-unused-vars
router.use((err, req, res, next) => sendError(res, err, 'body'));

module.exports = router;
