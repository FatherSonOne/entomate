-- A preview belongs to the indexed transcript revision. Reindexing or transcript
-- retention removes the old index row and its unpublished preview together.
alter table public.meeting_passage_index
  add constraint meeting_passage_index_revision_key unique (meeting_id, revision);

create table public.meeting_recap_reviews (
  meeting_id uuid not null,
  transcript_revision uuid not null,
  changes jsonb not null check (jsonb_typeof(changes) = 'array'),
  created_at timestamptz not null default now(),
  primary key (meeting_id, transcript_revision),
  foreign key (meeting_id, transcript_revision)
    references public.meeting_passage_index(meeting_id, revision) on delete cascade
);

alter table public.meeting_recap_reviews enable row level security;
revoke all on public.meeting_recap_reviews from public, anon, authenticated;
grant select, insert, update on public.meeting_recap_reviews to service_role;

-- Use the same lock order as live-room approval and finalization. A retry sees
-- the saved review status and cannot create a second task.
create function public.resolve_meeting_recap_change(
  p_meeting uuid, p_org uuid, p_host uuid, p_revision uuid, p_change uuid, p_approve boolean
)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  r public.live_meeting_rooms;
  m public.meetings;
  review public.meeting_recap_reviews;
  change jsonb;
  change_index integer;
  result_status text := case when p_approve then 'approved' else 'dismissed' end;
  source_line jsonb;
  draft jsonb;
  action_list jsonb;
  task_id uuid;
  decision_index integer;
  decision_text text;
  decision_list jsonb;
  decision_times jsonb;
begin
  if not exists (select 1 from public.org_members where org_id = p_org and user_id = p_host) then return null; end if;
  select * into r from public.live_meeting_rooms
    where id = p_meeting and meeting_id = p_meeting and org_id = p_org and host_id = p_host and ended_at is not null
    for update;
  if not found then return null; end if;
  select * into m from public.meetings
    where id = p_meeting and org_id = p_org and created_by = p_host::text for update;
  if not found then return null; end if;
  if not exists (
    select 1 from public.meeting_passage_index where meeting_id = p_meeting and revision = p_revision
  ) then return jsonb_build_object('conflict', 'The transcript changed. Generate a fresh preview.'); end if;

  select * into review from public.meeting_recap_reviews
    where meeting_id = p_meeting and transcript_revision = p_revision for update;
  if not found then return null; end if;
  select item, (ordinality - 1)::integer into change, change_index
    from jsonb_array_elements(review.changes) with ordinality as entries(item, ordinality)
    where item->>'id' = p_change::text;
  if not found then return null; end if;
  if change->>'status' <> 'pending' then
    if change->>'status' = result_status then return jsonb_build_object('changes', review.changes); end if;
    return jsonb_build_object('conflict', 'That change was already reviewed.');
  end if;

  if p_approve then
    source_line := change->'source';
    if change->>'kind' = 'summary' then
      if m.summary is distinct from change->>'before' then
        return jsonb_build_object('conflict', 'The published summary changed since this preview.');
      end if;
      update public.meetings set summary = change->>'after', updated_at = clock_timestamp() where id = p_meeting;
    elsif change->>'kind' = 'decision' then
      decision_list := case when jsonb_typeof(m.decisions) = 'array' then m.decisions else '[]'::jsonb end;
      decision_index := (change->>'decisionIndex')::integer;
      decision_text := change->>'after';
      if decision_index is not null and decision_list->>decision_index is distinct from change->>'before' then
        return jsonb_build_object('conflict', 'That decision changed since this preview.');
      end if;
      if decision_list @> jsonb_build_array(decision_text) then
        return jsonb_build_object('conflict', 'This decision is already in the recap.');
      end if;
      if decision_index is null then
        decision_index := jsonb_array_length(decision_list);
        decision_list := decision_list || jsonb_build_array(decision_text);
      else
        decision_list := jsonb_set(decision_list, array[decision_index::text], to_jsonb(decision_text), false);
      end if;
      select jsonb_agg(case when position = decision_index then source_line->'atMs'
        else coalesce(m.summary_moments->'decisions'->position, 'null'::jsonb) end order by position)
        into decision_times from generate_series(0, jsonb_array_length(decision_list) - 1) as positions(position);
      update public.meetings set decisions = decision_list,
        summary_moments = coalesce(m.summary_moments, '{}'::jsonb) || jsonb_build_object('decisions', decision_times),
        updated_at = clock_timestamp() where id = p_meeting;
    elsif change->>'kind' = 'action' then
      task_id := coalesce((change->>'draftId')::uuid, p_change);
      action_list := coalesce(r.insights->'actions', '[]'::jsonb);
      if change->>'draftId' is not null then
        select item into draft from jsonb_array_elements(action_list) as entries(item)
          where item->>'id' = task_id::text;
        if draft is null or draft->>'taskId' is not null or draft->>'text' is distinct from change#>>'{before,text}'
          or nullif(draft->>'owner', '') is distinct from change#>>'{before,owner}'
          or nullif(draft->>'dueDate', '') is distinct from change#>>'{before,dueDate}' then
          return jsonb_build_object('conflict', 'This action draft changed or was already approved.');
        end if;
      end if;
      if exists (
        select 1 from public.action_items item where item.id = task_id or (
          item.meeting_id = p_meeting and item.org_id = p_org
          and trim(regexp_replace(lower(item.task_description), '[^[:alnum:]]+', ' ', 'g'))
            = trim(regexp_replace(lower(change#>>'{after,text}'), '[^[:alnum:]]+', ' ', 'g'))
        )
      ) then return jsonb_build_object('conflict', 'A task for this action already exists.'); end if;

      insert into public.action_items (id, meeting_id, org_id, task_description, context,
        assigned_to_name, due_date, transcript_at_ms, manually_created)
        values (task_id, p_meeting, p_org, change#>>'{after,text}',
          left(concat_ws(': ', source_line->>'speaker', source_line->>'text'), 2000),
          change#>>'{after,owner}', (change#>>'{after,dueDate}')::date, (source_line->>'atMs')::integer, true)
        on conflict (id) do nothing;
      if not found then return jsonb_build_object('conflict', 'A task for this action already exists.'); end if;

      -- Keep the native live draft and the recap review in agreement. The native
      -- action ID is also the task ID, so both approval paths share one task.
      draft := change->'after' || jsonb_build_object('id', task_id, 'taskId', task_id,
        'source', (source_line - 'position' - 'eventId') || jsonb_build_object('id', source_line->>'eventId'));
      if change->>'draftId' is null then
        action_list := action_list || jsonb_build_array(draft);
      else
        select jsonb_agg(case when item->>'id' = task_id::text then draft else item end order by position)
          into action_list from jsonb_array_elements(action_list) with ordinality as entries(item, position);
      end if;
      update public.live_meeting_rooms
        set insights = coalesce(r.insights, '{}'::jsonb) || jsonb_build_object('actions', action_list, 'revision', gen_random_uuid())
        where id = p_meeting;
      change := change || jsonb_build_object('taskId', task_id);
    else
      return null;
    end if;
  end if;

  change := change || jsonb_build_object('status', result_status);
  update public.meeting_recap_reviews
    set changes = jsonb_set(review.changes, array[change_index::text], change, false)
    where meeting_id = p_meeting and transcript_revision = p_revision
    returning changes into review.changes;
  return jsonb_build_object('changes', review.changes);
end;
$$;

revoke all on function public.resolve_meeting_recap_change(uuid, uuid, uuid, uuid, uuid, boolean)
  from public, anon, authenticated;
grant execute on function public.resolve_meeting_recap_change(uuid, uuid, uuid, uuid, uuid, boolean)
  to service_role;
