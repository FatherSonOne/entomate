/**
 * An audio file as a meeting: a new meeting, or new audio for one recorded in the browser.
 *
 *   1. The browser sends the file in parts, stored beside the recording as import-000000.part.
 *   2. finishImport checks that every part arrived, then hands over to meetingRecorder.
 *   3. convertImport (first step of the transcription job) turns the file into the same
 *      WebM pieces a browser recording has, so everything after it works unchanged.
 *
 * When a meeting's audio is replaced, the old audio is kept as earlier-* in the same folder.
 * Both prefixes are ignored by playback and transcription, and removed with the rest of the
 * folder by "Remove audio" and retention.
 */

'use strict';

const { createWriteStream } = require('node:fs');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const { supabase } = require('../config/supabase');
const playbackFile = require('./playbackFile');

/** The hosting proxy and mobile uploads both cope with 4 MB; the browser cuts the file to this. */
const PART_MAX_BYTES = 4 * 1024 * 1024;
/** 400 MB: more than eight hours of MP3 at 96 kbps. */
const MAX_PARTS = 100;
const PIECE_BYTES = 4 * 1024 * 1024;
const PIECE_MIME = 'audio/webm';
/** Mono speech; twice what the transcription model keeps. */
const IMPORT_BITRATE = 24_000;
/**
 * The server has a small share of one CPU, where encoding an hour of audio takes many minutes.
 * The lowest complexity needs well under half the work of the default, at the same bitrate.
 */
const IMPORT_ENCODING = { complexity: 0, timeoutMs: 60 * 60 * 1000 };
const IMPORT_PART = /^import-(\d{6})\.part$/;
const UNREADABLE = 'This file could not be read as audio. Try an MP3, M4A or WAV file.';

const recorder = () => require('./meetingRecorder');

function partPath(meeting, part) {
  return `${meeting.org_id}/${meeting.id}/import-${String(part).padStart(6, '0')}.part`;
}

/** The meeting, when it can take a file: not started, or finished from a browser recording. */
async function importTarget(orgId, meetingId) {
  const { RecorderError, _internal } = recorder();
  const meeting = await _internal.loadMeeting(meetingId);
  const job = meeting?.recording_job;
  if (!job || meeting.org_id !== orgId) throw new RecorderError(404, 'Recording not found.');
  const browser = job.source === 'browser' || (!job.source && !job.botSessionId);
  if (!browser) throw new RecorderError(409, 'Only the audio of a browser recording can be replaced.');
  if (job.status === 'recording' ? !job.awaitingFile : !['done', 'failed'].includes(job.status)) {
    throw new RecorderError(409, 'This meeting is still being recorded or written up.');
  }
  if (_internal.running.has(meetingId) || recorder().isTranscriptRebuilding(job)) {
    throw new RecorderError(409, 'The transcript is still being written.');
  }
  return meeting;
}

/** A meeting that waits for its file. `recordedAt`: when the call took place. */
async function startImport({ userId, orgId, title, recordedAt }) {
  const { RecorderError, startRecording, _internal } = recorder();
  const at = recordedAt == null ? Date.now() : Date.parse(recordedAt);
  if (!Number.isFinite(at) || at > Date.now() + 60_000) throw new RecorderError(400, 'Choose when the meeting took place.');
  const started = await startRecording({ userId, orgId, title, mode: 'mic', mimeType: PIECE_MIME, separate: true, now: at });
  await _internal.setJob({ id: started.meetingId, org_id: orgId, recording_job: started.recordingJob }, { awaitingFile: true });
  return { meetingId: started.meetingId };
}

/** Save one part of the file. Sending a part again replaces it. */
async function savePart({ orgId, meetingId, part, buffer }) {
  const { RecorderError, BUCKET } = recorder();
  if (!Number.isInteger(part) || part < 0 || part >= MAX_PARTS) throw new RecorderError(413, 'This file is too large. The limit is 400 MB.');
  if (!Buffer.isBuffer(buffer) || !buffer.length) throw new RecorderError(400, 'The part is empty.');
  if (buffer.length > PART_MAX_BYTES) throw new RecorderError(413, 'The part is too large.');
  const meeting = await importTarget(orgId, meetingId);
  const { error } = await supabase.storage.from(BUCKET)
    .upload(partPath(meeting, part), buffer, { contentType: 'application/octet-stream', upsert: true });
  if (error) throw error;
}

/** Every part is there: start converting and transcribing in the background. */
async function finishImport({ orgId, meetingId, parts }) {
  const { RecorderError, _internal } = recorder();
  if (!Number.isInteger(parts) || parts < 1 || parts > MAX_PARTS) throw new RecorderError(400, 'Choose an audio file.');
  const meeting = await importTarget(orgId, meetingId);
  const have = new Set((await _internal.listFolder(orgId, meetingId)).flatMap(({ name }) => {
    const match = name.match(IMPORT_PART);
    return match ? [Number(match[1])] : [];
  }));
  const missing = Array.from({ length: parts }, (_, part) => part).filter((part) => !have.has(part));
  if (missing.length) throw new RecorderError(409, 'Some of the file did not arrive. Try again.', { missing });
  const job = meeting.recording_job;
  await _internal.setJob(meeting, {
    status: 'transcribing', source: 'browser', error: null, importError: null, stage: null, stageAt: null,
    importParts: parts, importReplaces: job.status === 'done', resumes: 0,
  });
  _internal.runInBackground(meetingId);
  return { status: 'transcribing' };
}

async function removeFiles(paths) {
  for (let i = 0; i < paths.length; i += 100) {
    const { error } = await supabase.storage.from(recorder().BUCKET).remove(paths.slice(i, i + 100));
    if (error) throw error;
  }
}

/** Speaker labels the last transcript filled in; names a person typed are kept. */
function typedAttendees(meeting) {
  const list = Array.isArray(meeting.attendees) ? meeting.attendees : [];
  return list.some((name) => /^Speaker \d+$/.test(String(name))) ? [] : list;
}

/** Do slow work; a job without news for 20 minutes counts as stopped, so report every minute. */
async function whileAlive(report, work) {
  let last = Promise.resolve();
  const timer = setInterval(() => { last = report().catch(() => {}); }, 60_000);
  try {
    return await work();
  } finally {
    clearInterval(timer);
    await last;
  }
}

/**
 * Turn the uploaded file into this meeting's recording. Nothing of the old recording changes
 * until the file is known to be audio, so a bad file leaves a finished meeting as it was.
 * Safe to run again after a restart.
 * @returns {Promise<boolean>} false when the file was refused and the finished meeting stays
 */
async function convertImport(meeting) {
  const { BUCKET, _internal } = recorder();
  const { listFolder, setJob, piecePath } = _internal;
  const bucket = supabase.storage.from(BUCKET);
  const job = meeting.recording_job;
  const { importParts: parts, importReplaces: replaces } = job;
  const partPaths = Array.from({ length: parts }, (_, part) => partPath(meeting, part));
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'entomate-import-'));
  try {
    // Straight to disk, one part at a time: the server cannot hold a large file in memory.
    const input = path.join(dir, 'file');
    const file = createWriteStream(input);
    for (const partFile of partPaths) {
      const { data, error } = await bucket.download(partFile);
      if (error || !data) throw error || new Error('An uploaded part is missing');
      if (!file.write(Buffer.from(await data.arrayBuffer()))) await once(file, 'drain');
    }
    file.end();
    await once(file, 'close');

    const output = path.join(dir, 'speech.webm');
    let durationMs;
    try {
      await whileAlive(() => setJob(meeting, {}), () =>
        playbackFile.encodeSpeechAudio(input, output, IMPORT_BITRATE, IMPORT_ENCODING));
      durationMs = await playbackFile.audioDuration(output);
    } catch (err) {
      // Cut short, not unreadable: keep the uploaded parts, so Try again can use them.
      if (err.stopped) throw err;
      if (!replaces) throw Object.assign(err, { userMessage: UNREADABLE });
      await setJob(meeting, {
        status: 'done', stage: null, stageAt: null, importParts: null, importReplaces: null, importError: UNREADABLE,
      });
      await removeFiles(partPaths);
      return false;
    }

    if (!job.importSetAside) {
      const folder = `${meeting.org_id}/${meeting.id}`;
      const stamp = Date.now();
      for (const { name, path: from } of await listFolder(meeting.org_id, meeting.id)) {
        if (/^(import|earlier)-/.test(name) || !/\.[a-z0-9]+$/.test(name)) continue;
        const { error } = await bucket.move(from, `${folder}/earlier-${stamp}-${name}`);
        if (error) throw error;
      }
      await setJob(meeting, { importSetAside: true });
    }

    // Cut by bytes: joined in order, the pieces are the encoded file again.
    const { size } = await fs.stat(output);
    const pieces = Math.ceil(size / PIECE_BYTES);
    const handle = await fs.open(output);
    try {
      for (let seq = 0; seq < pieces; seq += 1) {
        const length = Math.min(PIECE_BYTES, size - seq * PIECE_BYTES);
        const bytes = Buffer.alloc(length);
        await handle.read(bytes, 0, length, seq * PIECE_BYTES);
        const startMs = Math.round(durationMs * seq / pieces);
        const endMs = Math.round(durationMs * (seq + 1) / pieces);
        const { error } = await bucket.upload(
          piecePath(meeting.org_id, meeting.id, { seq, durationMs: endMs - startMs, mimeType: PIECE_MIME }),
          bytes, { contentType: PIECE_MIME, upsert: true },
        );
        if (error) throw error;
      }
    } finally {
      await handle.close();
    }

    // Gaps, separate tracks, mixes and peaks describe the old audio, so only these fields stay.
    meeting.recording_job = {
      mode: 'mic', source: 'browser', mimeType: PIECE_MIME, startedAt: job.startedAt, startedBy: job.startedBy,
      finishedAt: new Date().toISOString(), resumes: job.resumes,
    };
    await setJob(meeting, { status: 'transcribing', fromFile: true, replacedAudio: Boolean(replaces), pieces, durationMs });
    meeting.attendees = typedAttendees(meeting);
    const { error: attendeesError } = await supabase.from('meetings')
      .update({ attendees: meeting.attendees }).eq('id', meeting.id).eq('org_id', meeting.org_id);
    if (attendeesError) throw attendeesError;
    await removeFiles(partPaths);
    return true;
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

module.exports = { PART_MAX_BYTES, MAX_PARTS, startImport, savePart, finishImport, convertImport };
