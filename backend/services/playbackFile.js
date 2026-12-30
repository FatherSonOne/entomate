/**
 * One seekable audio file from a browser recording, for playback.
 *
 * MediaRecorder's WebM has no duration and no index (cues), so a browser that streams it
 * can neither show its length nor jump into it. ffmpeg copies the audio into a new file
 * that has both. It copies the audio as it is (no re-encoding), so it is fast and lossless.
 * It needs `ffmpeg` on the PATH (the Docker image installs it). Without it, the caller
 * keeps the pieces and the browser joins them, as before.
 */

'use strict';

const { spawn } = require('child_process');
const fs = require('fs/promises');
const os = require('os');
const path = require('path');

/** Per container: put the index first, so a seek does not first read the end of the file. */
const MUXER_FLAGS = { webm: ['-cues_to_front', '1'], m4a: ['-movflags', '+faststart'], ogg: [] };
const TIMEOUT_MS = 2 * 60 * 1000;
const WAVEFORM_BARS = 160;
const WAVEFORM_LIMIT_SECONDS = 9 * 60 * 60;
const SPEECH_BITRATE = 16_000;
const MIN_OPUS_BITRATE = 500;
// Budget for container overhead when storing 60 ms Opus frames.
const WEBM_OVERHEAD_BITS_PER_SECOND = 1_200;

// A recording whose page was frozen jumps ahead by minutes. Filling such a jump with silence
// at the recorded 48 kHz stereo float took ffmpeg to 800 MB for 15 minutes and killed the
// server (2026-12-30), so reduce the audio to small mono samples first, then fill.
const speechClock = (rate) => `aresample=${rate}:ochl=mono:osf=s16,aresample=${rate}:async=1:first_pts=0`;

// Measure a peak every quarter second before combining measurements into the display's bars.
const PEAK_FILTER = `${speechClock(8000)},asetnsamples=n=2000:p=0,` +
  'astats=metadata=1:reset=1:measure_perchannel=none:measure_overall=Peak_level,' +
  'ametadata=mode=print:key=lavfi.astats.Overall.Peak_level:file=-';

function run(cmd, args, timeoutMs = TIMEOUT_MS, maxStdout = 0, captureStderr = false) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    let stdout = '';
    child.stdout.on('data', (d) => {
      stdout += d;
      if (!maxStdout) stdout = stdout.slice(-2000);
      else if (stdout.length > maxStdout) child.kill('SIGKILL');
    });
    let stderr = '';
    child.stderr.on('data', (d) => {
      stderr = (stderr + d).slice(-2000);
    });
    const timer = setTimeout(() => child.kill('SIGKILL'), timeoutMs);
    child.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      if (code === 0) resolve(captureStderr ? stderr : stdout);
      // `stopped`: killed by the timer, a restart or low memory, which says nothing about the file.
      else reject(Object.assign(new Error(`ffmpeg exited with ${code ?? signal}: ${stderr.trim()}`), { stopped: code === null }));
    });
  });
}

/**
 * @param {Buffer} buffer  the joined recording
 * @param {'webm'|'ogg'|'m4a'} ext  its container
 * @returns {Promise<Buffer>} the same audio, with a duration and an index
 */
async function makeSeekable(buffer, ext) {
  if (!MUXER_FLAGS[ext]) throw new Error(`No playback format for .${ext}`);
  // The muxer writes the index by seeking back in its output, so it needs files, not pipes.
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'entomate-playback-'));
  const input = path.join(dir, `in.${ext}`);
  const output = path.join(dir, `out.${ext}`);
  try {
    await fs.writeFile(input, buffer);
    await run('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-i', input, '-map', '0:a', '-c', 'copy', ...MUXER_FLAGS[ext], output]);
    return await fs.readFile(output);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

async function encodeSpeechAudio(inputPath, outputPath, bitrate, { constantBitrate = false, complexity = 10, timeoutMs = 10 * 60 * 1000 } = {}) {
  await run('ffmpeg', [
    '-hide_banner', '-loglevel', 'error', '-y', '-i', inputPath,
    '-vn', '-ac', '1', '-c:a', 'libopus', '-b:a', String(bitrate), '-application', 'voip', '-compression_level', String(complexity),
    ...(constantBitrate ? ['-vbr', 'off', '-frame_duration', '60'] : []),
    ...MUXER_FLAGS.webm, outputPath,
  ], timeoutMs);
}

/**
 * Make seekable speech audio from a bot recording. If the standard copy
 * exceeds the byte limit, encode the original again at a bitrate sized for
 * the full audio timeline. The upload only gets a complete file.
 * @param {string} inputPath
 * @param {string} outputPath  a .webm path
 * @param {number} [maxBytes]  storage limit for the resulting file
 * @returns {Promise<number>} duration in ms (0 when ffprobe could not tell)
 */
async function extractSpeechAudio(inputPath, outputPath, maxBytes) {
  await encodeSpeechAudio(inputPath, outputPath, SPEECH_BITRATE);
  const durationMs = await audioDuration(outputPath).catch(() => 0);
  if (maxBytes == null || (await fs.stat(outputPath)).size <= maxBytes) return durationMs;

  const fullDurationMs = durationMs || await audioDuration(inputPath);
  const budgetBitsPerSecond = maxBytes * 8_000 / fullDurationMs;
  const bitrate = Math.min(SPEECH_BITRATE, Math.floor(budgetBitsPerSecond * 0.95) - WEBM_OVERHEAD_BITS_PER_SECOND);
  if (bitrate < MIN_OPUS_BITRATE) throw new Error('Recording cannot fit the storage limit at a supported audio bitrate.');

  await encodeSpeechAudio(inputPath, outputPath, bitrate, { constantBitrate: true });
  if ((await fs.stat(outputPath)).size > maxBytes) throw new Error('Compressed recording exceeds the storage limit.');
  return audioDuration(outputPath).catch(() => fullDurationMs);
}

async function audioDuration(file) {
  const out = await run('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=nw=1:nk=1', file]);
  const seconds = Number(out.trim());
  if (!Number.isFinite(seconds) || seconds <= 0) throw new Error('Recording duration is unavailable');
  return Math.round(seconds * 1000);
}

/** Render seekable mono Opus on the room recording clock. Inputs are local files. */
async function renderAlignedAudio(clips, durationMs, output, adjusted = false, bleedEdits = []) {
  const filters = clips.map(({ startMs, endMs }, i) => (
    `[${i}:a:0]asetpts=PTS-STARTPTS,aresample=48000:async=1:first_pts=0,aformat=channel_layouts=mono,` +
    `atrim=duration=${(endMs - startMs) / 1000},adelay=${startMs},` +
    `apad,atrim=duration=${durationMs / 1000}[${bleedEdits.length ? 'raw' : 'stem'}${i}]`
  ));
  for (const [i, clip] of clips.entries()) {
    const sources = bleedEdits.map((edit, index) => edit.source === clip.track ? `[ref${index}]` : '').filter(Boolean);
    if (bleedEdits.length) {
      filters.push(sources.length ? `[raw${i}]asplit=${sources.length + 1}[stem${i}]${sources.join('')}`
        : `[raw${i}]anull[stem${i}]`);
    }
    filters.push(clip.gainDb == null ? `[stem${i}]anull[a${i}]` : `[stem${i}]volume=${clip.gainDb}dB[a${i}]`);
  }
  for (const [i, edit] of bleedEdits.entries()) {
    const startSample = edit.startMs * 48;
    const refStart = startSample - edit.delaySamples * 6;
    const samples = (edit.endMs - edit.startMs) * 48;
    const targetGain = clips.find(clip => clip.track === edit.target)?.gainDb ?? 0;
    const reduction = -edit.gain * 0.9 * 10 ** (targetGain / 20);
    filters.push(`[ref${i}]atrim=start_sample=${refStart}:end_sample=${refStart + samples},asetpts=PTS-STARTPTS,` +
      `volume=${reduction},afade=t=in:ss=0:ns=960,afade=t=out:ss=${samples - 960}:ns=960[edit${i}]`);
    let aligned = `[edit${i}]`;
    if (startSample > 0) {
      filters.push(`anullsrc=r=48000:cl=mono,atrim=end_sample=${startSample}[lead${i}]`);
      filters.push(`[lead${i}]${aligned}concat=n=2:v=0:a=1[aligned${i}]`);
      aligned = `[aligned${i}]`;
    }
    filters.push(`${aligned}apad,atrim=end_sample=${durationMs * 48}[bleed${i}]`);
  }
  const mix = clips.map((_, i) => `[a${i}]`).join('') + bleedEdits.map((_, i) => `[bleed${i}]`).join('');
  const limiter = adjusted ? 'alimiter=limit=0.85:level=0:latency=1' : 'alimiter=limit=0.95:latency=1';
  filters.push(`${mix}amix=inputs=${clips.length + bleedEdits.length}:normalize=0,${limiter}[audio]`);
  await run('ffmpeg', [
    '-nostdin', '-hide_banner', '-loglevel', 'error', '-protocol_whitelist', 'file', '-y',
    ...clips.flatMap(clip => ['-i', clip.file]), '-filter_complex', filters.join(';'), '-map', '[audio]',
    '-c:a', 'libopus', '-b:a', '48k', ...MUXER_FLAGS.webm, output,
  ], 5 * 60 * 1000);
}

async function readMicBleedAudio(input, output, startMs, endMs, rate) {
  await run('ffmpeg', [
    '-nostdin', '-hide_banner', '-loglevel', 'error', '-protocol_whitelist', 'file', '-y',
    '-ss', String(startMs / 1000), '-i', input, '-t', String((endMs - startMs) / 1000),
    '-map', '0:a:0', '-ac', '1', '-ar', String(rate), '-c:a', 'pcm_f32le', '-f', 'f32le', output,
  ]);
  const bytes = await fs.readFile(output);
  return new Float32Array(bytes.buffer, bytes.byteOffset, bytes.length / 4);
}

/** Decode the joined MediaRecorder stream to indexed speech audio before seeking into it. */
async function prepareTranscriptionAudio(input, output) {
  await run('ffmpeg', [
    '-nostdin', '-hide_banner', '-loglevel', 'error', '-protocol_whitelist', 'file', '-y', '-i', input,
    '-map', '0:a:0', '-af', speechClock(16000), '-ac', '1', '-c:a', 'flac', output,
  ], 10 * 60 * 1000);
  return audioDuration(output);
}

async function extractTranscriptionClip(input, output, startMs, durationMs) {
  await run('ffmpeg', [
    '-nostdin', '-hide_banner', '-loglevel', 'error', '-y', '-ss', String(startMs / 1000), '-i', input,
    '-t', String(durationMs / 1000), '-c:a', 'flac', output,
  ]);
}

async function measureAudioLoudness(file) {
  const output = await run('ffmpeg', [
    '-nostdin', '-hide_banner', '-nostats', '-protocol_whitelist', 'file', '-i', file,
    '-map', '0:a:0', '-af', 'loudnorm=print_format=json', '-f', 'null', '-',
  ], TIMEOUT_MS, 0, true);
  const stats = JSON.parse(output.slice(output.lastIndexOf('{'), output.lastIndexOf('}') + 1));
  const loudness = Number(stats.input_i);
  const peak = Number(stats.input_tp);
  return Number.isFinite(loudness) && loudness >= -55 && Number.isFinite(peak) ? { loudness, peak } : null;
}

async function exportAudioRange(input, output, startMs, endMs) {
  await run('ffmpeg', [
    '-nostdin', '-hide_banner', '-loglevel', 'error', '-protocol_whitelist', 'file',
    '-ss', String(startMs / 1000), '-i', input, '-t', String((endMs - startMs) / 1000),
    '-map', '0:a:0', '-c:a', 'libopus', '-b:a', '96k', ...MUXER_FLAGS.webm, output,
  ]);
}

/** Read a bounded, indexed cloud-storage excerpt on a common sample clock. */
async function decodeEchoClip(url, output, startMs, endMs, channels, sampleRate) {
  if (new URL(url).protocol !== 'https:') throw new Error('Expected a signed HTTPS recording URL');
  await run('ffmpeg', [
    '-nostdin', '-hide_banner', '-loglevel', 'error', '-y',
    '-protocol_whitelist', 'https,tls,tcp,crypto', '-rw_timeout', '8000000',
    '-ss', String(startMs / 1000), '-i', url,
    '-map', '0:a:0', '-vn', '-ac', String(channels), '-ar', String(sampleRate),
    '-af', 'apad', '-t', String((endMs - startMs) / 1000), '-c:a', 'pcm_f32le', '-f', 'f32le', output,
  ], 24_000);
  const bytes = await fs.readFile(output);
  return new Float32Array(bytes.buffer, bytes.byteOffset, bytes.length / 4);
}

async function measureWaveform(inputArgs, timeoutMs = 90_000) {
  let output;
  try {
    output = await run('ffmpeg', [
      '-nostdin', '-hide_banner', '-loglevel', 'error',
      ...inputArgs,
      '-map', '0:a:0', '-t', String(WAVEFORM_LIMIT_SECONDS + 1),
      '-af', PEAK_FILTER, '-f', 'null', '-',
    ], timeoutMs, 16 * 1024 * 1024);
  } catch {
    // ffmpeg's error may include the signed URL.
    throw new Error('The recording audio could not be measured');
  }
  const levels = [...output.matchAll(/^lavfi\.astats\.Overall\.Peak_level=(-?inf|[-+]?\d+(?:\.\d+)?)\r?$/gm)];
  if (!levels.length || levels.length > WAVEFORM_LIMIT_SECONDS * 4) throw new Error('No supported waveform available');
  const count = Math.min(WAVEFORM_BARS, levels.length);
  return Array.from({ length: count }, (_, bar) => {
    const first = Math.floor(bar * levels.length / count);
    const last = Math.floor((bar + 1) * levels.length / count);
    let peak = 0;
    for (let i = first; i < last; i++) {
      const level = Number(levels[i][1]);
      if (Number.isFinite(level)) peak = Math.max(peak, Math.min(1, 10 ** (level / 20)));
    }
    return Math.round(peak * 10_000) / 10_000;
  });
}

/** Stream a signed recording through its audio track and return only numeric waveform data. */
async function readWaveformPeaks(url) {
  if (new URL(url).protocol !== 'https:') throw new Error('Expected a signed HTTPS recording URL');
  return measureWaveform(['-protocol_whitelist', 'https,tls,tcp,crypto', '-rw_timeout', '12000000', '-i', url]);
}

async function readWaveformPeaksFromAudio(audio, timeoutMs) {
  // Use a local file so MP4 inputs can find their index even when it is at the end.
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'entomate-waveform-'));
  const input = path.join(dir, 'recording');
  try {
    await fs.writeFile(input, audio);
    return await measureWaveform(['-protocol_whitelist', 'file', '-i', input], timeoutMs);
  } finally {
    await fs.unlink(input).catch(() => {});
    await fs.rmdir(dir);
  }
}

module.exports = {
  makeSeekable, encodeSpeechAudio, extractSpeechAudio, prepareTranscriptionAudio, extractTranscriptionClip, renderAlignedAudio, audioDuration,
  exportAudioRange, decodeEchoClip, measureAudioLoudness, readMicBleedAudio,
  readWaveformPeaks, readWaveformPeaksFromAudio,
};
