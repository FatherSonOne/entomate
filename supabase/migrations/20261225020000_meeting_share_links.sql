-- ========================================
-- Migration: read-only share links for a meeting's minutes
-- Date: 2026-12-25
-- ========================================
-- One live link per meeting. The token opens only the minutes of its own meeting
-- (and the transcript when include_transcript is on), so it is kept as is and can be
-- copied again. Turning a link off sets revoked_at; a new link gets a new token.

create table if not exists public.meeting_share_links (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.tenant_organizations (id) on delete cascade,
  meeting_id uuid not null references public.meetings (id) on delete cascade,
  token text not null unique,
  include_transcript boolean not null default false,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  revoked_at timestamptz
);
create unique index if not exists meeting_share_links_live_idx
  on public.meeting_share_links (meeting_id) where revoked_at is null;
create index if not exists meeting_share_links_org_idx on public.meeting_share_links (org_id);
create index if not exists meeting_share_links_created_by_idx on public.meeting_share_links (created_by);

-- No policies: only the backend (service role) reads or writes these.
alter table public.meeting_share_links enable row level security;
revoke all on public.meeting_share_links from anon, authenticated;
