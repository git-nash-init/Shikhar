-- Plays three strangers against the rules. Any failed check stops psql with an error.
\set ON_ERROR_STOP on
create schema t;
grant usage on schema t to anon, authenticated;
create function t.ok(good boolean, what text) returns void language plpgsql as $$
begin if good is not true then raise exception 'FAILED: %', what; end if; raise notice 'ok: %', what; end $$;
-- Runs a statement that must fail with a message containing `why`.
create function t.refused(statement text, why text, what text) returns void language plpgsql as $$
begin
  begin execute statement;
  exception when others then
    if sqlerrm !~* why then raise exception 'FAILED: % (refused, but with: %)', what, sqlerrm; end if;
    raise notice 'ok: %', what; return;
  end;
  raise exception 'FAILED: % (was allowed)', what;
end $$;
create function t.act(who text) returns void language sql as $$ select set_config('request.jwt.claim.sub', who, false) $$;
\set asha '11111111-1111-4111-8111-111111111111'
\set binod '22222222-2222-4222-8222-222222222222'
\set mala '33333333-3333-4333-8333-333333333333'
insert into auth.users (id) values (:'asha'), (:'binod'), (:'mala');

set role anon;
select t.refused('select * from public.profiles', 'permission denied', 'nobody signed out reads profiles');
select t.refused('select public.social_sync(''camp'', 0)', 'permission denied', 'nobody signed out calls functions');
reset role; set role authenticated;

select t.act(:'asha');  select public.save_profile('Asha');
select t.act(:'binod'); select public.save_profile('बिनोद राय');
select t.act(:'mala');  select public.save_profile('Mala 2');
select t.refused('select public.save_profile(''x'')', 'badName', 'a short name');
select t.refused('select public.save_profile(''<b>hi</b>'')', 'badName', 'markup as a name');
select t.refused('select public.save_profile(''seventeen letters'')', 'badName', 'a long name');
select t.ok((select count(*) from public.profiles) = 1, 'strangers cannot see each other');
select t.refused(format('insert into public.profiles (id, name) values (%L, ''Evil'')', gen_random_uuid()), 'row-level security', 'a profile for someone else');
select t.refused('update public.profiles set friend_code = ''BBBBBBBB''', 'permission denied', 'choosing a friend code');

reset role;
select friend_code as asha_code from public.profiles where id = :'asha' \gset
select friend_code as binod_code from public.profiles where id = :'binod' \gset
set role authenticated;

select t.act(:'asha');
select t.ok(public.add_friend('BBBBBBBB') = 'notFound', 'an unknown code');
select t.ok(public.add_friend(:'asha_code') = 'notFound', 'oneself');
select t.ok(public.add_friend(:'binod_code') = 'sent', 'a request');
select t.ok(public.add_friend(:'binod_code') = 'sent', 'the same request again');
select t.refused(format('insert into public.friendships (a, b, asked_by, accepted) values (%L, %L, %L, true)', :'asha', :'mala', :'mala'), 'permission denied', 'making a friendship by hand');
select t.refused(format('select public.answer_friend(%L, true)', :'binod'), 'notFound', 'accepting one''s own request');
with u as (update public.friendships set accepted = true returning 1) select t.ok(count(*) = 0, 'accepting one''s own request by hand') from u;
select t.refused(format('select public.send_party_mail(%L, ''invite'', ''BCDFGH'')', :'binod'), 'notFriends', 'inviting before being friends');
select t.ok(public.social_sync('camp', 1) -> 'sent' -> 0 ->> 'name' = 'बिनोद राय', 'the sent request is shown');

select t.act(:'mala');
select t.ok((select count(*) from public.friendships) = 0, 'others do not see the request');
select t.refused(format('select public.report_player(%L, ''name'')', :'asha'), 'row-level security', 'reporting a stranger');

select t.act(:'binod');
select t.ok(public.social_sync('camp', 0) -> 'requests' -> 0 ->> 'name' = 'Asha', 'the request arrives');
select t.ok((select count(*) from public.presence where id = :'asha') = 0, 'presence stays hidden until accepted');
select public.answer_friend(:'asha', true);
select t.ok(public.social_sync('camp', 0) -> 'friends' -> 0 ->> 'presence' = 'camp', 'a friend and their presence');
select public.send_party_mail(:'asha', 'joinRequest', '');
select t.refused(format('insert into public.party_mail (sender, recipient, kind, room) values (%L, %L, ''invite'', ''BCDFGH'')', :'asha', :'binod'), 'row-level security', 'mail in someone else''s name');
select t.refused(format('insert into public.party_mail (sender, recipient, kind, room, expires_at) values (%L, %L, ''invite'', ''BCDFGH'', now() + interval ''1 year'')', :'binod', :'asha'), 'permission denied', 'mail that never expires');

select t.act(:'asha');
select t.ok(jsonb_array_length(public.social_sync('party', 2) -> 'mail') = 1, 'the wish to join arrives');
select public.send_party_mail(:'binod', 'invite', 'BCDFGH');
select public.send_party_mail(:'binod', 'invite', 'BCDFGJ');
select t.ok((select count(*) from public.party_mail where recipient = :'binod') = 0, 'the sender cannot read it back');
select t.act(:'mala');
select t.ok((select count(*) from public.party_mail) = 0, 'mail is private');
select t.act(:'binod');
select t.ok(jsonb_array_length(public.social_sync('camp', 0) -> 'mail') = 1 and public.social_sync('camp', 0) -> 'mail' -> 0 ->> 'room' = 'BCDFGJ', 'only the newest invitation');
select t.ok((public.social_sync('camp', 0) -> 'mail' -> 0 ->> 'left')::numeric between 100 and 120, 'two minutes');
select public.drop_party_mail(id) from public.party_mail;
select t.ok((select count(*) from public.party_mail) = 0, 'thrown away');
select public.report_player(:'asha', 'name');
select t.refused('select * from public.reports', 'permission denied', 'reading reports');

-- limits
select t.act(:'asha');
select t.refused(format('select public.send_party_mail(%L, ''invite'', ''BCDFGH'') from generate_series(1, 25)', :'binod'), 'rateLimited', 'too many invitations');
select count(public.add_friend('BBBBBBBB')) from generate_series(1, 30);
select t.ok(public.add_friend('BBBBBBBB') = 'rateLimited', 'too many codes tried, and failures count');
select t.refused('select * from private.usage', 'permission denied', 'reading the counters');
select t.refused('select private.allow(''x'', 1, interval ''1 day'')', 'permission denied', 'touching the counters');
select t.refused('select public.save_profile(''Asha '' || n) from generate_series(1, 9) n', 'rateLimited', 'too many new names');

-- blocking
select public.block_player(:'binod');
select t.ok(jsonb_array_length(public.social_sync('camp', 0) -> 'friends') = 0, 'a block ends the friendship');
select t.act(:'binod');
select t.ok(public.add_friend(:'asha_code') = 'notFound', 'the blocked player learns nothing');
select t.ok((select count(*) from public.blocks) = 0, 'nor sees the block');

-- rooms
select set_config('realtime.topic', 'coop:BCDFGH', false);
insert into realtime.messages (topic, extension) values ('coop:BCDFGH', 'broadcast');
select t.ok((select count(*) from realtime.messages) = 1, 'a room can be entered');
select t.refused('insert into realtime.messages (topic, extension) values (''coop:BCDFGH'', ''postgres_changes'')', 'row-level security', 'nothing but broadcast and presence');
select set_config('realtime.topic', 'anything else', false);
select t.ok((select count(*) from realtime.messages) = 0, 'other channels stay closed');
select t.refused('insert into realtime.messages (topic, extension) values (''x'', ''broadcast'')', 'row-level security', 'in both directions');

-- leaving
select t.act(:'binod'); select public.delete_me();
reset role;
select t.ok((select count(*) from auth.users where id = :'binod') = 0 and (select count(*) from public.profiles where id = :'binod') = 0, 'an account is gone with everything');
select t.ok((select count(*) from auth.users) = 2, 'and only that one');

-- housekeeping
insert into auth.users (created_at) values (now() - interval '8 days');
update public.presence set seen_at = now() - interval '400 days' where id = :'asha';
select private.tidy();
select t.ok((select array_agg(id) from auth.users) = array[:'mala'::uuid], 'idle and abandoned identities are removed');
select t.ok((select count(*) from cron.job) = 1, 'one nightly job');
select t.ok((select bool_and(relrowsecurity) from pg_class c join pg_namespace n on n.oid = relnamespace where nspname in ('public', 'private') and relkind = 'r'), 'row-level security on every table');
select t.ok((select count(*) from pg_proc p join pg_namespace n on n.oid = pronamespace where nspname = 'public' and prosecdef) = 0, 'no definer function in the exposed schema');
