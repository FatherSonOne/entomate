ALTER TABLE public.bot_sessions ADD COLUMN IF NOT EXISTS archived_at timestamptz;

CREATE INDEX IF NOT EXISTS bot_sessions_archive_idx
  ON public.bot_sessions (org_id, created_at DESC, id DESC)
  WHERE archived_at IS NOT NULL;
