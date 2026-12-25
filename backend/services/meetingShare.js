/**
 * Read-only share links for a meeting's minutes.
 *
 * Anyone with the link can read the minutes without an account, so the public shape is
 * built field by field: no notes, no email addresses, no ids, no audio, and the transcript
 * only when the person who made the link ticked it.
 */

const { randomBytes } = require('node:crypto');
const { supabase } = require('../config/supabase');
const { NotesError, assertMeetingAccess } = require('./meetingNotesService');
const { meetingAttendees } = require('./meetingDocument');
const { appUrl } = require('./mailer');

const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;
const COLUMNS = 'token, include_transcript, created_at';

const strings = (value) => (Array.isArray(value) ? value : [])
  .filter((item) => typeof item === 'string' && item.trim());
/** A person's name, or null when all we hold is their email address. */
const nameOnly = (value) => (typeof value === 'string' && value.trim() && !value.includes('@') ? value.trim() : null);

function view(row) {
  if (!row) return null;
  return { url: `${appUrl()}/shared/${row.token}`, includeTranscript: row.include_transcript, createdAt: row.created_at };
}

/** The caller's workspace for this meeting; viewers may look at a link but not open the minutes to outsiders. */
async function assertCanShare(userId, meetingId) {
  const orgId = await assertMeetingAccess(userId, meetingId);
  const { data, error } = await supabase.from('org_members').select('role')
    .eq('org_id', orgId).eq('user_id', userId).limit(1).maybeSingle();
  if (error) throw error;
  if (!data || data.role === 'viewer') throw new NotesError(403, 'Your role cannot share meetings outside the workspace.');
  return orgId;
}

async function liveRow(meetingId, orgId) {
  const { data, error } = await supabase.from('meeting_share_links').select(COLUMNS)
    .eq('meeting_id', meetingId).eq('org_id', orgId).is('revoked_at', null).maybeSingle();
  if (error) throw error;
  return data;
}

async function getLink(userId, meetingId) {
  const orgId = await assertMeetingAccess(userId, meetingId);
  return view(await liveRow(meetingId, orgId));
}

/** Create the meeting's link, or change what the live one shows. */
async function saveLink(userId, meetingId, { includeTranscript = false } = {}) {
  const orgId = await assertCanShare(userId, meetingId);
  const change = async () => {
    const { data, error } = await supabase.from('meeting_share_links')
      .update({ include_transcript: includeTranscript })
      .eq('meeting_id', meetingId).eq('org_id', orgId).is('revoked_at', null)
      .select(COLUMNS).maybeSingle();
    if (error) throw error;
    return data;
  };
  const existing = await change();
  if (existing) return view(existing);
  const { data, error } = await supabase.from('meeting_share_links').insert({
    org_id: orgId, meeting_id: meetingId, created_by: userId,
    include_transcript: includeTranscript, token: randomBytes(32).toString('base64url'),
  }).select(COLUMNS).single();
  // Two clicks at once: the one-live-link index refuses the second, so use the first's link.
  if (error?.code === '23505') return view(await change());
  if (error) throw error;
  return view(data);
}

async function revokeLink(userId, meetingId) {
  const orgId = await assertCanShare(userId, meetingId);
  const { error } = await supabase.from('meeting_share_links')
    .update({ revoked_at: new Date().toISOString() })
    .eq('meeting_id', meetingId).eq('org_id', orgId).is('revoked_at', null);
  if (error) throw error;
}

/** What the public page may show. */
function publicMinutes(meeting, actionItems, includeTranscript) {
  const segments = Array.isArray(meeting.transcript_segments) ? meeting.transcript_segments : [];
  return {
    title: meeting.title || 'Untitled meeting',
    date: meeting.start_time || meeting.created_at,
    durationMinutes: meeting.duration_minutes || null,
    people: meetingAttendees(meeting).map(nameOnly).filter(Boolean),
    summary: meeting.summary || null,
    decisions: strings(meeting.decisions),
    keyPoints: strings(meeting.key_points),
    sections: (Array.isArray(meeting.summary_sections) ? meeting.summary_sections : [])
      .filter((s) => typeof s?.title === 'string' && s.title.trim())
      .map((s) => ({ title: s.title, items: strings(s.items) }))
      .filter((s) => s.items.length),
    actionItems: actionItems.map((item) => ({
      task: item.task_description,
      owner: nameOnly(item.assigned_to_name),
      dueDate: item.due_date ? String(item.due_date).slice(0, 10) : null,
      done: ['done', 'completed', 'complete'].includes(item.status),
    })),
    transcript: includeTranscript
      ? segments.filter((s) => typeof s?.text === 'string' && s.text.trim()).map((s) => ({
        atMs: Number.isFinite(s.atMs) ? s.atMs : null,
        speaker: nameOnly(s.speaker) || 'Speaker',
        text: s.text,
      }))
      : null,
  };
}

/** The minutes behind a link, or null when the link is wrong, turned off or its meeting is gone. */
async function readShared(token) {
  if (typeof token !== 'string' || !TOKEN_RE.test(token)) return null;
  const { data: link, error } = await supabase.from('meeting_share_links')
    .select('meeting_id, org_id, include_transcript').eq('token', token).is('revoked_at', null).maybeSingle();
  if (error) throw error;
  if (!link) return null;
  const [meeting, items] = await Promise.all([
    supabase.from('meetings')
      .select('title, start_time, created_at, duration_minutes, attendees, summary, decisions, key_points, summary_sections, transcript_segments')
      .eq('id', link.meeting_id).eq('org_id', link.org_id).maybeSingle(),
    supabase.from('action_items')
      .select('task_description, assigned_to_name, due_date, status')
      .eq('meeting_id', link.meeting_id).eq('org_id', link.org_id).order('created_at', { ascending: true }),
  ]);
  if (meeting.error) throw meeting.error;
  if (items.error) throw items.error;
  return meeting.data ? publicMinutes(meeting.data, items.data || [], link.include_transcript) : null;
}

module.exports = { getLink, saveLink, revokeLink, readShared, publicMinutes };
