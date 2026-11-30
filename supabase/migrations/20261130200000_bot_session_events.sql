-- Every status a bot went through, with when Recall said it and when we received it,
-- so a bot that never got admitted leaves a receipt: sent, accepted by Recall,
-- reached the platform's lobby, admitted, left (and why).
alter table public.bot_sessions
  add column if not exists events jsonb not null default '[]'::jsonb;

-- Atomic append (webhooks can arrive together), capped at the last 200 events.
create or replace function public.append_bot_session_event(p_session uuid, p_event jsonb)
returns void language sql security invoker set search_path = '' as $$
  update public.bot_sessions
     set events = (
       select coalesce(jsonb_agg(e order by n), '[]'::jsonb)
         from (
           select e, n from jsonb_array_elements(events || jsonb_build_array(p_event)) with ordinality as t(e, n)
            order by n desc limit 200
         ) last_events
     )
   where id = p_session;
$$;

revoke all on function public.append_bot_session_event(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.append_bot_session_event(uuid, jsonb) to service_role;
