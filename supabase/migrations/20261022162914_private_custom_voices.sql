-- Private application-owned aliases for OpenAI prompt-created voices.
create table public.custom_voices (
  id uuid primary key,
  owner_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (name ~ '^[A-Za-z][A-Za-z0-9 -]{1,59}$'),
  normalized_name text generated always as (lower(btrim(name))) stored,
  description text not null check (length(btrim(description)) between 1 and 2000),
  status text not null default 'creating' check (status in ('creating','ready','unknown','failed')),
  provider_voice_id text unique check (provider_voice_id ~ '^voice_[A-Za-z0-9_-]{1,190}$'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (status <> 'ready' or provider_voice_id is not null),
  check (normalized_name <> all(array['marin','cedar','alloy','ash','ballad','coral','echo','sage','shimmer','verse','nuri','juni','flitz','brise','sillage','nira','harema','shida','noeul']))
);
create unique index custom_voices_owner_alias on public.custom_voices(owner_id,normalized_name) where status<>'failed';
create index custom_voices_owner_created on public.custom_voices(owner_id,created_at);
alter table public.custom_voices enable row level security;
revoke all on public.custom_voices from anon,authenticated;
grant select on public.custom_voices to authenticated;
grant all on public.custom_voices to service_role;
create policy custom_voices_owner_read on public.custom_voices for select to authenticated using(owner_id=(select auth.uid()));

-- Atomic owner lock prevents concurrent quota/name races. Only trusted server code
-- can reserve or attach a provider ID; a browser cannot forge a ready voice.
create function public.reserve_custom_voice(target_owner uuid,target_id uuid,target_name text,target_description text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare existing public.custom_voices; result public.custom_voices;
begin
  if target_owner is null or target_id is null then raise exception 'Invalid voice owner/request'; end if;
  perform pg_advisory_xact_lock(hashtextextended(target_owner::text,0));
  select * into existing from public.custom_voices where id=target_id;
  if found then
    if existing.owner_id<>target_owner or existing.name<>btrim(target_name) or existing.description<>btrim(target_description) then
      raise exception 'Voice request conflict' using errcode='23505';
    end if;
    return jsonb_build_object('created',false,'voice',to_jsonb(existing));
  end if;
  if (select count(*) from public.custom_voices where owner_id=target_owner and status in ('creating','ready','unknown'))>=20 then
    raise exception 'Personal voice library is full';
  end if;
  if (select count(*) from public.custom_voices where owner_id=target_owner and created_at>now()-interval '1 minute')>=3 then
    raise exception 'Voice creation rate limit';
  end if;
  insert into public.custom_voices(id,owner_id,name,description)
    values(target_id,target_owner,btrim(target_name),btrim(target_description)) returning * into result;
  return jsonb_build_object('created',true,'voice',to_jsonb(result));
end $$;
revoke all on function public.reserve_custom_voice(uuid,uuid,text,text) from public,anon,authenticated;
grant execute on function public.reserve_custom_voice(uuid,uuid,text,text) to service_role;
