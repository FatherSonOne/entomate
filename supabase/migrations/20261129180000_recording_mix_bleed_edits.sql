begin;

alter table public.meeting_recording_mixes
  add column bleed_edits jsonb not null default '[]'::jsonb
  check (jsonb_typeof(bleed_edits) = 'array' and jsonb_array_length(bleed_edits) <= 40);

commit;
