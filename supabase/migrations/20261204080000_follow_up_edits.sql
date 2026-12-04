-- ========================================
-- Migration: follow-up edits and corrections
-- Date: 2026-12-04
-- ========================================
-- The notetaker can get words wrong, so the follow-up letter is now editable
-- end to end (opening, summary, decisions, who is on what, next meeting).
--
-- body:    the edited letter, {summary, decisions[], items[{title, owner, due}]}.
--          NULL means "draw it from the meeting's minutes", as before. Frozen
--          when the follow-up is sent, so the tab shows what actually went out.
-- history: earlier sent versions, oldest first, kept when someone edits a sent
--          follow-up to send a corrected version. Nothing sent is overwritten.
--
-- Additive only. Safe to run more than once.

ALTER TABLE public.follow_ups
  ADD COLUMN IF NOT EXISTS body jsonb,
  ADD COLUMN IF NOT EXISTS history jsonb NOT NULL DEFAULT '[]'::jsonb;
