'use strict';

const { createHash } = require('node:crypto');
const path = require('node:path');
const { supabase } = require('../config/supabase');
const recorder = require('./meetingRecorder');
const { getMix, normalizeBleed, withParticipants } = require('./recordingMixes');
const { readMicBleedAudio } = require('./playbackFile');
const { SAMPLE_RATE } = require('./roomMicBleed');
const { encodeWave } = require('./echoRepairAudio');
const { transcribeRecording, isConfigured } = require('../config/geminiRecording');

const { RecorderError } = recorder;
const MAX_RANGE_MS = 30_000;
const SAMPLES_PER_MS = SAMPLE_RATE / 1000;
let activeSuggestions = 0;

// Passage revisions change when text is reindexed. Keep positional links only
// while the ordered transcript anchors still identify the same lines.
function anchorSignature(segments) {
  return createHash('sha256').update(JSON.stringify(segments.map(line =>
    [line?.atMs, line?.endMs, line?.eventId]))).digest('hex');
}

function repairCitationRevisions(job, segments) {
  const history = job?.transcriptRepairCitations;
  return Array.isArray(history?.revisions) && Array.isArray(segments) && history.signature === anchorSignature(segments)
    ? history.revisions : [];
}

function lineSnapshot(line) {
  const speaker = typeof line.speaker === 'string' && line.speaker.trim() ? line.speaker : 'Speaker';
  return { atMs: line.atMs, eventId: typeof line.eventId === 'string' && line.eventId || null, text: line.text, speaker };
}

function editableLine(line) {
  return line && Number.isFinite(line.atMs) && line.atMs >= 0 && typeof line.text === 'string' && line.text.trim();
}

async function loadTranscript(orgId, meetingId) {
  await recorder.loadAlignedRecording(orgId, meetingId);
  const { data, error } = await supabase.from('meetings')
    .select('transcript_segments,recording_job,updated_at,meeting_passage_index(revision)')
    .eq('id', meetingId).eq('org_id', orgId).maybeSingle();
  if (error) throw error;
  if (data?.recording_job?.roomCapture !== 'daily' || data.recording_job.status !== 'done' ||
      data.recording_job.audioRemovedAt || data.recording_job.retentionDeletedAt ||
      !Array.isArray(data.transcript_segments) || !data.transcript_segments.some(editableLine)) {
    throw new RecorderError(404, 'Transcript repair needs a finished native room transcript.');
  }
  return data;
}

async function applyRepairs(orgId, meetingId, edits) {
  if (!Array.isArray(edits) || !edits.length || edits.length > 50) {
    throw new RecorderError(400, 'Choose between one and 50 transcript lines to save.');
  }
  const meeting = await loadTranscript(orgId, meetingId);
  const original = meeting.transcript_segments;
  const revised = [...original];
  const positions = new Set();
  const changed = [];
  for (const edit of edits) {
    const { position, expected } = edit ?? {};
    const text = typeof edit?.text === 'string' ? edit.text.trim() : '';
    const speaker = typeof edit?.speaker === 'string' ? edit.speaker.trim() : '';
    if (!Number.isSafeInteger(position) || position < 1 || positions.has(position) ||
        !text || text.length > 8000 || !speaker || speaker.length > 120 || /[:\r\n]/.test(speaker)) {
      throw new RecorderError(400, 'Enter valid transcript text and a speaker name for each line.');
    }
    positions.add(position);
    const line = original[position - 1];
    if (!editableLine(line) || !expected || Object.entries(lineSnapshot(line)).some(([key, value]) => expected[key] !== value)) {
      throw new RecorderError(409, 'That transcript line changed. Reload the meeting and review the line again.');
    }
    revised[position - 1] = { ...line, text, speaker };
    if (text !== line.text || speaker !== line.speaker) changed.push(position);
  }
  const revision = meeting.meeting_passage_index?.revision;
  const revisions = repairCitationRevisions(meeting.recording_job, original);
  const { buildTranscriptText } = require('./transcriptIngest');
  const transcript = buildTranscriptText(revised.filter(line => typeof line?.text === 'string' && line.text.trim()).map(lineSnapshot));
  const priorPositions = meeting.recording_job.recapRepairPositions;
  // A filtered update makes the transcript and its citation history one write.
  // https://supabase.com/docs/reference/javascript/update
  let write = supabase.from('meetings').update({
    transcript_segments: revised, transcript, updated_at: new Date().toISOString(),
    recording_job: {
      ...meeting.recording_job,
      recapRepairPositions: [...new Set([...(Array.isArray(priorPositions) ? priorPositions : []), ...changed])].slice(-120),
      transcriptRepairCitations: {
        signature: anchorSignature(revised),
        revisions: [...new Set(revision ? [...revisions, revision] : revisions)],
      },
    },
  }).eq('id', meetingId).eq('org_id', orgId);
  write = meeting.updated_at ? write.eq('updated_at', meeting.updated_at) : write.is('updated_at', null);
  const { data, error } = await write.select('transcript_segments,transcript,recording_job').maybeSingle();
  if (error) throw error;
  if (!data) throw new RecorderError(409, 'The meeting changed. Reload it before saving these corrections.');
  return {
    ...data, transcript_repair_revisions: repairCitationRevisions(data.recording_job, data.transcript_segments),
  };
}

const normalized = value => value.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const overlap = (a, b) => Math.max(0, Math.min(a.endMs, b.endMs) - Math.max(a.atMs, b.atMs));

function proposeRepairs(segments, heard, startMs, endMs) {
  const lines = segments.flatMap((line, index) => {
    if (!editableLine(line) || line.atMs < startMs || line.atMs >= endMs || line.endMs > endMs) return [];
    const timed = line.endMs > line.atMs;
    return [{
      position: index + 1, expected: lineSnapshot(line), timed,
      atMs: line.atMs, endMs: timed ? line.endMs : Math.min(endMs, line.atMs + 2000),
    }];
  });
  const matches = [];
  for (const [index, candidate] of heard.entries()) {
    const candidateWords = new Set(normalized(candidate.text).split(' '));
    for (const line of lines) {
      const shared = overlap(line, candidate);
      const coverage = shared / Math.max(line.endMs - line.atMs, candidate.endMs - candidate.atMs);
      const words = new Set(normalized(line.expected.text).split(' '));
      const similarity = [...words].filter(word => candidateWords.has(word)).length / Math.max(words.size, candidateWords.size);
      const sameSpeaker = normalized(line.expected.speaker) === normalized(candidate.speaker);
      if (!sameSpeaker && similarity < 0.5) continue;
      // Live captions carry only one timestamp. A matching phrase can end
      // shortly before the caption arrives on the room clock.
      const nearCaption = !line.timed && similarity >= 0.5 &&
        candidate.endMs <= line.atMs && line.atMs - candidate.endMs <= 2000;
      if (coverage < 0.25 && !nearCaption) continue;
      matches.push({ index, line, candidate, score: coverage + similarity + (sameSpeaker ? 1 : 0) });
    }
  }
  const usedLines = new Set();
  const usedCandidates = new Set();
  return matches.sort((a, b) => b.score - a.score).flatMap(({ index, line, candidate }) => {
    if (usedLines.has(line.position) || usedCandidates.has(index)) return [];
    usedLines.add(line.position);
    usedCandidates.add(index);
    if (line.expected.text === candidate.text && line.expected.speaker === candidate.speaker) return [];
    return [{ position: line.position, expected: line.expected, text: candidate.text, speaker: candidate.speaker }];
  }).sort((a, b) => a.position - b.position);
}

function cleanedExcerpt(track, decoded, edits, originMs, startMs, endMs) {
  const start = (startMs - originMs) * SAMPLES_PER_MS;
  const end = (endMs - originMs) * SAMPLES_PER_MS;
  const excerpt = decoded.get(track).slice(start, end);
  for (const edit of edits) {
    if (edit.target !== track) continue;
    const reference = decoded.get(edit.source);
    if (!reference) continue;
    const first = (edit.startMs - originMs) * SAMPLES_PER_MS;
    const last = (edit.endMs - originMs) * SAMPLES_PER_MS;
    for (let i = Math.max(start, first); i < Math.min(end, last, start + excerpt.length); i++) {
      const fade = Math.min(1, (i - first) / 160, (last - i) / 160);
      excerpt[i - start] -= (reference[i - edit.delaySamples] ?? 0) * edit.gain * 0.9 * fade;
    }
  }
  return excerpt;
}

function recordedRanges(participant, startMs, endMs) {
  const ranges = [];
  const end = Math.min(endMs, participant.durationMs);
  let cursor = startMs;
  for (const gap of participant.gaps ?? []) {
    const next = Math.min(gap.startMs, end);
    if (next > cursor) ranges.push([cursor, next]);
    cursor = Math.max(cursor, gap.endMs ?? Infinity);
    if (cursor >= end) break;
  }
  if (end > cursor) ranges.push([cursor, end]);
  return ranges;
}

async function suggestRepairs(orgId, meetingId, { startMs, endMs, bleedEdits } = {}) {
  const meeting = await loadTranscript(orgId, meetingId);
  const job = meeting.recording_job;
  if (!Number.isSafeInteger(startMs) || !Number.isSafeInteger(endMs) || startMs < 0 || endMs > job.durationMs ||
      endMs - startMs < 1000 || endMs - startMs > MAX_RANGE_MS) {
    throw new RecorderError(400, 'Choose a range of 1 to 30 seconds within the recording.');
  }
  if (!isConfigured()) throw new RecorderError(503, 'Transcript suggestions are unavailable right now.');
  const participants = Object.fromEntries(recorder.alignedParticipantTracks(job));
  const edits = normalizeBleed(job, bleedEdits ?? (await getMix(orgId, meetingId))?.bleedEdits)
    .filter(edit => edit.startMs < endMs && edit.endMs > startMs);
  const originMs = Math.max(0, startMs - 120);
  const readEnd = Math.min(job.durationMs, endMs + 120);
  const roomOffsetMs = job.roomOffsetMs ?? 0;
  if (activeSuggestions >= 2) throw new RecorderError(429, 'Transcript repair is busy. Try again shortly.');
  activeSuggestions++;
  try {
    const excerpts = await withParticipants(orgId, meetingId, async (tracks, dir) => {
      const decoded = new Map();
      for (const { track, file } of tracks) {
        decoded.set(track, await readMicBleedAudio(file, path.join(dir, track + '.pcm'), originMs, readEnd, SAMPLE_RATE));
      }
      return tracks.flatMap(({ track }) => {
        const participant = participants[track];
        const speaker = typeof participant?.label === 'string' ? participant.label.trim() : '';
        if (!speaker || speaker.length > 120 || /[:\r\n]/.test(speaker)) return [];
        return recordedRanges(participant, startMs, endMs).flatMap(([first, last]) => {
          const audio = cleanedExcerpt(track, decoded, edits, originMs, first, last);
          return audio.some(sample => Math.abs(sample) > 0.004) ? [{ audio, first, speaker }] : [];
        });
      });
    });
    // Wait for every submitted request before releasing a processing slot.
    const results = await Promise.allSettled(excerpts.map(async ({ audio, first, speaker }) => {
      const lines = await transcribeRecording(encodeWave(audio, SAMPLE_RATE, 1), 'audio/wav');
      return lines.flatMap(line => {
        const from = first + line.atMs;
        const to = Math.min(first + audio.length / SAMPLES_PER_MS, first + line.endMs);
        const text = line.text.trim();
        return Number.isFinite(from) && Number.isFinite(to) && from >= first && to > from && text && text.length <= 8000
          ? [{ atMs: from + roomOffsetMs, endMs: to + roomOffsetMs, text, speaker }] : [];
      });
    }));
    if (results.some(result => result.status === 'rejected')) {
      throw new RecorderError(503, 'The selected audio could not be transcribed. Try a shorter range.');
    }
    const heard = results.flatMap(result => result.value);
    return proposeRepairs(meeting.transcript_segments, heard, startMs + roomOffsetMs, endMs + roomOffsetMs);
  } finally {
    activeSuggestions--;
  }
}

module.exports = { applyRepairs, suggestRepairs, repairCitationRevisions, proposeRepairs, cleanedExcerpt };
