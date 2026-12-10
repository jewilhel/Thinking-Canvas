-- Additive metadata only. Existing session reservations already hold daily headroom.
alter table public.voice_delegations
  add column lane text not null default 'mutation' check (lane in ('mutation','classification')),
  add column provider text not null default 'openai' check (provider in ('openai','typesafe','hybrid')),
  add column purpose text not null default 'canvas' check (purpose in ('canvas','ending','shadow')),
  add column attempt integer not null default 1 check (attempt between 1 and 2);

create function public.reserve_voice_classification(target_session uuid,target_delegation text)
returns public.voice_delegations language plpgsql security definer set search_path='' as $$
declare s public.voice_test_sessions; result public.voice_delegations;
begin
  select * into s from public.voice_test_sessions where id=target_session for update;
  if not found or s.api_kind<>'live' or s.ended_at is not null or s.close_requested_at is not null or s.provider_closed_at is not null
    or not s.supervisor_ready or s.heartbeat_at is null or s.expires_at <= now() or s.heartbeat_at < now()-interval '30 seconds' or not public.voice_test_has_access(target_session) then raise exception 'Voice classification access denied' using errcode='42501'; end if;
  if exists(select 1 from public.voice_delegations where session_id=target_session and delegation_id=target_delegation) then return null; end if;
  if exists(select 1 from public.voice_delegations where session_id=target_session and lane='classification' and finished_at is null) then raise exception 'Classification already running'; end if;
  -- Combined Jev + one bounded Responses ending fallback, within the existing $1 bound.
  if s.backend_charged_units+s.backend_reserved_units+1200000+660000 > s.reserved_cents::bigint*s.units_per_cent then raise exception 'Shared voice allowance unavailable'; end if;
  insert into public.voice_delegations(session_id,delegation_id,lane,purpose) values(target_session,target_delegation,'classification','ending') returning * into result;
  update public.voice_test_sessions set backend_reserved_units=backend_reserved_units+result.reserved_units where id=target_session;
  return result;
end $$;

create or replace function public.reserve_voice_delegation(target_session uuid,target_delegation text)
returns public.voice_delegations language plpgsql security definer set search_path='' as $$
declare s public.voice_test_sessions; result public.voice_delegations;
begin
  select * into s from public.voice_test_sessions where id=target_session for update;
  if not found or s.api_kind<>'live' or s.ended_at is not null or s.close_requested_at is not null or s.provider_closed_at is not null
    or not s.supervisor_ready or s.heartbeat_at is null or s.expires_at <= now() or s.heartbeat_at < now()-interval '30 seconds' or not public.voice_test_has_access(target_session) then raise exception 'Voice task access denied' using errcode='42501'; end if;
  if exists(select 1 from public.voice_delegations where session_id=target_session and delegation_id=target_delegation) then return null; end if;
  if exists(select 1 from public.voice_delegations where session_id=target_session and lane='mutation' and finished_at is null) then raise exception 'A voice task is already running'; end if;
  if s.backend_charged_units+s.backend_reserved_units+1200000+660000 > s.reserved_cents::bigint*s.units_per_cent then raise exception 'Shared voice allowance unavailable'; end if;
  insert into public.voice_delegations(session_id,delegation_id) values(target_session,target_delegation) returning * into result;
  update public.voice_test_sessions set backend_reserved_units=backend_reserved_units+result.reserved_units where id=target_session;
  return result;
end $$;
revoke all on function public.reserve_voice_classification(uuid,text) from public,anon,authenticated;
grant execute on function public.reserve_voice_classification(uuid,text) to service_role;

-- Paid evaluation uses the SAME Pacific-day allowance as live testing.
create table public.ai_evaluation_batches (
  id uuid primary key,
  day date not null references public.voice_test_days(day),
  reserved_cents integer not null check (reserved_cents between 1 and 500),
  charged_units bigint not null default 0 check (charged_units >= 0),
  pending_units bigint not null default 0 check (pending_units >= 0),
  expires_at timestamptz not null default now()+interval '5 minutes',
  finished_at timestamptz,
  check(charged_units+pending_units <= reserved_cents::bigint*12000)
);
create table public.ai_evaluation_attempts (
  id uuid primary key,
  batch_id uuid not null references public.ai_evaluation_batches(id),
  provider text not null check(provider in ('openai','typesafe')),
  reserved_units bigint not null check(reserved_units between 1 and 6000000),
  charged_units bigint,
  finished_at timestamptz,
  usage_final boolean not null default false
);
alter table public.ai_evaluation_batches enable row level security;
alter table public.ai_evaluation_attempts enable row level security;
revoke all on public.ai_evaluation_batches,public.ai_evaluation_attempts from anon,authenticated;
grant all on public.ai_evaluation_batches,public.ai_evaluation_attempts to service_role;

create function public.reserve_ai_evaluation_batch(target_id uuid,target_cents integer)
returns uuid language plpgsql security definer set search_path='' as $$
declare day_key date := (now() at time zone 'America/Los_Angeles')::date; budget public.voice_test_days;
begin
  if target_cents is null or target_cents not between 1 and 500 then raise exception 'Evaluation batch cap is $5'; end if;
  insert into public.voice_test_days(day) values(day_key) on conflict do nothing;
  select * into budget from public.voice_test_days where day=day_key for update;
  if exists(select 1 from public.ai_evaluation_batches where id=target_id) then raise exception 'Duplicate evaluation batch'; end if;
  if budget.spent_cents+budget.reserved_cents+target_cents>2000 or exists(select 1 from public.voice_test_sessions where ended_at is null) then raise exception 'Shared evaluation allowance unavailable'; end if;
  insert into public.ai_evaluation_batches(id,day,reserved_cents,expires_at) values(target_id,day_key,target_cents,least(now()+interval '5 minutes',((day_key+1)::timestamp at time zone 'America/Los_Angeles')-interval '60 seconds'));
  update public.voice_test_days set reserved_cents=reserved_cents+target_cents where day=day_key;
  return target_id;
end $$;
create function public.reserve_ai_evaluation_attempt(target_id uuid,target_batch uuid,target_provider text,target_units bigint)
returns uuid language plpgsql security definer set search_path='' as $$
declare b public.ai_evaluation_batches;
begin
  select * into b from public.ai_evaluation_batches where id=target_batch for update;
  if not found or b.finished_at is not null or b.expires_at <= now() then raise exception 'Evaluation batch unavailable'; end if;
  if target_units is null or target_units not between 1 and 6000000 or target_provider not in ('openai','typesafe') then raise exception 'Invalid evaluation reservation'; end if;
  if b.charged_units+b.pending_units+target_units>b.reserved_cents::bigint*12000 then raise exception 'Evaluation batch cap reached'; end if;
  insert into public.ai_evaluation_attempts(id,batch_id,provider,reserved_units) values(target_id,target_batch,target_provider,target_units);
  update public.ai_evaluation_batches set pending_units=pending_units+target_units where id=target_batch;
  return target_id;
end $$;
create function public.finish_ai_evaluation_attempt(target_id uuid,target_units bigint default null)
returns void language plpgsql security definer set search_path='' as $$
declare a public.ai_evaluation_attempts; amount bigint;
begin
  select * into a from public.ai_evaluation_attempts where id=target_id;
  if not found then raise exception 'Evaluation attempt unavailable'; end if;
  perform 1 from public.ai_evaluation_batches where id=a.batch_id for update;
  select * into a from public.ai_evaluation_attempts where id=target_id for update;
  if a.finished_at is not null then return; end if;
  amount:=coalesce(target_units,a.reserved_units);
  if amount<0 or amount>a.reserved_units then raise exception 'Evaluation usage exceeds reservation'; end if;
  update public.ai_evaluation_attempts set finished_at=now(),charged_units=amount,usage_final=target_units is not null where id=target_id;
  update public.ai_evaluation_batches set pending_units=pending_units-a.reserved_units,charged_units=charged_units+amount where id=a.batch_id;
end $$;
create function public.finish_ai_evaluation_batch(target_id uuid)
returns void language plpgsql security definer set search_path='' as $$
declare b public.ai_evaluation_batches;
begin
  select * into b from public.ai_evaluation_batches where id=target_id;
  if not found then raise exception 'Evaluation batch unavailable'; end if;
  -- Consistent day -> batch lock order with admission.
  perform 1 from public.voice_test_days where day=b.day for update;
  select * into b from public.ai_evaluation_batches where id=target_id for update;
  if b.finished_at is not null then return; end if;
  if b.pending_units>0 then raise exception 'Evaluation attempts require reconciliation'; end if;
  update public.voice_test_days set reserved_cents=reserved_cents-b.reserved_cents,spent_cents=spent_cents+ceil(b.charged_units::numeric/12000)::integer where day=b.day;
  update public.ai_evaluation_batches set finished_at=now() where id=target_id;
end $$;
revoke all on function public.reserve_ai_evaluation_batch(uuid,integer),public.reserve_ai_evaluation_attempt(uuid,uuid,text,bigint),public.finish_ai_evaluation_attempt(uuid,bigint),public.finish_ai_evaluation_batch(uuid) from public,anon,authenticated;
grant execute on function public.reserve_ai_evaluation_batch(uuid,integer),public.reserve_ai_evaluation_attempt(uuid,uuid,text,bigint),public.finish_ai_evaluation_attempt(uuid,bigint),public.finish_ai_evaluation_batch(uuid) to service_role;

-- Classification receipts cannot be linked to a mutation run, even by a forged internal envelope.
alter table public.voice_delegations add constraint classification_has_no_mutation_run check(lane <> 'classification' or ai_run_id is null);

create function public.reconcile_expired_ai_evaluations()
returns integer language plpgsql security definer set search_path='' as $$
declare b public.ai_evaluation_batches; a public.ai_evaluation_attempts; count_batches integer:=0;
begin
  for b in select * from public.ai_evaluation_batches where finished_at is null and expires_at < now()-interval '60 seconds' order by day,id loop
    perform 1 from public.voice_test_days where day=b.day for update;
    perform 1 from public.ai_evaluation_batches where id=b.id for update;
    for a in select * from public.ai_evaluation_attempts where batch_id=b.id and finished_at is null loop
      perform public.finish_ai_evaluation_attempt(a.id,null);
    end loop;
    perform public.finish_ai_evaluation_batch(b.id);
    count_batches:=count_batches+1;
  end loop;
  return count_batches;
end $$;
revoke all on function public.reconcile_expired_ai_evaluations() from public,anon,authenticated;
grant execute on function public.reconcile_expired_ai_evaluations() to service_role;
