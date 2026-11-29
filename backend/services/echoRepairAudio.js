'use strict';

const SAMPLE_RATE = 48000;
const DECIMATION = 24;
const SCAN_RATE = SAMPLE_RATE / DECIMATION;
const BLOCK = 3 * SAMPLE_RATE;
const FADE = Math.round(0.018 * SAMPLE_RATE);
const TAP_COUNT = 33;

function downsample(audio) {
  const result = new Float32Array(Math.floor(audio.length / DECIMATION));
  for (let sample = 0; sample < result.length; sample++) {
    let sum = 0;
    for (let i = 0; i < DECIMATION; i++) sum += audio[sample * DECIMATION + i];
    result[sample] = sum / DECIMATION;
  }
  return result;
}

function findDelay(mic, tab, start, end) {
  const first = Math.ceil(start / DECIMATION);
  const last = Math.floor(end / DECIMATION);
  const count = last - first;
  const maxLag = Math.round(0.36 * SCAN_RATE);
  const minLag = Math.round(0.003 * SCAN_RATE);
  if (count < SCAN_RATE * 0.22) return null;
  let micPower = 0;
  let micSum = 0;
  for (let i = first; i < last; i++) {
    micPower += mic[i] ** 2;
    micSum += mic[i];
  }
  const micVariance = micPower - micSum ** 2 / count;
  if (micVariance < count * 0.002 ** 2) return null;
  let delay = 0;
  let peak = 0;
  const scores = new Float32Array(maxLag + 1);
  for (let lag = minLag; lag <= maxLag; lag++) {
    let tabPower = 0;
    let tabSum = 0;
    let paired = 0;
    for (let i = Math.max(first, lag); i < last; i++) {
      const reference = tab[i - lag];
      tabPower += reference * reference;
      tabSum += reference;
      paired += mic[i] * reference;
    }
    const variance = tabPower - tabSum ** 2 / count;
    if (variance < count * 0.004 ** 2) continue;
    const score = Math.abs(paired - micSum * tabSum / count) / Math.sqrt(variance * micVariance);
    scores[lag] = score;
    if (score > peak) {
      peak = score;
      delay = lag;
    }
  }
  if (peak < 0.24 || scores.some((score, lag) => Math.abs(lag - delay) > 14 && score > peak - 0.045)) return null;
  return delay * DECIMATION;
}

function fitEcho(mic, tab, start, end, delay) {
  let fineDelay = delay;
  let best = 0;
  const first = Math.max(start, delay + DECIMATION + TAP_COUNT);
  for (let lag = delay - DECIMATION; lag <= delay + DECIMATION; lag++) {
    let paired = 0;
    let power = 0;
    for (let i = first; i < end; i += 8) {
      const reference = tab[i - lag];
      paired += mic[i] * reference;
      power += reference * reference;
    }
    const score = power > 0 ? Math.abs(paired) / Math.sqrt(power) : 0;
    if (score > best) {
      best = score;
      fineDelay = lag;
    }
  }
  if (best === 0) return null;
  const firstTap = fineDelay - Math.floor(TAP_COUNT / 2);
  const correlation = new Float64Array(TAP_COUNT);
  const cross = new Float64Array(TAP_COUNT);
  for (let i = first; i < end; i += 12) {
    const reference = tab[i - firstTap];
    for (let tap = 0; tap < TAP_COUNT; tap++) {
      const shifted = tab[i - firstTap - tap];
      correlation[tap] += reference * shifted;
      cross[tap] += mic[i] * shifted;
    }
  }
  if (correlation[0] <= 0) return null;

  // Fit a short FIR around the measured delay. Regularization limits the
  // contribution of unrelated speech and poorly conditioned reference audio.
  const system = Array.from({ length: TAP_COUNT }, (_, row) =>
    Array.from({ length: TAP_COUNT + 1 }, (_, col) => col === TAP_COUNT
      ? cross[row] : correlation[Math.abs(row - col)] + (row === col ? correlation[0] * 0.035 : 0)));
  for (let pivot = 0; pivot < TAP_COUNT; pivot++) {
    const row = system[pivot];
    if (row[pivot] <= 0) return null;
    for (let next = pivot + 1; next < TAP_COUNT; next++) {
      const scale = system[next][pivot] / row[pivot];
      for (let col = pivot; col <= TAP_COUNT; col++) system[next][col] -= scale * row[col];
    }
  }
  const weights = new Float64Array(TAP_COUNT);
  for (let tap = TAP_COUNT - 1; tap >= 0; tap--) {
    let value = system[tap][TAP_COUNT];
    for (let col = tap + 1; col < TAP_COUNT; col++) value -= system[tap][col] * weights[col];
    weights[tap] = value / system[tap][tap];
  }
  return { firstTap, weights };
}

/** Subtract the mic's estimated speaker leak from both channels of Combined.
 * Mic and Tab include any history used for measuring delay before the clip. */
function repairEcho(mix, mic, tab, history, ranges) {
  const micAnalysis = downsample(mic);
  const tabAnalysis = downsample(tab);
  let repaired = false;
  for (const { startMs, endMs } of ranges) {
    const first = history + startMs * 48;
    const last = Math.min(history + endMs * 48, mic.length, tab.length, history + mix.length / 2);
    for (let start = first; start < last; start += BLOCK) {
      const end = Math.min(start + BLOCK, last);
      const delay = findDelay(micAnalysis, tabAnalysis, Math.max(first, start - SAMPLE_RATE / 2), end);
      if (delay === null) continue;
      const filter = fitEcho(mic, tab, Math.max(first, start - SAMPLE_RATE / 2), end, delay);
      if (!filter) continue;
      let echoPower = 0;
      let micPower = 0;
      let paired = 0;
      for (let i = start; i < end; i += 12) {
        const echo = estimateEcho(tab, i, filter);
        echoPower += echo * echo;
        micPower += mic[i] * mic[i];
        paired += echo * mic[i];
      }
      if (echoPower <= 0 || micPower <= 0 || paired / Math.sqrt(echoPower * micPower) < 0.27) continue;
      const strength = Math.min(1, paired / echoPower) * 0.9;
      for (let i = start; i < end; i++) {
        const gain = strength * Math.min(1, (i - start) / FADE, (end - i - 1) / FADE);
        const echo = estimateEcho(tab, i, filter) * gain;
        const offset = (i - history) * 2;
        mix[offset] -= echo;
        mix[offset + 1] -= echo;
      }
      repaired = true;
    }
  }
  return repaired;
}

function estimateEcho(tab, sample, { firstTap, weights }) {
  let result = 0;
  for (let tap = 0; tap < TAP_COUNT; tap++) result += (tab[sample - firstTap - tap] ?? 0) * weights[tap];
  return result;
}

function encodeStereoWave(samples) {
  const dataSize = samples.length * 2;
  const wav = Buffer.allocUnsafe(44 + dataSize);
  wav.write('RIFF', 0);
  wav.writeUInt32LE(dataSize + 36, 4);
  wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(2, 22);
  wav.writeUInt32LE(SAMPLE_RATE, 24);
  wav.writeUInt32LE(SAMPLE_RATE * 4, 28);
  wav.writeUInt16LE(4, 32);
  wav.writeUInt16LE(16, 34);
  wav.write('data', 36);
  wav.writeUInt32LE(dataSize, 40);
  for (let i = 0; i < samples.length; i++) {
    wav.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(samples[i] * 32768))), 44 + i * 2);
  }
  return wav;
}

module.exports = { repairEcho, encodeStereoWave, SAMPLE_RATE };
