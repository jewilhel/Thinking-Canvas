-- Owner-approved active voice spending policy. No history is deleted.
-- Version 3 is metering-only: zero financial reservation, no shared spend admission.
-- Legacy sessions retain their original finalization rules.
alter table public.voice_test_days drop constraint voice_test_days_check;
alter table public.voice_test_sessions drop constraint voice_test_sessions_reserved_cents_check;
alter table public.voice_test_sessions add constraint voice_test_sessions_reserved_cents_check
  check ((accounting_version=3 and reserved_cents=0) or
         (accounting_version<>3 and reserved_cents between 1 and 2000));

CREATE OR REPLACE FUNCTION public.finish_live_voice_test(target_id uuid, target_reason text, target_rejected boolean DEFAULT false)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare session public.voice_test_sessions; charge integer;
begin
  select * into session from public.voice_test_sessions where id=target_id for update;
  if not found or session.ended_at is not null then return; end if;
  if session.api_kind <> 'live' then raise exception 'Not a Live session'; end if;
  if session.backend_reserved_units>0 then return; end if;
  if target_rejected and session.call_id is not null then raise exception 'Created sessions are not rejected handshakes'; end if;
  if session.accounting_version=3 then
    -- Unknown/final flags remain on the session; this is an observed estimate,
    -- never a fabricated cap-sized charge. No unknown result blocks other users.
    charge := case when target_rejected then 0 else
      ceil((session.voice_usage_units+session.backend_charged_units)::numeric/session.units_per_cent)::integer end;
    perform public.finish_voice_test(target_id,charge,target_reason);
    return;
  end if;
  if session.voice_usage_units+session.backend_charged_units > session.reserved_cents::bigint*session.units_per_cent then raise exception 'Usage exceeds reservation; reconciliation required'; end if;
  charge := case when target_rejected then 0
    when session.voice_usage_final then ceil((greatest(15000,session.voice_usage_units)+session.backend_charged_units)::numeric/session.units_per_cent)::integer
    else session.reserved_cents end;
  perform public.finish_voice_test(target_id,charge,target_reason);
end $function$;

CREATE OR REPLACE FUNCTION public.finish_voice_test(target_id uuid, target_cents integer, target_reason text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare session public.voice_test_sessions;
begin
  select * into session from public.voice_test_sessions where id=target_id for update;
  if not found or session.ended_at is not null then return; end if;
  if target_cents is null or target_cents < 0 or (session.accounting_version<>3 and target_cents > session.reserved_cents) then
    raise exception 'Invalid voice accounting amount';
  end if;
  update public.voice_test_days set reserved_cents=reserved_cents-session.reserved_cents,
    spent_cents=spent_cents+target_cents where day=session.day;
  update public.voice_test_sessions set ended_at=now(),charged_cents=target_cents,end_reason=left(target_reason,80) where id=target_id;
end $function$;

CREATE OR REPLACE FUNCTION public.reserve_voice_classification(target_session uuid, target_delegation text)
 RETURNS voice_delegations
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare s public.voice_test_sessions; result public.voice_delegations;
begin
  select * into s from public.voice_test_sessions where id=target_session for update;
  if not found or s.api_kind<>'live' or s.ended_at is not null or s.close_requested_at is not null or s.provider_closed_at is not null
    or not s.supervisor_ready or s.heartbeat_at is null or s.expires_at <= now() or s.heartbeat_at < now()-interval '30 seconds' or not public.voice_test_has_access(target_session) then raise exception 'Voice classification access denied' using errcode='42501'; end if;
  if exists(select 1 from public.voice_delegations where session_id=target_session and delegation_id=target_delegation) then return null; end if;
  if exists(select 1 from public.voice_delegations where session_id=target_session and lane='classification' and finished_at is null) then raise exception 'Classification already running'; end if;
  -- Legacy sessions retain financial admission; owner-managed sessions only serialize the lane.
  if s.accounting_version<>3 and s.backend_charged_units+s.backend_reserved_units+1200000+660000 > s.reserved_cents::bigint*s.units_per_cent then raise exception 'Shared voice allowance unavailable'; end if;
  insert into public.voice_delegations(session_id,delegation_id,lane,purpose) values(target_session,target_delegation,'classification','ending') returning * into result;
  update public.voice_test_sessions set backend_reserved_units=backend_reserved_units+result.reserved_units where id=target_session;
  return result;
end $function$;

CREATE OR REPLACE FUNCTION public.reserve_voice_delegation(target_session uuid, target_delegation text)
 RETURNS voice_delegations
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare s public.voice_test_sessions; result public.voice_delegations;
begin
  select * into s from public.voice_test_sessions where id=target_session for update;
  if not found or s.api_kind<>'live' or s.ended_at is not null or s.close_requested_at is not null or s.provider_closed_at is not null
    or not s.supervisor_ready or s.heartbeat_at is null or s.expires_at <= now() or s.heartbeat_at < now()-interval '30 seconds' or not public.voice_test_has_access(target_session) then raise exception 'Voice task access denied' using errcode='42501'; end if;
  if exists(select 1 from public.voice_delegations where session_id=target_session and delegation_id=target_delegation) then return null; end if;
  if exists(select 1 from public.voice_delegations where session_id=target_session and lane='mutation' and finished_at is null) then raise exception 'A voice task is already running'; end if;
  if s.accounting_version<>3 and s.backend_charged_units+s.backend_reserved_units+1200000+660000 > s.reserved_cents::bigint*s.units_per_cent then raise exception 'Shared voice allowance unavailable'; end if;
  insert into public.voice_delegations(session_id,delegation_id) values(target_session,target_delegation) returning * into result;
  update public.voice_test_sessions set backend_reserved_units=backend_reserved_units+result.reserved_units where id=target_session;
  return result;
end $function$;

create or replace function public.reserve_owner_managed_live_voice(target_id uuid, target_canvas uuid, target_user uuid, target_previous uuid default null)
returns public.voice_test_sessions language plpgsql security definer set search_path = '' as $$
declare
  result public.voice_test_sessions;
  previous public.voice_test_sessions;
  day_key date := (now() at time zone 'America/Los_Angeles')::date;
  deadline timestamptz;
begin
  if not exists(select 1 from public.canvases c where c.id=target_canvas and
    (c.owner_id=target_user or exists(select 1 from public.canvas_members m where m.canvas_id=c.id and m.user_id=target_user and m.role in ('editor','commenter'))))
    or not exists(select 1 from public.canvas_ai_settings s where s.canvas_id=target_canvas and s.enabled) then
    raise exception 'Voice access denied' using errcode='42501';
  end if;
  if target_previous is not null then
    select * into previous from public.voice_test_sessions where id=target_previous and canvas_id=target_canvas and user_id=target_user;
    if not found or previous.ended_at is null or previous.expires_at <= now() then
      raise exception 'Previous voice test cannot be restarted' using errcode='42501';
    end if;
  end if;
  insert into public.voice_test_days(day) values(day_key) on conflict do nothing;
  -- Connection lifetime is a worker/transport constraint, not a spending cap.
  -- No midnight cutoff and no global single-user monetary reservation.
  deadline := least(now()+interval '12 minutes',previous.expires_at);
  insert into public.voice_test_sessions(id,canvas_id,user_id,day,expires_at,reserved_cents,api_kind,accounting_version,wrap_up_at)
    values(target_id,target_canvas,target_user,day_key,deadline,0,'live',3,coalesce(previous.wrap_up_at,least(now()+interval '10 minutes',deadline-interval '2 minutes'))) returning * into result;
  return result;
end $$;


revoke all on function public.reserve_owner_managed_live_voice(uuid,uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.reserve_owner_managed_live_voice(uuid,uuid,uuid,uuid) to service_role;
