-- ========================================
-- Migration: Web push for bot status (joined, lobby, recording, left, minutes)
-- Date: 2026-12-11
-- ========================================
-- VAPID keys live in private.push_keys (one row, inserted outside this file so the
-- private key is never in git). The backend reads them through the service-role-only
-- function public.push_vapid_keys(). Browser subscriptions live in
-- public.push_subscriptions; only the backend (service role) touches them.

create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

create table if not exists private.push_keys (
  id boolean primary key default true check (id),
  public_key text not null,
  private_key text not null,
  subject text not null,
  created_at timestamptz not null default now()
);
revoke all on private.push_keys from public, anon, authenticated;

create or replace function public.push_vapid_keys()
returns table (public_key text, private_key text, subject text)
language sql
stable
security definer
set search_path = ''
as $$
  select public_key, private_key, subject from private.push_keys where id
$$;
revoke all on function public.push_vapid_keys() from public, anon, authenticated;
grant execute on function public.push_vapid_keys() to service_role;

create table if not exists public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  user_agent text,
  created_at timestamptz not null default now(),
  last_sent_at timestamptz,
  last_error text
);
create index if not exists push_subscriptions_user_idx on public.push_subscriptions (user_id);
alter table public.push_subscriptions enable row level security;
-- No policies: the app reads and writes these only through the backend (service role).
revoke all on public.push_subscriptions from anon, authenticated;
