'use strict';

const SAMPLE_RATE = 8000;
const MAX_DELAY = SAMPLE_RATE * 0.12;
const WINDOW_MS = 500;
const MAX_EDITS = 40;
const FLOOR = 0.006;

function meanSquare(audio, first, last) {
  let power = 0;
  for (let i = first; i < last; i += 4) power += audio[i] ** 2;
  return power / Math.ceil((last - first) / 4);
}

function matchLeak(source, target, first, last) {
  let power = 0;
  for (let i = first; i < last; i += 4) power += target[i] ** 2;
  if (power === 0) return null;
  const measure = delay => {
    let dot = 0;
    let energy = 0;
    for (let i = first; i < last; i += 4) {
      const sample = source[i - delay] ?? 0;
      dot += sample * target[i];
      energy += sample * sample;
    }
    return energy > 0 ? { delay, gain: dot / energy, score: dot / Math.sqrt(power * energy) }
      : { delay, gain: 0, score: 0 };
  };
  const candidates = [];
  let best = { delay: 0, gain: 0, score: 0 };
  for (let delay = -MAX_DELAY; delay <= MAX_DELAY; delay += 4) {
    const candidate = measure(delay);
    candidates.push(candidate);
    if (candidate.score > best.score) best = candidate;
  }
  const coarse = best.delay;
  for (let delay = Math.max(-MAX_DELAY, coarse - 3); delay <= Math.min(MAX_DELAY, coarse + 3); delay++) {
    const candidate = measure(delay);
    if (candidate.score > best.score) best = candidate;
  }
  if (best.score < 0.68 || best.gain < 0.055 || best.gain > 0.72 ||
      candidates.some(candidate => Math.abs(candidate.delay - best.delay) > 32 && candidate.score > best.score - 0.055)) return null;
  return best;
}

function hasCoverage(track, startMs, endMs) {
  return startMs >= 0 && endMs <= track.durationMs && !(track.gaps ?? []).some(gap =>
    gap.startMs < endMs && (gap.endMs ?? Infinity) > startMs);
}

/** Analyze the common room clock. Audio starts at originMs and may include preroll. */
function findMicBleed(tracks, originMs, startMs, endMs) {
  const edits = [];
  let active = new Map();
  const finish = edit => {
    if (edit?.windows >= 2 && edits.length < MAX_EDITS) {
      const { source, target, startMs, endMs, delay, gain, windows } = edit;
      edits.push({ source, target, startMs: Math.max(startMs, Math.ceil(delay / 8)), endMs,
        delaySamples: delay, gain: Math.round(gain / windows * 1000) / 1000 });
    }
  };
  for (let start = startMs; start + WINDOW_MS <= endMs && edits.length < MAX_EDITS; start += WINDOW_MS) {
    const end = start + WINDOW_MS;
    const first = (start - originMs) * 8;
    const last = (end - originMs) * 8;
    const ready = tracks.filter(track => hasCoverage(track, Math.max(0, start - 120), end + 120) && track.audio.length >= last)
      .map(track => ({ ...track, level: meanSquare(track.audio, first, last) }))
      .filter(track => track.level >= FLOOR ** 2);
    const next = new Map();
    for (const target of ready) {
      let best;
      for (const source of ready) {
        if (source.track === target.track || source.level < target.level * 1.5) continue;
        const match = matchLeak(source.audio, target.audio, first, last);
        if (match && (!best || match.score > best.score)) best = { ...match, source: source.track };
      }
      if (!best) continue;
      const previous = active.get(target.track);
      if (previous?.source === best.source && Math.abs(previous.delay - best.delay) <= 2) {
        next.set(target.track, { ...previous, endMs: end, gain: previous.gain + best.gain, windows: previous.windows + 1 });
      } else {
        finish(previous);
        next.set(target.track, { source: best.source, target: target.track, startMs: start, endMs: end,
          delay: best.delay, gain: best.gain, windows: 1 });
      }
    }
    for (const [track, edit] of active) if (!next.has(track)) finish(edit);
    active = next;
  }
  for (const edit of active.values()) finish(edit);
  return edits.sort((a, b) => a.startMs - b.startMs || a.target.localeCompare(b.target));
}

function validBleedEdits(edits, participants) {
  if (!Array.isArray(edits) || edits.length > MAX_EDITS) return false;
  const ordered = [...edits].sort((a, b) => (a?.startMs ?? 0) - (b?.startMs ?? 0));
  const lastEnd = new Map();
  return ordered.every(edit => {
    const { source, target, gain, startMs, endMs, delaySamples } = edit ?? {};
    if (typeof source !== 'string' || typeof target !== 'string' ||
        !/^p[1-9]\d{0,2}$/.test(source) || !/^p[1-9]\d{0,2}$/.test(target) ||
        source === target || !participants[source] || !participants[target] ||
        !Number.isSafeInteger(startMs) || !Number.isSafeInteger(endMs) || endMs - startMs < 500 ||
        startMs < (lastEnd.get(target) ?? 0) ||
        !Number.isSafeInteger(delaySamples) || Math.abs(delaySamples) > MAX_DELAY ||
        !Number.isFinite(gain) || gain < 0.055 || gain > 0.72) return false;
    const delayMs = delaySamples / 8;
    if (!hasCoverage(participants[target], startMs, endMs) ||
        !hasCoverage(participants[source], startMs - delayMs, endMs - delayMs)) return false;
    lastEnd.set(target, endMs);
    return true;
  });
}

module.exports = { findMicBleed, validBleedEdits, SAMPLE_RATE };
