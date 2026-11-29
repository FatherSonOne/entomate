'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { tmpdir } = require('node:os');
const { RecorderError, getPlayback, loadPlaybackMeeting } = require('./meetingRecorder');
const { decodeEchoClip } = require('./playbackFile');
const { repairEcho, encodeStereoWave, SAMPLE_RATE } = require('./echoRepairAudio');

const MAX_CLIP_MS = 60_000;
const HISTORY_MS = 400;
let activePreviews = 0;

function echoRangesInClip(job, startMs, endMs) {
  const coverage = Math.min(job.audioTracks?.mic?.durationMs ?? 0, job.audioTracks?.tab?.durationMs ?? 0);
  const gaps = [...(job.micAudioGaps ?? []), ...(job.tabAudioGaps ?? [])];
  return (job.echoRanges ?? []).flatMap(range => {
    const first = Math.max(startMs, range.startMs);
    const last = Math.min(endMs, range.endMs, coverage);
    if (last - first < 250 || gaps.some(gap => gap.startMs < last && (gap.endMs ?? Infinity) > first)) return [];
    return [{ startMs: first - startMs, endMs: last - startMs }];
  });
}

async function renderEchoClip(orgId, meetingId, { startMs, endMs, variant }) {
  const { recording_job: job } = await loadPlaybackMeeting(orgId, meetingId);
  if (job.source !== 'browser' || job.mode !== 'tab' || job.status !== 'done' || !job.echoRanges?.length
      || !job.audioTracks?.mic?.playbackFile || !job.audioTracks?.tab?.playbackFile || !job.playbackFile) {
    throw new RecorderError(404, 'Echo repair needs saved Microphone and Tab audio tracks.');
  }
  if (!Number.isSafeInteger(startMs) || !Number.isSafeInteger(endMs) || startMs < 0 || endMs > job.durationMs
      || endMs - startMs < 250 || endMs - startMs > MAX_CLIP_MS || !['original', 'repaired'].includes(variant)) {
    throw new RecorderError(400, 'Choose a clip from 0.25 to 60 seconds within the recording.');
  }
  const ranges = echoRangesInClip(job, startMs, endMs);
  if (!ranges.length) throw new RecorderError(422, 'Choose a range with an echo marker covered by both audio tracks.');
  if (activePreviews >= 3) throw new RecorderError(429, 'Echo repair is busy. Try again shortly.');
  activePreviews++;
  let dir;
  try {
    dir = await fs.mkdtemp(path.join(tmpdir(), 'entomate-echo-'));
    const decode = async (track, first, channels) => {
      const { url } = await getPlayback({ orgId, meetingId, track });
      if (!url) throw new RecorderError(404, 'This track is still being prepared for echo repair.');
      return decodeEchoClip(url, path.join(dir, track + '.pcm'), first, endMs, channels, SAMPLE_RATE);
    };
    const mix = await decode('mix', startMs, 2);
    if (variant === 'repaired') {
      const first = Math.max(0, startMs - HISTORY_MS);
      const mic = await decode('mic', first, 1);
      const tab = await decode('tab', first, 1);
      if (!repairEcho(mix, mic, tab, (startMs - first) * SAMPLE_RATE / 1000, ranges)) {
        throw new RecorderError(422, 'A reliable echo match could not be found in this clip.');
      }
    }
    return encodeStereoWave(mix);
  } catch (err) {
    // FFmpeg diagnostics can contain private signed URLs.
    if (err instanceof RecorderError) throw err;
    throw new RecorderError(503, 'The recording audio could not be prepared. Try again shortly.');
  } finally {
    try {
      if (dir) await fs.rm(dir, { recursive: true, force: true });
    } finally { activePreviews--; }
  }
}

module.exports = { renderEchoClip };
