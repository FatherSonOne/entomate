/**
 * Which hosts have been told to expect the bot (2026-12-25).
 *
 * A bot that joins someone else's meeting waits in the lobby until the host
 * lets it in, and half of the real calls were lost there. Upcoming offers a
 * short message for the host; this remembers that the person copied or shared
 * it (or said the host knows), so the list only asks about the others.
 * Entomate never sends the message, so this is the person's word, not proof.
 *
 * Stored in user_settings.calendar_json.host_told as { [key]: savedAt }. The
 * key is `series:<recurringEventId>` for a recurring meeting (same host every
 * time), else the event key (`<eventId>@<startIso>`).
 */

'use strict';

const { seriesKey } = require('./followUpPrefs');

const MAX = 200;
const KEEP_PAST_MS = 24 * 60 * 60 * 1000;
const KEEP_SERIES_MS = 180 * 24 * 60 * 60 * 1000;

const safeKey = (k) => typeof k === 'string' && k.length >= 3 && k.length <= 1100 &&
  !['__proto__', 'constructor', 'prototype'].includes(k);

/** Valid marks only: past meetings go after a day, a series after half a year without a new message. */
function normalize(raw, now = new Date()) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const at = now.getTime();
  return Object.fromEntries(Object.entries(raw)
    .filter(([k, saved]) => {
      const savedAt = typeof saved === 'string' ? Date.parse(saved) : NaN;
      if (!safeKey(k) || !Number.isFinite(savedAt)) return false;
      if (k.startsWith('series:')) return savedAt > at - KEEP_SERIES_MS;
      return Date.parse(k.slice(k.lastIndexOf('@') + 1)) > at - KEEP_PAST_MS;
    })
    .sort((a, b) => b[1].localeCompare(a[1]))
    .slice(0, MAX));
}

/** When the host of this meeting was told, or null. */
function toldAt(marks, { eventKey, copyKeys = [], seriesId = null }) {
  for (const k of [seriesKey(seriesId), eventKey, ...copyKeys]) {
    if (k && Object.hasOwn(marks, k)) return marks[k];
  }
  return null;
}

/** Mark the host as told, or take it back. Returns the next marks. */
function mark(raw, { eventKey, copyKeys = [], seriesId = null, told }, now = new Date()) {
  const next = normalize(raw, now);
  const own = [eventKey, ...copyKeys];
  for (const k of [seriesKey(seriesId), ...own]) delete next[k];
  if (told) for (const k of seriesId ? [seriesKey(seriesId)] : own) next[k] = now.toISOString();
  return normalize(next, now);
}

module.exports = { normalize, toldAt, mark };
