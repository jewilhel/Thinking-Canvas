-- Operational ownership/deadlines only. No audio, captions, scripts or snapshots.
alter table public.voice_test_sessions
  add column worker_protocol integer not null default 1 check(worker_protocol in (1,2)),
  add column worker_token uuid,
  add column worker_generation integer not null default 0 check(worker_generation>=0),
  add column worker_lease_started_at timestamptz,
  add column standby_token uuid,
  add column standby_started_at timestamptz,
  add column standby_ready_at timestamptz,
  add column standby_expires_at timestamptz,
  add column conversation_timeout_minutes bigint check(conversation_timeout_minutes>0),
  add column conversation_end_at timestamptz,
  add column provider_expires_at timestamptz;
alter table public.voice_test_sessions drop constraint voice_session_duration;
alter table public.voice_test_sessions add constraint voice_session_duration check
  (worker_protocol=2 or expires_at<=started_at+case when api_kind='live' then interval '12 minutes' else interval '10 minutes' end);
alter table public.voice_test_sessions drop constraint voice_wrap_up_deadline;
alter table public.voice_test_sessions add constraint voice_wrap_up_deadline check
  (worker_protocol=2 or wrap_up_at is null or (wrap_up_at<=expires_at and expires_at<=wrap_up_at+interval '2 minutes'));

create function public.reserve_renewable_live_voice(target_id uuid,target_canvas uuid,target_user uuid,target_previous uuid default null,target_timeout_minutes bigint default null)
returns public.voice_test_sessions language plpgsql security definer set search_path='' as $$
declare s public.voice_test_sessions;
begin
  if target_timeout_minutes is not null and target_timeout_minutes<=0 then raise exception 'Invalid conversation timeout'; end if;
  s:=public.reserve_owner_managed_live_voice(target_id,target_canvas,target_user,target_previous);
  update public.voice_test_sessions set worker_protocol=2,expires_at=now()+interval '1 day',wrap_up_at=case when target_timeout_minutes is null then null else started_at+target_timeout_minutes*interval '1 minute' end,
    conversation_timeout_minutes=target_timeout_minutes,
    conversation_end_at=case when target_timeout_minutes is null then null else started_at+target_timeout_minutes*interval '1 minute'+interval '2 minutes' end
    where id=s.id returning * into s;
  return s;
end $$;
create function public.claim_live_voice_worker(target_id uuid,target_worker uuid,target_previous uuid default null)
returns public.voice_test_sessions language plpgsql security definer set search_path='' as $$
declare s public.voice_test_sessions;
begin
  select * into s from public.voice_test_sessions where id=target_id for update;
  if not found or s.worker_protocol<>2 or s.api_kind<>'live' or s.ended_at is not null or s.close_requested_at is not null or s.provider_closed_at is not null or not public.voice_test_has_access(target_id) then return null; end if;
  if target_worker is null then return null; end if;
  if target_previous is null and s.worker_token is null and s.heartbeat_at is null then
    update public.voice_test_sessions set worker_token=target_worker,worker_generation=1,worker_lease_started_at=now(),heartbeat_at=now() where id=target_id returning * into s;
  elsif target_previous=s.worker_token and target_worker=s.standby_token and s.standby_started_at is null and s.standby_expires_at>now() then
    update public.voice_test_sessions set standby_started_at=now() where id=target_id returning * into s;
  else return null;
  end if;
  return s;
end $$;
create function public.prepare_live_voice_worker(target_id uuid,target_worker uuid,target_next uuid)
returns boolean language plpgsql security definer set search_path='' as $$
begin
  if target_next is null or target_next=target_worker then return false; end if;
  update public.voice_test_sessions set standby_token=target_next,standby_started_at=null,standby_ready_at=null,standby_expires_at=now()+interval '60 seconds'
    where id=target_id and worker_token=target_worker and worker_protocol=2 and standby_token is null and ended_at is null and close_requested_at is null and public.voice_test_has_access(target_id);
  return found;
end $$;
create function public.ready_live_voice_worker(target_id uuid,target_worker uuid)
returns boolean language plpgsql security definer set search_path='' as $$
begin
  update public.voice_test_sessions set standby_ready_at=now() where id=target_id and standby_token=target_worker and standby_started_at is not null and standby_expires_at>now() and ended_at is null and close_requested_at is null;
  return found;
end $$;
create function public.commit_live_voice_worker(target_id uuid,target_worker uuid,target_next uuid)
returns boolean language plpgsql security definer set search_path='' as $$
declare s public.voice_test_sessions;
begin
  select * into s from public.voice_test_sessions where id=target_id for update;
  if not found or target_worker is null or target_next is null or s.worker_token is distinct from target_worker or s.standby_token is distinct from target_next or s.standby_ready_at is null or s.standby_expires_at<=now() or s.ended_at is not null or s.close_requested_at is not null or s.provider_closed_at is not null or not public.voice_test_has_access(target_id) then return false; end if;
  if exists(select 1 from public.voice_delegations where session_id=target_id and finished_at is null) then return false; end if;
  update public.voice_test_sessions set worker_token=target_next,worker_generation=worker_generation+1,worker_lease_started_at=now(),heartbeat_at=now(),standby_token=null,standby_started_at=null,standby_ready_at=null,standby_expires_at=null where id=target_id;
  return true;
end $$;
create function public.abort_live_voice_worker(target_id uuid,target_worker uuid,target_next uuid)
returns boolean language plpgsql security definer set search_path='' as $$
begin
  update public.voice_test_sessions set standby_token=null,standby_started_at=null,standby_ready_at=null,standby_expires_at=null where id=target_id and worker_token=target_worker and standby_token=target_next;
  return found;
end $$;
-- A failed standby withdraws readiness before cleanup; it cannot close its parent.
create function public.withdraw_live_voice_worker(target_id uuid,target_worker uuid)
returns boolean language plpgsql security definer set search_path='' as $$
begin
  update public.voice_test_sessions set standby_token=null,standby_started_at=null,standby_ready_at=null,standby_expires_at=null where id=target_id and standby_token=target_worker;
  return found;
end $$;
create function public.reserve_owned_voice_task(target_session uuid,target_delegation text,target_worker uuid,target_lane text)
returns public.voice_delegations language plpgsql security definer set search_path='' as $$
declare s public.voice_test_sessions;
begin
  select * into s from public.voice_test_sessions where id=target_session for update;
  if not found or s.worker_protocol<>2 or s.worker_token is distinct from target_worker or target_worker is null then raise exception 'Voice worker ownership changed' using errcode='42501'; end if;
  if target_lane='classification' then return public.reserve_voice_classification(target_session,target_delegation);
  elsif target_lane='mutation' then return public.reserve_voice_delegation(target_session,target_delegation);
  else raise exception 'Invalid voice task lane'; end if;
end $$;
revoke all on function public.reserve_renewable_live_voice(uuid,uuid,uuid,uuid,bigint),public.claim_live_voice_worker(uuid,uuid,uuid),public.prepare_live_voice_worker(uuid,uuid,uuid),public.ready_live_voice_worker(uuid,uuid),public.commit_live_voice_worker(uuid,uuid,uuid),public.abort_live_voice_worker(uuid,uuid,uuid),public.withdraw_live_voice_worker(uuid,uuid),public.reserve_owned_voice_task(uuid,text,uuid,text) from public,anon,authenticated;
grant execute on function public.reserve_renewable_live_voice(uuid,uuid,uuid,uuid,bigint),public.claim_live_voice_worker(uuid,uuid,uuid),public.prepare_live_voice_worker(uuid,uuid,uuid),public.ready_live_voice_worker(uuid,uuid),public.commit_live_voice_worker(uuid,uuid,uuid),public.abort_live_voice_worker(uuid,uuid,uuid),public.withdraw_live_voice_worker(uuid,uuid),public.reserve_owned_voice_task(uuid,text,uuid,text) to service_role;
