-- Content-free native Decisions usage, distinct from application execution tasks.
create table public.native_voice_decision_usage (
  session_id uuid not null references public.voice_test_sessions(id),
  delegation_id text not null check(length(delegation_id) between 1 and 512),
  status text not null check(status in ('pending','completed','unconfirmed')),
  model text not null default 'gpt-6-luna' check(model='gpt-6-luna'),
  input_tokens bigint check(input_tokens>=0),
  output_tokens bigint check(output_tokens>=0),
  charged_units bigint check(charged_units>=0),
  created_at timestamptz not null default now(),
  completed_at timestamptz,
  primary key(session_id,delegation_id),
  check((status='completed' and input_tokens is not null and output_tokens is not null and charged_units is not null and completed_at is not null) or (status<>'completed' and input_tokens is null and output_tokens is null and charged_units is null))
);
alter table public.native_voice_decision_usage enable row level security;
revoke all on public.native_voice_decision_usage from public,anon,authenticated;
grant all on public.native_voice_decision_usage to service_role;
create function public.record_native_voice_decision(target_session uuid,target_worker uuid,target_delegation text,target_status text,target_input_tokens bigint default null,target_output_tokens bigint default null)
returns void language plpgsql security definer set search_path='' as $$
declare s public.voice_test_sessions; prior public.native_voice_decision_usage;
begin
  select * into s from public.voice_test_sessions where id=target_session for update;
  if not found or s.worker_protocol<>2 or s.accounting_version<>3 or target_worker is null or s.worker_token is distinct from target_worker then raise exception 'Voice worker ownership changed' using errcode='42501'; end if;
  if target_status not in ('pending','completed','unconfirmed') or target_delegation is null or length(target_delegation) not between 1 and 512 then raise exception 'Invalid native usage event'; end if;
  if target_status='completed' and (target_input_tokens is null or target_output_tokens is null or target_input_tokens<0 or target_output_tokens<0 or target_input_tokens>100000000 or target_output_tokens>100000000) then raise exception 'Invalid native token usage'; end if;
  select * into prior from public.native_voice_decision_usage where session_id=target_session and delegation_id=target_delegation;
  if found and prior.status='completed' then
    if target_status='completed' and (prior.input_tokens<>target_input_tokens or prior.output_tokens<>target_output_tokens) then raise exception 'Conflicting native usage'; end if;
    return;
  end if;
  if found and target_status='pending' then return; end if;
  insert into public.native_voice_decision_usage(session_id,delegation_id,status,input_tokens,output_tokens,charged_units,completed_at)
  values(target_session,target_delegation,target_status,
    case when target_status='completed' then target_input_tokens end,
    case when target_status='completed' then target_output_tokens end,
    case when target_status='completed' then ceil(target_input_tokens::numeric*120000/1000000)::bigint end,
    case when target_status='completed' then now() end)
  on conflict(session_id,delegation_id) do update set status=excluded.status,input_tokens=excluded.input_tokens,output_tokens=excluded.output_tokens,charged_units=excluded.charged_units,completed_at=excluded.completed_at;
end $$;
revoke all on function public.record_native_voice_decision(uuid,uuid,text,text,bigint,bigint) from public,anon,authenticated;
grant execute on function public.record_native_voice_decision(uuid,uuid,text,text,bigint,bigint) to service_role;
