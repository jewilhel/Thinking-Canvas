-- Session-local reference context only; existing access policies remain in force.
alter table public.voice_test_sessions
  add column selected_object_ids uuid[] not null default '{}'::uuid[]
  constraint voice_selection_bounded check (cardinality(selected_object_ids) <= 100 and array_position(selected_object_ids, null) is null);
