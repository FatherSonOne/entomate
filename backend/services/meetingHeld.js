/**
 * Did a meeting take place at all?
 *
 * A bot can sit in a call nobody else joins and record someone's errands and
 * household talk. The summary model filled in "decisions" from that anyway
 * (18 Dec 2026), and the follow-up email sent them to every invitee. So the
 * summary prompt now answers this question first, and the answer is enforced
 * here in code: when no meeting took place there are no decisions, key points,
 * sections or action items, whatever else the model wrote.
 *
 * Stored on meetings.meeting_held (true, false, or null when never checked).
 * Only an explicit "false" counts: a missing or odd answer is a meeting, because
 * hiding a real meeting's minutes is worse than summarizing noise. A person can
 * overrule it with "It was a meeting" on the meeting page.
 */

'use strict';

const NO_MEETING = 'No meeting took place.';

/** What counts as a decision, for every meeting. */
const DECISION_RULES = `

DECISIONS: list only what the people in the meeting agreed on as part of what they met to discuss. Do not list personal errands, household plans, remarks to someone who is not in the meeting, or an option that one person only mentions. Use an empty array when nothing was decided; the number of items in the JSON example is not a target.`;

/** The question itself, asked before anything else is written. */
const CHECK = `

DID A MEETING TAKE PLACE? Decide this first and add it as the first JSON field: "meetingHeld": true or false.
- true: people talk with each other on purpose, or one person presents, teaches, dictates or records notes on purpose. A short call, a personal conversation, a single recorded voice, a poor transcription or some background noise can all still be a meeting.
- false: only when the whole transcript is incidental sound, such as someone waiting for others to join, talk with people in the room who are not in the meeting, TV, music, games, or a microphone test.
- If you are not sure, answer true.
When "meetingHeld" is false, "summary" is one plain sentence saying what kind of sound was recorded, with no names or personal details, and keyPoints, decisions, topics, nextSteps and every section are empty.`;

const ACTION_RULES = `
- Leave out personal errands, household plans and remarks to someone who is not in the meeting`;

/** Prompt text for the summary. `confirmed`: a person already said it was a meeting. */
function summaryRules({ confirmed = false } = {}) {
  return confirmed ? DECISION_RULES : CHECK + DECISION_RULES;
}

/**
 * Read the model's answer and enforce it.
 * @param {object} summaryData  the model's JSON
 * @param {{ confirmed?: boolean }} [opts]
 * @returns {object} the same data with a boolean `meetingHeld`, emptied when it is false
 */
function applyCheck(summaryData, { confirmed = false } = {}) {
  const answer = summaryData?.meetingHeld;
  const held = confirmed || !(answer === false || String(answer).trim().toLowerCase() === 'false');
  if (held) return { ...summaryData, meetingHeld: true };
  const said = String(summaryData.summary || '').trim();
  return {
    ...summaryData,
    meetingHeld: false,
    summary: said.toLowerCase().startsWith('no meeting took place') ? said : `${NO_MEETING} ${said}`.trim(),
    keyPoints: [],
    decisions: [],
    topics: [],
    nextSteps: [],
    sections: [],
    sentiment: null,
    sentimentScore: null,
  };
}

/**
 * Read-only replay of the check over recent transcripts, to test a prompt change
 * against real calls (POST /api/internal/jobs/minutes-check). Saves nothing and
 * logs only ids, the answer and counts, never what was said.
 */
async function replayRecent(limit = 12) {
  const { supabaseAdmin } = require('../config/supabase');
  const ai = require('../config/ai');
  const { data, error } = await supabaseAdmin.from('meetings').select('id, transcript')
    .not('transcript', 'is', null).order('created_at', { ascending: false }).limit(limit);
  if (error) throw error;
  const out = [];
  for (const m of data || []) {
    try {
      const raw = await ai.generateSummary(m.transcript, { addon: summaryRules() });
      const checked = applyCheck(raw);
      out.push(`${m.id.slice(0, 8)} held=${checked.meetingHeld} decisions=${(raw.decisions || []).length}->${(checked.decisions || []).length}`);
    } catch (err) {
      out.push(`${m.id.slice(0, 8)} error=${err.message.slice(0, 80)}`);
    }
  }
  return out.join('; ');
}

module.exports = { summaryRules, applyCheck, replayRecent, ACTION_RULES, NO_MEETING };
