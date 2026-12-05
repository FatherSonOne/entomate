/**
 * The seekable playback copy, made by the real ffmpeg. Skipped where ffmpeg is not installed.
 *
 * ffmpeg's live WebM (`-live 1`) is written like MediaRecorder's: no duration and no cues.
 */

'use strict';

const { spawnSync } = require('child_process');
const { mkdtemp, readFile, rm, writeFile } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { makeSeekable, extractSpeechAudio, exportAudioRange, renderAlignedAudio, readMicBleedAudio } = require('../services/playbackFile');
const { encodeStereoWave } = require('../services/echoRepairAudio');

const hasFfmpeg = spawnSync('ffmpeg', ['-version'], { windowsHide: true }).status === 0;
const maybe = hasFfmpeg ? test : test.skip;
const withAudioProbe = hasFfmpeg && spawnSync('ffprobe', ['-version'], { windowsHide: true }).status === 0 ? test : test.skip;

/** EBML ids: Duration (0x4489) in Info, and Cues (0x1C53BB6B), the seek index. */
const DURATION = Buffer.from([0x44, 0x89]);
const CUES = Buffer.from([0x1c, 0x53, 0xbb, 0x6b]);

function liveWebm(seconds) {
  const out = spawnSync(
    'ffmpeg',
    ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', `sine=frequency=440:duration=${seconds}`, '-c:a', 'libopus', '-b:a', '64k', '-f', 'webm', '-live', '1', 'pipe:1'],
    { maxBuffer: 64 * 1024 * 1024, windowsHide: true },
  );
  if (out.status !== 0) throw new Error(String(out.stderr));
  return out.stdout;
}

describe('makeSeekable', () => {
  maybe('adds a duration and puts the cues before the audio', async () => {
    const live = liveWebm(10);
    expect(live.includes(CUES)).toBe(false);

    const file = await makeSeekable(live, 'webm');
    const cuesAt = file.indexOf(CUES);
    const firstCluster = file.indexOf(Buffer.from([0x1f, 0x43, 0xb6, 0x75]));
    expect(file.includes(DURATION)).toBe(true);
    expect(cuesAt).toBeGreaterThan(0);
    expect(cuesAt).toBeLessThan(firstCluster);
    // The audio is copied, not re-encoded: about the same size.
    expect(Math.abs(file.length - live.length) / live.length).toBeLessThan(0.1);
  }, 30000);

  maybe('rejects a damaged file', async () => {
    await expect(makeSeekable(Buffer.from('not audio'), 'webm')).rejects.toThrow(/ffmpeg exited/);
  });

  test('rejects an unknown container', async () => {
    await expect(makeSeekable(Buffer.from('x'), 'mp3')).rejects.toThrow(/No playback format/);
  });
});

withAudioProbe('compresses oversized bot audio and preserves seek times across its full duration', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'entomate-bot-audio-test-'));
  try {
    const input = path.join(dir, 'source.wav');
    const standard = path.join(dir, 'standard.webm');
    const compressed = path.join(dir, 'compressed.webm');
    const source = spawnSync('ffmpeg', [
      '-loglevel', 'error',
      '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=19',
      '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=mono:d=1',
      '-f', 'lavfi', '-i', 'sine=frequency=880:sample_rate=48000:duration=10',
      '-filter_complex', '[0:a][1:a][2:a]concat=n=3:v=0:a=1[a]',
      '-map', '[a]', input,
    ], { windowsHide: true });
    expect(source.status).toBe(0);

    const budget = 40_000;
    await extractSpeechAudio(input, standard, 10 * 1024 * 1024);
    expect((await readFile(standard)).length).toBeGreaterThan(budget);

    const duration = await extractSpeechAudio(input, compressed, budget);
    const bytes = await readFile(compressed);
    expect(bytes.length).toBeLessThanOrEqual(budget);
    expect(Math.abs(duration - 30_000)).toBeLessThan(70);
    expect(bytes.indexOf(CUES)).toBeGreaterThan(0);
    expect(bytes.indexOf(CUES)).toBeLessThan(bytes.indexOf(Buffer.from([0x1f, 0x43, 0xb6, 0x75])));

    const samples = await readMicBleedAudio(compressed, path.join(dir, 'seek.pcm'), 19_600, 20_400, 8000);
    const peak = (start, end) => Math.max(...samples.slice(start, end).map(Math.abs));
    expect(peak(0, 2_400)).toBeLessThan(0.01);
    expect(peak(4_000, 6_000)).toBeGreaterThan(0.05);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}, 30000);

maybe('renders only the delayed pickup out of a participant mix during overlapping audio', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'entomate-bleed-render-'));
  try {
    const reference = path.join(dir, 'reference.wav');
    const target = path.join(dir, 'target.wav');
    const before = path.join(dir, 'before.webm');
    const after = path.join(dir, 'after.webm');
    const tone = (frequency, index) => Math.sin(2 * Math.PI * frequency * index / 48000);
    const stereo = value => encodeStereoWave(Float32Array.from({ length: 48000 * 3 * 2 }, (_, i) => value(i >> 1)));
    await writeFile(reference, stereo(i => 0.20 * tone(263, i)));
    await writeFile(target, stereo(i => 0.08 * tone(263, i - 240) + 0.09 * tone(503, i)));
    const clips = [
      { track: 'p1', file: reference, startMs: 0, endMs: 3000, gainDb: -90 },
      { track: 'p2', file: target, startMs: 0, endMs: 3000, gainDb: 0 },
    ];
    await renderAlignedAudio(clips, 3000, before, true);
    await renderAlignedAudio(clips, 3000, after, true, [
      { source: 'p1', target: 'p2', startMs: 500, endMs: 2500, delaySamples: 40, gain: 0.4 },
    ]);
    const read = (file, start, end) => readMicBleedAudio(file, path.join(dir, 'clip.pcm'), start, end, 8000);
    const power = (audio, frequency) => {
      let sine = 0;
      let cosine = 0;
      for (let i = 0; i < audio.length; i++) {
        const phase = 2 * Math.PI * frequency * i / 8000;
        sine += audio[i] * Math.sin(phase);
        cosine += audio[i] * Math.cos(phase);
      }
      return Math.hypot(sine, cosine);
    };
    const original = await read(before, 750, 1750);
    const reduced = await read(after, 750, 1750);
    expect(power(reduced, 263) / power(original, 263)).toBeLessThan(0.25);
    expect(power(reduced, 503) / power(original, 503)).toBeCloseTo(1, 1);
    const preceding = await read(before, 50, 250);
    const precedingAfter = await read(after, 50, 250);
    expect(power(precedingAfter, 263) / power(preceding, 263)).toBeCloseTo(1, 1);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}, 30000);


maybe('exports only the selected part of the recording clock', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'entomate-audio-range-test-'));
  try {
    const input = path.join(dir, 'source.webm');
    const output = path.join(dir, 'clip.webm');
    const source = spawnSync('ffmpeg', [
      '-loglevel', 'error', '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=mono:d=2',
      '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=1',
      '-filter_complex', '[0:a][1:a]concat=n=2:v=0:a=1[a]', '-map', '[a]', '-c:a', 'libopus', input,
    ], { windowsHide: true });
    expect(source.stderr.toString()).toBe('');
    expect(source.status).toBe(0);

    await exportAudioRange(input, output, 1250, 2750);
    const decoded = spawnSync('ffmpeg', [
      '-loglevel', 'error', '-i', output, '-ar', '8000', '-ac', '1', '-f', 's16le', '-',
    ], { windowsHide: true });
    expect(decoded.status).toBe(0);
    const samples = decoded.stdout;
    expect(Math.abs(samples.length / 2 / 8000 - 1.5)).toBeLessThan(0.02);
    const peak = (from, to) => {
      let value = 0;
      for (let i = from * 8000; i < to * 8000; i++) value = Math.max(value, Math.abs(samples.readInt16LE(i * 2)));
      return value;
    };
    expect(peak(0.1, 0.6)).toBeLessThan(25);
    expect(peak(0.9, 1.4)).toBeGreaterThan(1000);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}, 30000);
