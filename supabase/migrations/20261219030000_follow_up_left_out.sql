-- ========================================
-- Migration: follow_ups.left_out — invitees left out of a follow-up because
-- the bot's participant list shows they never joined the call.
-- [{ name, email, reason: 'not_in_call' }]. Shown on the Follow-up tab with Add back.
-- Date: 2026-12-19
-- ========================================

alter table public.follow_ups
  add column if not exists left_out jsonb not null default '[]'::jsonb;
