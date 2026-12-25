-- ========================================
-- Migration: AI app connections (MCP endpoint with OAuth sign-in)
-- Date: 2026-12-25
-- ========================================
-- mcp_clients: apps that registered themselves (Claude, ChatGPT, Claude Code).
-- mcp_connections: one row per person per approval. Codes and tokens are stored as
-- sha256 only. Read-only access; workspace membership is checked on every call.

create table if not exists public.mcp_clients (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  redirect_uris text[] not null,
  created_at timestamptz not null default now()
);

create table if not exists public.mcp_connections (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  client_id uuid not null references public.mcp_clients (id) on delete cascade,
  redirect_uri text not null,
  code_challenge text not null,
  code_hash text unique,
  code_expires_at timestamptz,
  access_hash text unique,
  access_expires_at timestamptz,
  refresh_hash text unique,
  refresh_expires_at timestamptz,
  created_at timestamptz not null default now(),
  last_used_at timestamptz,
  revoked_at timestamptz
);
create index if not exists mcp_connections_user_idx on public.mcp_connections (user_id);
create index if not exists mcp_connections_client_idx on public.mcp_connections (client_id);

-- No policies: only the backend (service role) reads or writes these.
alter table public.mcp_clients enable row level security;
alter table public.mcp_connections enable row level security;
revoke all on public.mcp_clients, public.mcp_connections from anon, authenticated;
