/**
 * Emails about a bot to the person who sent it, for when they are in the call and
 * not looking at Entomate:
 *   - waiting in the lobby for 5+ minutes: ask the host to admit it (once per bot);
 *   - failed or never admitted: what happened, with the bot's receipt (once per bot).
 * The calendar's "no bot was sent" email stays in calendarAutoJoin.js.
 * Each email is marked on bot_sessions.live_state so a retry never sends it twice.
 */

'use strict';

const { supabaseAdmin } = require('../config/supabase');
const { buildBotReceipt } = require('./botReceipt');
const log = require('../utils/log');

const db = () => supabaseAdmin;
const LOBBY_ALERT_AFTER_MS = 5 * 60 * 1000;
const BOT_NAME = 'Meet Mate';
const nameOf = (s) => s.live_state?.botName || BOT_NAME;
const SILENCE_ALERT_AFTER_MS = 10 * 60 * 1000; // bots arrive early and people join late: quiet first minutes are normal
const PLATFORM = { meet: 'Google Meet', zoom: 'Zoom', teams: 'Microsoft Teams' };

function escapeHtml(v) {
  return String(v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}
const appUrl = () => (process.env.FRONTEND_URL || 'https://entomate.app').replace(/\/$/, '');
const titleOf = (s) => s.title || `your ${PLATFORM[s.platform] || 'meeting'} call`;

async function emailOf(userId) {
  if (!userId) return null;
  try {
    const { data } = await db().auth.admin.getUserById(userId);
    return data?.user?.email || null;
  } catch {
    return null;
  }
}

/** Claim the right to send one kind of email for this bot. False if already sent. */
async function claim(session, flag) {
  if (session.live_state?.[flag]) return false;
  const { data, error } = await db()
    .from('bot_sessions')
    .update({ live_state: { ...(session.live_state || {}), [flag]: new Date().toISOString() } })
    .eq('id', session.id)
    .is(`live_state->>${flag}`, null)
    .select('id');
  if (error) throw error;
  return Array.isArray(data) ? data.length > 0 : Boolean(data);
}

const SESSION_FIELDS = 'id, title, platform, meeting_url, status, live_state, events, calendar_event_key, consent_acknowledged_by, created_at, started_at, ended_at, recall_bot_id, failure_reason';

/** "Your bot is waiting to be admitted" for bots in a lobby for 5+ minutes. */
async function sendLobbyAlerts(now = new Date()) {
  if (!db()) return { sent: 0 };
  const { data, error } = await db()
    .from('bot_sessions')
    .select(SESSION_FIELDS)
    .eq('status', 'joining')
    .gte('created_at', new Date(now.getTime() - 3 * 60 * 60 * 1000).toISOString());
  if (error) throw error;
  let sent = 0;
  for (const s of data || []) {
    const lobbyAt = Date.parse(s.live_state?.lobbyAt);
    if (!Number.isFinite(lobbyAt) || now.getTime() - lobbyAt < LOBBY_ALERT_AFTER_MS || s.live_state?.lobbyEmailedAt) continue;
    try {
      const to = await emailOf(s.consent_acknowledged_by);
      if (!to || !(await claim(s, 'lobbyEmailedAt'))) continue;
      const mins = Math.round((now.getTime() - lobbyAt) / 60_000);
      const title = titleOf(s);
      const subject = `Your bot is waiting to be admitted to "${title}"`;
      const BOT_NAME = nameOf(s);
      const text = `${BOT_NAME} has been waiting in the lobby of "${title}" for ${mins} minutes. `
        + `Ask the host to click Admit for "${BOT_NAME}". It waits up to 40 minutes in total.\n\nWatch it from ${appUrl()}/bot`;
      const html = `<p><strong>${escapeHtml(BOT_NAME)}</strong> has been waiting in the lobby of <strong>${escapeHtml(title)}</strong> for ${mins} minutes.</p>`
        + `<p>Ask the host to click <strong>Admit</strong> for “${escapeHtml(BOT_NAME)}”. It waits up to 40 minutes in total.</p>`
        + `<p><a href="${appUrl()}/bot">Watch it in Entomate</a></p>`;
      await require('./emailService').sendEmail({ to, subject, html, text });
      sent += 1;
    } catch (err) {
      log.warn('[BotAlerts] lobby email failed', { sessionId: s.id, error: err.message });
    }
  }
  return { sent };
}

/** "Your bot did not make it" with the receipt, once per failed bot. */
async function sendFailureAlert(sessionId) {
  if (!db()) return false;
  const { data: s, error } = await db().from('bot_sessions').select(SESSION_FIELDS).eq('id', sessionId).maybeSingle();
  if (error) throw error;
  if (!s || !['failed', 'timeout'].includes(s.status) || s.live_state?.failEmailedAt) return false;
  const to = await emailOf(s.consent_acknowledged_by);
  if (!to) return false;
  let recallBot = null;
  let recallError = null;
  if (s.recall_bot_id) {
    try {
      recallBot = await require('./botOrchestrator').getRecallBotState(s.id);
    } catch (err) {
      recallError = err.message;
    }
  }
  if (!(await claim(s, 'failEmailedAt'))) return false;
  const receipt = buildBotReceipt({ session: s, recallBot, recallError });
  const title = titleOf(s);
  const subject = `Your bot did not make it into "${title}"`;
  const text = `${receipt.text}\n\nThe full receipt is on ${appUrl()}/bot. You can still record from the browser at ${appUrl()}/meetings.`;
  const rows = receipt.steps.map((st) => `<tr><td style="padding:4px 10px 4px 0">${st.at && !st.bad ? '✓' : '✗'}</td>`
    + `<td style="padding:4px 16px 4px 0">${escapeHtml(st.label)}</td>`
    + `<td style="padding:4px 0;font-family:monospace;color:#666">${st.at ? escapeHtml(new Date(st.at).toUTCString().replace(' GMT', ' UTC')) : '—'}</td></tr>`).join('');
  const html = `<p><strong>${escapeHtml(receipt.verdict)}</strong></p>`
    + (receipt.why ? `<p>Why it left: ${escapeHtml(receipt.why)}</p>` : '')
    + `<table style="border-collapse:collapse;font-size:14px">${rows}</table>`
    + `<p style="color:#666;font-size:12px">From ${escapeHtml(receipt.source)}. Session ${escapeHtml(s.id)}.</p>`
    + `<p><a href="${appUrl()}/bot">Open the receipt in Entomate</a> · <a href="${appUrl()}/meetings">Record from the browser</a></p>`;
  await require('./emailService').sendEmail({ to, subject, html, text });
  return true;
}

/**
 * When Entomate last had proof the bot hears the call: the last caption line, or the
 * moment recording (re)started if that is later. Null when there is nothing to judge by.
 */
function lastSignalAt(s) {
  const times = [s.live_state?.heard?.lastAt, s.live_state?.recordingAt].map((t) => Date.parse(t)).filter(Number.isFinite);
  return times.length ? Math.max(...times) : null;
}

/**
 * "The bot hears nothing": a recording bot with live captions on and no caption line
 * for 10 minutes. Emailed once per bot, and noted on its receipt.
 */
async function sendSilenceAlerts(now = new Date()) {
  if (!db()) return { sent: 0 };
  const { data, error } = await db()
    .from('bot_sessions')
    .select(SESSION_FIELDS)
    .eq('status', 'in_call')
    .gte('created_at', new Date(now.getTime() - 24 * 60 * 60 * 1000).toISOString());
  if (error) throw error;
  let sent = 0;
  for (const s of data || []) {
    const ls = s.live_state || {};
    if (ls.recording !== true || ls.captions !== true || ls.pausedByYou || ls.silenceEmailedAt) continue;
    const last = lastSignalAt(s);
    if (last == null || now.getTime() - last < SILENCE_ALERT_AFTER_MS) continue;
    try {
      const to = await emailOf(s.consent_acknowledged_by);
      if (!to || !(await claim(s, 'silenceEmailedAt'))) continue;
      const mins = Math.round((now.getTime() - last) / 60_000);
      const heardAny = Boolean(ls.heard?.lastAt);
      await require('./botOrchestrator').logBotEvent(s.id, { event: 'silence_alert', quietMinutes: mins });
      const title = titleOf(s);
      const subject = `Your bot hears nothing in "${title}"`;
      const what = heardAny
        ? `No words have reached Entomate for ${mins} minutes.`
        : `${nameOf(s)} has been recording for ${mins} minutes and no words have reached Entomate yet.`;
      const text = `${what} If people are talking, check that "${nameOf(s)}" is still in the meeting and not muted out. `
        + `Recall keeps recording either way, and the full transcript is made after the call.\n\nWatch it from ${appUrl()}/bot`;
      const html = `<p><strong>${escapeHtml(what)}</strong></p>`
        + `<p>If people are talking, check that “${escapeHtml(nameOf(s))}” is still in <strong>${escapeHtml(title)}</strong>. `
        + 'Recall keeps recording either way, and the full transcript is made after the call.</p>'
        + `<p><a href="${appUrl()}/bot">Watch it in Entomate</a></p>`;
      await require('./emailService').sendEmail({ to, subject, html, text });
      sent += 1;
    } catch (err) {
      log.warn('[BotAlerts] silence email failed', { sessionId: s.id, error: err.message });
    }
  }
  return { sent };
}

/** Lobby and silence checks every minute while the server is awake (the auto-join cron keeps it awake). */
let timer = null;
let running = false;
function initialize(intervalMs = 60 * 1000) {
  if (timer || !db()) return;
  timer = setInterval(async () => {
    if (running) return;
    running = true;
    try {
      await sendLobbyAlerts();
      await sendSilenceAlerts();
    } catch (err) {
      log.warn('[BotAlerts] check failed', { error: err.message });
    } finally {
      running = false;
    }
  }, intervalMs);
  if (timer.unref) timer.unref();
}
function stop() {
  if (timer) clearInterval(timer);
  timer = null;
}

module.exports = { sendLobbyAlerts, sendFailureAlert, sendSilenceAlerts, initialize, stop, LOBBY_ALERT_AFTER_MS, SILENCE_ALERT_AFTER_MS };
