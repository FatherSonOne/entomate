const { findMicBleed, validBleedEdits, SAMPLE_RATE } = require('../services/roomMicBleed');

function voice(seed, gain) {
  let previous = 0;
  return Float32Array.from({ length: 6 * SAMPLE_RATE }, (_, i) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    previous += 0.3 * (seed / 2 ** 31 - 1 - previous);
    return previous * gain * (0.5 + 0.5 * Math.sin(i * 0.00076) ** 2);
  });
}

test('identifies a delayed copy over a second voice and excludes a guest reconnect gap', () => {
  const host = voice(61, 0.48);
  const guest = voice(137, 0.11);
  const delay = 42;
  const audio = Float32Array.from(guest, (sample, i) => {
    if (i >= 16000 && i < 24000) return 0;
    return sample + (host[i - delay] ?? 0) * 0.42;
  });
  const tracks = [
    { track: 'p1', audio: host, durationMs: 6000 },
    { track: 'p2', audio, durationMs: 6000, gaps: [{ startMs: 2000, endMs: 3000 }] },
    { track: 'p3', audio: voice(213, 0.19), durationMs: 6000 },
  ];
  const suggestions = findMicBleed(tracks, 0, 0, 6000);
  expect(suggestions).toHaveLength(2);
  expect(suggestions[0]).toMatchObject({ source: 'p1', target: 'p2', startMs: 6, endMs: 1500, delaySamples: delay });
  expect(suggestions[1]).toMatchObject({ source: 'p1', target: 'p2', startMs: 3500, endMs: 5500, delaySamples: delay });
  const participants = Object.fromEntries(tracks.map(track => [track.track, track]));
  expect(validBleedEdits(suggestions, participants)).toBe(true);
});

test('leaves independent speech alone and rejects invalid or overlapping edits', () => {
  const tracks = [
    { track: 'p1', audio: voice(22, 0.42), durationMs: 6000 },
    { track: 'p2', audio: voice(56, 0.11), durationMs: 6000 },
  ];
  expect(findMicBleed(tracks, 0, 0, 6000)).toEqual([]);
  const participants = Object.fromEntries(tracks.map(track => [track.track, track]));
  const edit = { source: 'p1', target: 'p2', startMs: 800, endMs: 2200, delaySamples: -16, gain: 0.27 };
  expect(validBleedEdits([edit], participants)).toBe(true);
  expect(validBleedEdits([edit, { ...edit, startMs: 1000 }], participants)).toBe(false);
  expect(validBleedEdits([{ ...edit, source: '__proto__' }], participants)).toBe(false);
  expect(validBleedEdits([{ ...edit, source: ['p1'] }], participants)).toBe(false);
});
