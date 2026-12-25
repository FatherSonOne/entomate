-- ========================================
-- Migration: follow_ups retries. The job tries a failed send again, and a send
-- interrupted by a restart is picked up without emailing anyone twice.
-- Date: 2026-12-25
-- ========================================

ALTER TABLE public.follow_ups
  ADD COLUMN IF NOT EXISTS send_attempts integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS sending_at timestamptz,
  ADD COLUMN IF NOT EXISTS send_key text;
