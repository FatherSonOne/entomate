-- ========================================
-- Migration: meetings.meeting_held. False when a recording holds only background
-- talk (waiting for others, household chatter), so no decisions, tasks or
-- follow-up email are made from it. Null = never checked, treated as a meeting.
-- Date: 2026-12-25
-- ========================================

ALTER TABLE public.meetings
  ADD COLUMN IF NOT EXISTS meeting_held boolean;

COMMENT ON COLUMN public.meetings.meeting_held IS
  'False: the transcript is only background talk. True: a meeting, by the AI check or a person. Null: not checked.';
