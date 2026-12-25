/**
 * Web push about a bot to the person who sent it: waiting in the lobby, recording,
 * left the call, failed, and what became of the minutes. Reaches their phone or
 * desktop with Entomate closed (service worker frontend/public/sw.js).
 *
 * VAPID keys come from the service-role-only function public.push_vapid_keys()
 * (private.push_keys), or VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY / VAPID_SUBJECT env.
 * Each kind is sent once per bot (bot_sessions.live_state.pushed). Subscriptions the
 * push service says are gone (410, or 404 twice) are deleted; other failures are
 * kept on the row (last_error).
 */

'use strict';

const webpush = require('web-push');
const { supabaseAdmin } = require('../config/supabase');
const log = require('../utils/log');

const db = () => supabaseAdmin;
const TTL_MS = 10 * 60 * 1000;
let keyCache = { keys: null, at: 0 };

/** { publicKey, privateKey, subject } or null when push is not set up. */
async function vapidKeys() {
  if (process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY) {
    return { publicKey: process.env.VAPID_PUBLIC_KEY, privateKey: process.env.VAPID_PRIVATE_KEY, subject: process.env.VAPID_SUBJECT || 'https://entomate.logosvision.org' };
  }
  if (keyCache.keys && Date.now() - keyCache.at < TTL_MS) return keyCache.keys;
  const { data, error } = await db().rpc('push_vapid_keys');
  if (error) {
    log.warn('[botPush] could not read VAPID keys', { error: error.message });
    return keyCache.keys;
  }
  const row = Array.isArray(data) ? data[0] : data;
  keyCache = { keys: row?.public_key ? { publicKey: row.public_key, privateKey: row.private_key, subject: row.subject } : null, at: Date.now() };
  return keyCache.keys;
}

async function publicKey() {
  return (await vapidKeys())?.publicKey || null;
}

async function saveSubscription(userId, sub, userAgent) {
  const endpoint = sub?.endpoint;
  const p256dh = sub?.keys?.p256dh;
  const auth = sub?.keys?.auth;
  if (!userId || typeof endpoint !== 'string' || !/^https:\/\//.test(endpoint) || !p256dh || !auth) {
    const err = new Error('Invalid push subscription');
    err.status = 400;
    throw err;
  }
  const { error } = await db().from('push_subscriptions').upsert({
    user_id: userId, endpoint, p256dh: String(p256dh), auth: String(auth),
    user_agent: userAgent ? String(userAgent).slice(0, 300) : null, last_error: null
  }, { onConflict: 'endpoint' });
  if (error) throw error;
}

async function removeSubscription(userId, endpoint) {
  const { error } = await db().from('push_subscriptions').delete().eq('user_id', userId).eq('endpoint', endpoint);
  if (error) throw error;
}

/**
 * Send one notification to every device the user turned push on for.
 * Returns { sent, failures: [{ status, body }] }. A subscription is deleted when the
 * push service says 410 (unsubscribed), or 404 twice in a row; any other failure is
 * kept on the row (last_error) with the push service's status and reply.
 */
async function notifyUserDetailed(userId, payload) {
  const out = { sent: 0, failures: [] };
  if (!userId) return out;
  const keys = await vapidKeys();
  if (!keys) return out;
  const { data: subs, error } = await db().from('push_subscriptions').select('id, endpoint, p256dh, auth, last_error').eq('user_id', userId);
  if (error) throw error;
  for (const s of subs || []) {
    try {
      await webpush.sendNotification(
        { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
        JSON.stringify(payload),
        { vapidDetails: { subject: keys.subject, publicKey: keys.publicKey, privateKey: keys.privateKey }, TTL: 60 * 60, urgency: 'high' }
      );
      out.sent += 1;
      await db().from('push_subscriptions').update({ last_sent_at: new Date().toISOString(), last_error: null }).eq('id', s.id);
    } catch (err) {
      const status = err?.statusCode || null;
      const body = String(err?.body || err?.message || err).slice(0, 400);
      const host = (() => { try { return new URL(s.endpoint).host; } catch { return null; } })();
      log.warn('[botPush] send failed', { status, body, host });
      out.failures.push({ status, body, host });
      const gone = status === 410 || (status === 404 && String(s.last_error || '').startsWith('404'));
      if (gone) {
        await db().from('push_subscriptions').delete().eq('id', s.id);
      } else {
        await db().from('push_subscriptions').update({ last_error: `${status || 'error'} ${body}`.slice(0, 500) }).eq('id', s.id);
      }
    }
  }
  return out;
}

/** Send one notification to every device the user turned push on for. Returns devices reached. */
async function notifyUser(userId, payload) {
  return (await notifyUserDetailed(userId, payload)).sent;
}

const PLATFORM = { meet: 'Google Meet', zoom: 'Zoom', teams: 'Microsoft Teams' };
const titleOf = (s) => s.title || `your ${PLATFORM[s.platform] || 'meeting'} call`;
const nameOf = (s) => s.live_state?.botName || 'Meet Mate';

/** The words for each kind, or null for kinds that are not sent. */
function messageFor(kind, s, extra = {}) {
  const t = titleOf(s);
  const meeting = `/meetings/${s.meeting_id}`;
  switch (kind) {
    case 'lobby': return { title: 'Bot waiting in the lobby', body: `Ask the host of ${t} to admit "${nameOf(s)}".`, url: `/bot/live/${s.id}` };
    case 'recording': return { title: 'Bot is recording', body: `${nameOf(s)} is in ${t} and recording.`, url: `/bot/live/${s.id}` };
    case 'left': return { title: 'Bot left the call', body: `${t} ended. Writing the minutes now.`, url: meeting };
    case 'failed': return { title: 'Bot could not finish', body: extra.reason ? `${t}: ${extra.reason}` : `The bot could not finish ${t}.`, url: meeting };
    case 'minutes_ready': return { title: 'Minutes ready', body: `The minutes for ${t} are ready.`, url: `${meeting}?debrief=1` };
    case 'no_meeting': return { title: 'No meeting took place', body: `The bot heard only background talk in ${t}, so there are no decisions or tasks.`, url: meeting };
    case 'nothing_heard': return { title: 'No minutes: nobody spoke', body: `The bot recorded ${t} but heard no speech.`, url: meeting };
    case 'needs_opt_out': return { title: 'Who opted out?', body: `Someone opted out of ${t}. Say who they were so the minutes can be written without them.`, url: meeting };
    case 'minutes_failed': return { title: 'Minutes failed', body: `Entomate could not write the minutes for ${t}. Open it to try again.`, url: meeting };
    default: return null;
  }
}

/**
 * Tell the bot's sender about `kind`, once per bot. Never throws: push must not
 * break a webhook or the minutes pipeline.
 */
async function notifyBot(sessionId, kind, extra = {}) {
  try {
    const { data: s, error } = await db().from('bot_sessions')
      .select('id, title, platform, meeting_id, live_state, consent_acknowledged_by')
      .eq('id', sessionId).maybeSingle();
    if (error) throw error;
    if (!s?.consent_acknowledged_by) return { sent: 0, skipped: 'no_sender' };
    const pushed = Array.isArray(s.live_state?.pushed) ? s.live_state.pushed : [];
    if (pushed.includes(kind)) return { sent: 0, skipped: 'already_sent' };
    const msg = messageFor(kind, s, extra);
    if (!msg) return { sent: 0, skipped: 'unknown_kind' };
    await db().from('bot_sessions')
      .update({ live_state: { ...(s.live_state || {}), pushed: [...pushed, kind] } })
      .eq('id', sessionId);
    const sent = await notifyUser(s.consent_acknowledged_by, { ...msg, tag: `bot-${sessionId}`, kind });
    return { sent };
  } catch (err) {
    log.warn('[botPush] notify failed', { sessionId, kind, error: err.message });
    return { sent: 0, error: err.message };
  }
}

module.exports = { vapidKeys, publicKey, saveSubscription, removeSubscription, notifyUser, notifyUserDetailed, notifyBot, messageFor };
