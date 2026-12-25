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
 * Only a clear answer counts: a missing or odd one is a meeting, because
 * hiding a real meeting's minutes is worse than summarizing noise. A person can
 * overrule it with "It was a meeting" on the meeting page.
 */

'use strict';

const NO_MEETING = 'No meeting took place.';

/** What counts as a decision, for every meeting. */
const DECISION_RULES = `

DECISIONS: list every decision the people in the meeting made about what they met to discuss, each as its own item. Include how something will work, who will do it, and what is in or out, once they settle on it. Leave out personal errands, household plans, remarks to someone who is not in the meeting, and options that were only mentioned. The example JSON shows two items; list as many as there were, or an empty array if there were none.`;

/** Kinds of recording with no meeting in them. Anything else, or no answer, is a meeting. */
const NOT_A_MEETING = new Set(['waiting_or_background', 'media_or_test']);

/** The question itself, answered before anything else is written. */
const CHECK = `

WHAT WAS RECORDED? A recorder can run while no meeting takes place. Decide this before you write anything else, and make it the first field of the JSON, in addition to the fields above:
"recordingOf": exactly one of
- "meeting": people discuss something with each other on purpose. Short calls, interviews and classes count, and so do calls with only one recorded voice, a poor transcription, or small talk and noise around a real discussion. A scripted, practice or fictional meeting is also a "meeting".
- "personal_conversation": people recorded a private conversation on purpose, and it follows a subject.
- "presentation_or_dictation": someone presents, teaches, dictates or records notes. A talk, lesson, podcast, interview or video that stays on a subject belongs here too, even when several clips follow each other: someone recorded it for its content.
- "waiting_or_background": the recorder ran but the discussion never started. Someone waits for others to join, or the microphone picks up them talking with family or colleagues around them: scattered remarks, errands, children, games. Saying that a call is about to start, or that people will soon join, means it had not started.
- "media_or_test": scraps of TV, music or a game with no subject to follow, or only a few words to check that a microphone works.
Judge the transcript as a whole. If any part of it is a real discussion between the people in the meeting, it is a "meeting". Do not guess at a meeting that the words do not show.
For "waiting_or_background" and "media_or_test", "summary" is one plain sentence saying what kind of sound was recorded, with no names or personal details, and keyPoints, decisions, topics, nextSteps and every section are empty.`;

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
  const kind = String(summaryData?.recordingOf ?? '').trim().toLowerCase();
  if (confirmed || !NOT_A_MEETING.has(kind)) return { ...summaryData, meetingHeld: true };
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

/** Temporary: decision counts per prompt on real calls. Saves nothing, logs only ids and counts. */
async function replayRecent() {
  const { supabaseAdmin } = require('../config/supabase');
  const ai = require('../config/ai');
  const { data, error } = await supabaseAdmin.from('meetings').select('id, transcript')
    .not('transcript', 'is', null).order('created_at', { ascending: false }).limit(12);
  if (error) throw error;
  const before = `\n\nDECISIONS: list only what the people in the meeting agreed on as part of what they met to discuss. Do not list personal errands, household plans, remarks to someone who is not in the meeting, or an option that one person only mentions. Use an empty array when nothing was decided; the number of items in the JSON example is not a target.`;
  const count = async (m, addon) => {
    try {
      const raw = await ai.generateSummary(m.transcript, { addon });
      return `${applyCheck(raw).meetingHeld ? '' : 'NO:'}${(raw.decisions || []).length}`;
    } catch (err) {
      return `error ${err.message.slice(0, 60)}`;
    }
  };
  const out = [];
  for (const m of data || []) {
    const long = m.transcript.length > 5000;
    const runs = [summaryRules(), summaryRules(), ...(long ? [CHECK + before, CHECK + before, '', ''] : [])];
    const n = await Promise.all(runs.map((addon) => count(m, addon)));
    out.push(`${m.id.slice(0, 8)} new=${n.slice(0, 2)}${long ? ` prior=${n.slice(2, 4)} original=${n.slice(4)}` : ''}`);
  }
  return out.join('; ');
}

module.exports = { summaryRules, applyCheck, replayRecent, ACTION_RULES, NO_MEETING };
