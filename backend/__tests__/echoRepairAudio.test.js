const { repairEcho, encodeStereoWave, SAMPLE_RATE } = require('../services/echoRepairAudio');

function voicedSignal(seed, seconds) {
  let smooth = 0;
  return Float32Array.from({ length: seconds * SAMPLE_RATE }, (_, i) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    smooth += 0.1 * (seed / 2 ** 31 - 1 - smooth);
    return smooth * 0.45 * (0.4 + 0.6 * Math.sin(i / 3400) ** 2);
  });
}

test.each([0, 24])('repairs overlapping speech with a %i-sample offset between sources and Combined', shift => {
  const tab = voicedSignal(17, 7);
  const speech = voicedSignal(311, 7);
  const delay = 4601;
  const history = 4800;
  const startMs = 650;
  const endMs = 4600;
  const mix = new Float32Array(6 * SAMPLE_RATE * 2);
  const clean = new Float32Array(mix.length);
  const mic = new Float32Array(tab.length);
  for (let i = 0; i < tab.length; i++) {
    const leaking = i >= history + startMs * 48 && i < history + endMs * 48;
    const echo = leaking ? 0.54 * (tab[i - delay] ?? 0) + 0.12 * (tab[i - delay - 6] ?? 0) : 0;
    mic[i] = speech[i] * 0.5 + echo;
    if (i >= history && i < history + mix.length / 2) {
      const offset = (i - history) * 2;
      const mixedEcho = leaking ? 0.54 * (tab[i - shift - delay] ?? 0) + 0.12 * (tab[i - shift - delay - 6] ?? 0) : 0;
      clean[offset] = tab[i - shift] * 0.91 + speech[i - shift] * 0.5;
      clean[offset + 1] = tab[i - shift] * 0.71 + speech[i - shift] * 0.5;
      mix[offset] = clean[offset] + mixedEcho;
      mix[offset + 1] = clean[offset + 1] + mixedEcho;
    }
  }
  const original = mix.slice();
  expect(repairEcho(mix, mic, tab, history, [{ startMs, endMs }])).toBe(true);
  let before = 0;
  let after = 0;
  let stereoError = 0;
  for (let i = startMs * 96; i < endMs * 96; i += 2) {
    before += (original[i] - clean[i]) ** 2;
    after += (mix[i] - clean[i]) ** 2;
    stereoError = Math.max(stereoError, Math.abs((mix[i] - mix[i + 1]) - (original[i] - original[i + 1])));
  }
  expect(10 * Math.log10(before / after)).toBeGreaterThan(10);
  expect(stereoError).toBeLessThan(1e-6);
  expect(mix.slice(0, startMs * 96)).toEqual(original.slice(0, startMs * 96));
  expect(mix.slice(endMs * 96)).toEqual(original.slice(endMs * 96));
  const wave = encodeStereoWave(mix);
  expect(wave.toString('ascii', 0, 4)).toBe('RIFF');
  expect(wave.readUInt32LE(24)).toBe(48000);
  expect(wave.readUInt32LE(40)).toBe(6 * SAMPLE_RATE * 4);
});

test('keeps unrelated or ambiguous sound out of the repair', () => {
  const local = voicedSignal(122, 2);
  const tab = voicedSignal(14, 2);
  const mix = new Float32Array(2 * local.length).fill(0.15);
  expect(repairEcho(mix, local, tab, 0, [{ startMs: 50, endMs: 1900 }])).toBe(false);
  expect(mix.every(sample => sample === mix[0])).toBe(true);
});
