begin;
create extension if not exists pgtap with schema extensions;
select no_plan();
insert into public.canvas_ai_settings(canvas_id,enabled,authority,changed_by)
values('20000000-0000-4000-8000-000000000001',true,'trusted_editor','10000000-0000-4000-8000-000000000001')
on conflict(canvas_id) do update set enabled=true;
insert into public.voice_test_days(day,spent_cents,reserved_cents)
values((now() at time zone 'America/Los_Angeles')::date,5000,100)
on conflict(day) do update set spent_cents=5000,reserved_cents=100;
set local role authenticated;
select throws_ok($$select public.reserve_owner_managed_live_voice(gen_random_uuid(),'20000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001')$$,'42501',null,'browser cannot forge session admission');
reset role;
set local role service_role;
select lives_ok($$select public.reserve_owner_managed_live_voice('c1111111-1111-4111-8111-111111111111','20000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001')$$,'live session starts above old $20 cap with old reservation outstanding');
select lives_ok($$select public.reserve_owner_managed_live_voice('c2222222-2222-4222-8222-222222222222','20000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001')$$,'another live session is not blocked by shared financial exclusivity');
select is((select accounting_version from public.voice_test_sessions where id='c1111111-1111-4111-8111-111111111111'),3,'new session has explicit policy version');
select is((select reserved_cents from public.voice_test_sessions where id='c1111111-1111-4111-8111-111111111111'),0,'no monetary reservation');
select is((select reserved_cents from public.voice_test_days where day=(now() at time zone 'America/Los_Angeles')::date),100,'older reservation is preserved');
select throws_ok($$select public.reserve_owner_managed_live_voice(gen_random_uuid(),'20000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000099')$$,'42501',null,'invalid member still rejected');
update public.voice_test_sessions set supervisor_ready=true,heartbeat_at=now(),backend_charged_units=60000000 where id='c1111111-1111-4111-8111-111111111111';
select lives_ok($$select public.reserve_voice_delegation('c1111111-1111-4111-8111-111111111111','mutation')$$,'mutation admitted above financial allowance');
select lives_ok($$select public.reserve_voice_classification('c1111111-1111-4111-8111-111111111111','classification')$$,'classification admitted above financial allowance');
select ok(public.reserve_voice_delegation('c1111111-1111-4111-8111-111111111111','mutation') is null,'duplicate task remains idempotent');
select throws_ok($$select public.reserve_voice_delegation('c1111111-1111-4111-8111-111111111111','second-mutation')$$,'P0001',null,'single mutation owner remains');
select throws_ok($$select public.reserve_voice_classification('c1111111-1111-4111-8111-111111111111','second-classification')$$,'P0001',null,'duplicate classification remains blocked');
select public.finish_voice_delegation((select id from public.voice_delegations where session_id='c1111111-1111-4111-8111-111111111111' and delegation_id='mutation'),'completed',12000);
select public.finish_voice_delegation((select id from public.voice_delegations where session_id='c1111111-1111-4111-8111-111111111111' and delegation_id='classification'),'completed',12000);
select public.checkpoint_live_voice_usage('c1111111-1111-4111-8111-111111111111',120000,true);
select lives_ok($$select public.finish_live_voice_test('c1111111-1111-4111-8111-111111111111','test')$$,'usage above old cap finalizes normally');
select is((select charged_cents from public.voice_test_sessions where id='c1111111-1111-4111-8111-111111111111'),5012,'observed voice and backend cost retained');
select public.finish_live_voice_test('c1111111-1111-4111-8111-111111111111','repeat');
select is((select spent_cents from public.voice_test_days where day=(now() at time zone 'America/Los_Angeles')::date),10012,'finalization charges once');
select public.checkpoint_live_voice_usage('c2222222-2222-4222-8222-222222222222',24000,false);
select lives_ok($$select public.finish_live_voice_test('c2222222-2222-4222-8222-222222222222','unknown')$$,'unconfirmed final usage does not prevent finalization');
select is((select voice_usage_final from public.voice_test_sessions where id='c2222222-2222-4222-8222-222222222222'),false,'unconfirmed usage stays explicitly unconfirmed');
select is((select charged_cents from public.voice_test_sessions where id='c2222222-2222-4222-8222-222222222222'),2,'unknown voice usage stores last observation without fake cap charge');
reset role;
select * from finish();
rollback;
