-- Shikhar, playing with friends (1 of 3): identities, friends, party invitations.
--
-- Creates
--   schema private              helpers that the API does not expose
--   table  public.profiles      name and friend code, one row per (anonymous) player
--   table  public.presence      last seen, camp/party/run, party size
--   table  public.friendships   requests and friendships, one row per pair
--   table  public.blocks        who does not want to hear from whom
--   table  public.party_mail    invitations and wishes to join; two minutes each
--   table  public.reports       reports of a name or behaviour; write only
--   table  private.usage        counters behind the rate limits
--   functions save_profile, social_sync, add_friend, answer_friend, remove_friend, block_player,
--             report_player, send_party_mail, drop_party_mail, delete_me
--
-- Security
--   Row-level security is on for every table. Nothing is granted to `anon`: a player signs in
--   anonymously first and is then `authenticated`.
--   All functions are SECURITY INVOKER, except these (each with its reason beside it):
--     private.make_friend, private.erase_me, private.allow and the four trigger functions.
--   The first two live in the unexposed schema and are reached through an invoker function.
--
-- Safe to run once on an empty project, and again.

create schema if not exists private;
revoke all on schema private from public, anon;
-- Needed to call the two helpers below; the schema is not in the API's list, so no request can name it.
grant usage on schema private to authenticated;

-- ---------------------------------------------------------------- tables

create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  name text not null check (
    char_length(name) between 2 and 16
    and name ~ '^[A-Za-z0-9\u0900-\u0963\u0966-\u096F\u0971-\u097F]+( [A-Za-z0-9\u0900-\u0963\u0966-\u096F\u0971-\u097F]+)*$'
  ),
  friend_code text not null unique check (friend_code ~ '^[BCDFGHJKMNPQRSTVWXZ23456789]{8}$'),
  created_at timestamptz not null default now()
);
alter table public.profiles enable row level security;

create table if not exists public.presence (
  id uuid primary key references public.profiles (id) on delete cascade,
  state text not null default 'online' check (state in ('online', 'camp', 'party', 'run')),
  party_size smallint not null default 0 check (party_size between 0 and 4),
  seen_at timestamptz not null default now()
);
alter table public.presence enable row level security;

create table if not exists public.friendships (
  -- The smaller id first, so that a pair can only exist once.
  a uuid not null references public.profiles (id) on delete cascade,
  b uuid not null references public.profiles (id) on delete cascade,
  asked_by uuid not null,
  accepted boolean not null default false,
  created_at timestamptz not null default now(),
  primary key (a, b),
  check (a < b),
  check (asked_by in (a, b))
);
create index if not exists friendships_b on public.friendships (b);
alter table public.friendships enable row level security;

create table if not exists public.blocks (
  blocker uuid not null references public.profiles (id) on delete cascade,
  blocked uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (blocker, blocked),
  check (blocker <> blocked)
);
create index if not exists blocks_blocked on public.blocks (blocked);
alter table public.blocks enable row level security;

create table if not exists public.party_mail (
  id uuid primary key default gen_random_uuid(),
  sender uuid not null references public.profiles (id) on delete cascade,
  recipient uuid not null references public.profiles (id) on delete cascade,
  kind text not null check (kind in ('invite', 'joinRequest')),
  room text not null default '',
  expires_at timestamptz not null default now() + interval '2 minutes',
  check (sender <> recipient),
  check ((kind = 'invite' and room ~ '^[BCDFGHJKMNPQRSTVWXZ23456789]{6}$') or (kind = 'joinRequest' and room = ''))
);
create index if not exists party_mail_recipient on public.party_mail (recipient);
create index if not exists party_mail_sender on public.party_mail (sender);
alter table public.party_mail enable row level security;

create table if not exists public.reports (
  id bigint generated always as identity primary key,
  reporter uuid not null references public.profiles (id) on delete cascade,
  -- Kept after the reported player deletes their account, together with the name that was reported.
  reported uuid not null,
  reported_name text not null default '',
  reason text not null check (reason in ('name', 'behaviour', 'cheating')),
  created_at timestamptz not null default now()
);
create index if not exists reports_reporter on public.reports (reporter);
alter table public.reports enable row level security;

create table if not exists private.usage (
  player uuid not null references auth.users (id) on delete cascade,
  what text not null,
  since timestamptz not null default now(),
  n integer not null default 0,
  primary key (player, what)
);
-- No policy and no grant: only the functions below touch it.
alter table private.usage enable row level security;

-- ---------------------------------------------------------------- helpers

-- True while the calling player has done `action` fewer than `most` times in the current window.
-- DEFINER: a player must not be able to read or reset their own counters.
create or replace function private.allow(action text, most integer, per interval)
returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  used integer;
begin
  insert into private.usage as u (player, what, since, n)
  values (auth.uid(), allow.action, now(), 1)
  on conflict (player, what) do update set
    n = case when u.since < now() - allow.per then 1 else u.n + 1 end,
    since = case when u.since < now() - allow.per then now() else u.since end
  returning u.n into used;
  return used <= most;
end
$$;

-- DEFINER: has to see all friend codes to find a free one.
create or replace function private.profile_guard()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  alphabet constant text := 'BCDFGHJKMNPQRSTVWXZ23456789';
  bytes bytea;
  code text;
  i integer;
begin
  if tg_op = 'UPDATE' then
    if new.name is distinct from old.name and not private.allow('rename', 5, interval '1 day') then
      raise exception 'rateLimited';
    end if;
    return new;
  end if;
  loop
    code := '';
    while char_length(code) < 8 loop
      -- Bytes 6 and 8 of a random UUID are not random.
      bytes := uuid_send(gen_random_uuid());
      for i in 9..15 loop
        -- Values from 243 up would make some letters more likely than others.
        if get_byte(bytes, i) < 243 and char_length(code) < 8 then
          code := code || substr(alphabet, get_byte(bytes, i) % 27 + 1, 1);
        end if;
      end loop;
    end loop;
    exit when not exists (select 1 from public.profiles p where p.friend_code = code);
  end loop;
  new.friend_code := code;
  new.created_at := now();
  return new;
end
$$;
drop trigger if exists profile_guard on public.profiles;
create trigger profile_guard before insert or update on public.profiles
  for each row execute function private.profile_guard();

-- DEFINER: removes the sender's earlier note, which only the recipient may see.
create or replace function private.mail_guard()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if not private.allow('mail', 20, interval '5 minutes') then
    raise exception 'rateLimited';
  end if;
  -- Whatever the client asked for.
  new.id := gen_random_uuid();
  new.expires_at := now() + interval '2 minutes';
  delete from public.party_mail m
  where (m.sender = new.sender and m.recipient = new.recipient and m.kind = new.kind)
     or (m.recipient = new.recipient and m.expires_at < now());
  return new;
end
$$;
drop trigger if exists mail_guard on public.party_mail;
create trigger mail_guard before insert on public.party_mail
  for each row execute function private.mail_guard();

-- DEFINER: notes the name at the time of the report, which the reporter could make up.
create or replace function private.report_guard()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if not private.allow('report', 10, interval '1 day') then
    raise exception 'rateLimited';
  end if;
  new.created_at := now();
  new.reported_name := coalesce((select p.name from public.profiles p where p.id = new.reported), '');
  return new;
end
$$;
drop trigger if exists report_guard on public.reports;
create trigger report_guard before insert on public.reports
  for each row execute function private.report_guard();

-- DEFINER: a block also removes what the other side has sent.
create or replace function private.block_effect()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  delete from public.friendships f
  where f.a = least(new.blocker, new.blocked) and f.b = greatest(new.blocker, new.blocked);
  delete from public.party_mail m
  where (m.sender = new.blocked and m.recipient = new.blocker) or (m.sender = new.blocker and m.recipient = new.blocked);
  return new;
end
$$;
drop trigger if exists block_effect on public.blocks;
create trigger block_effect after insert on public.blocks
  for each row execute function private.block_effect();

-- Finds a player by code and asks them. Answers with a word instead of an error, because an
-- error would also undo the counting of the attempt.
-- DEFINER: the caller may not search other players' codes, nor learn that they are blocked.
create or replace function private.make_friend(code text)
returns text
language plpgsql security definer set search_path = ''
as $$
declare
  me constant uuid := auth.uid();
  other uuid;
  link public.friendships;
begin
  if me is null or not exists (select 1 from public.profiles p where p.id = me) then
    return 'failed';
  end if;
  if not private.allow('addFriend', 30, interval '1 day') then
    return 'rateLimited';
  end if;
  select p.id into other from public.profiles p where p.friend_code = make_friend.code;
  if other is null or other = me or exists (
    select 1 from public.blocks k where (k.blocker = me and k.blocked = other) or (k.blocker = other and k.blocked = me)
  ) then
    return 'notFound';
  end if;
  select * into link from public.friendships f where f.a = least(me, other) and f.b = greatest(me, other) for update;
  if found then
    if link.accepted then
      return 'friends';
    end if;
    if link.asked_by = me then
      return 'sent';
    end if;
    -- Both want it: no need to ask.
    update public.friendships f set accepted = true where f.a = link.a and f.b = link.b;
    return 'friends';
  end if;
  if (select count(*) from public.friendships f where me in (f.a, f.b)) >= 100
     or (select count(*) from public.friendships f where other in (f.a, f.b)) >= 200 then
    return 'rateLimited';
  end if;
  insert into public.friendships (a, b, asked_by) values (least(me, other), greatest(me, other), me)
  on conflict do nothing;
  return 'sent';
end
$$;

-- DEFINER: only the owner of auth.users can remove an identity. Everything else goes with it.
create or replace function private.erase_me()
returns void
language sql security definer set search_path = ''
as $$
  delete from auth.users where id = auth.uid();
$$;

revoke all on all functions in schema private from public, anon, authenticated;
grant execute on function private.make_friend(text), private.erase_me() to authenticated;

-- ---------------------------------------------------------------- who may do what

revoke all on public.profiles, public.presence, public.friendships, public.blocks, public.party_mail, public.reports
  from public, anon, authenticated;

-- Column by column: a friend code, a sender's identity or an expiry cannot be chosen.
grant select on public.profiles to authenticated;
grant insert (id, name), update (name) on public.profiles to authenticated;
grant select on public.presence to authenticated;
grant insert (id, state, party_size, seen_at), update (state, party_size, seen_at) on public.presence to authenticated;
grant select, delete on public.friendships to authenticated;
grant update (accepted) on public.friendships to authenticated;
grant select, delete on public.blocks to authenticated;
grant insert (blocker, blocked) on public.blocks to authenticated;
grant select, delete on public.party_mail to authenticated;
grant insert (sender, recipient, kind, room) on public.party_mail to authenticated;
grant insert (reporter, reported, reason) on public.reports to authenticated;

-- Profiles: one's own, and those of friends and of people on either end of a request.
drop policy if exists "read own and connected profiles" on public.profiles;
create policy "read own and connected profiles" on public.profiles for select to authenticated
  using (
    id = (select auth.uid())
    or exists (
      select 1 from public.friendships f
      where (f.a = profiles.id and f.b = (select auth.uid())) or (f.b = profiles.id and f.a = (select auth.uid()))
    )
  );
drop policy if exists "create own profile" on public.profiles;
create policy "create own profile" on public.profiles for insert to authenticated
  with check (id = (select auth.uid()));
drop policy if exists "rename oneself" on public.profiles;
create policy "rename oneself" on public.profiles for update to authenticated
  using (id = (select auth.uid())) with check (id = (select auth.uid()));

-- Presence: only accepted friends see it.
drop policy if exists "read own and friends presence" on public.presence;
create policy "read own and friends presence" on public.presence for select to authenticated
  using (
    id = (select auth.uid())
    or exists (
      select 1 from public.friendships f
      where f.accepted
        and ((f.a = presence.id and f.b = (select auth.uid())) or (f.b = presence.id and f.a = (select auth.uid())))
    )
  );
drop policy if exists "create own presence" on public.presence;
create policy "create own presence" on public.presence for insert to authenticated
  with check (id = (select auth.uid()));
drop policy if exists "update own presence" on public.presence;
create policy "update own presence" on public.presence for update to authenticated
  using (id = (select auth.uid())) with check (id = (select auth.uid()));

-- Friendships are made by private.make_friend only: there is no insert policy.
drop policy if exists "read own friendships" on public.friendships;
create policy "read own friendships" on public.friendships for select to authenticated
  using ((select auth.uid()) in (a, b));
drop policy if exists "accept a request" on public.friendships;
create policy "accept a request" on public.friendships for update to authenticated
  using ((select auth.uid()) in (a, b) and asked_by <> (select auth.uid()) and not accepted)
  with check (accepted);
drop policy if exists "end a friendship or request" on public.friendships;
create policy "end a friendship or request" on public.friendships for delete to authenticated
  using ((select auth.uid()) in (a, b));

drop policy if exists "read own blocks" on public.blocks;
create policy "read own blocks" on public.blocks for select to authenticated
  using (blocker = (select auth.uid()));
drop policy if exists "block someone" on public.blocks;
create policy "block someone" on public.blocks for insert to authenticated
  with check (blocker = (select auth.uid()));
drop policy if exists "unblock someone" on public.blocks;
create policy "unblock someone" on public.blocks for delete to authenticated
  using (blocker = (select auth.uid()));

drop policy if exists "read own mail" on public.party_mail;
create policy "read own mail" on public.party_mail for select to authenticated
  using (recipient = (select auth.uid()));
drop policy if exists "write to a friend" on public.party_mail;
create policy "write to a friend" on public.party_mail for insert to authenticated
  with check (
    sender = (select auth.uid())
    and exists (
      select 1 from public.friendships f
      where f.accepted and f.a = least(sender, recipient) and f.b = greatest(sender, recipient)
    )
  );
drop policy if exists "throw away own mail" on public.party_mail;
create policy "throw away own mail" on public.party_mail for delete to authenticated
  using (recipient = (select auth.uid()));

-- Reports can be written, never read, through the API. The owner reads them in the dashboard.
drop policy if exists "report a known player" on public.reports;
create policy "report a known player" on public.reports for insert to authenticated
  with check (
    reporter = (select auth.uid())
    and exists (
      select 1 from public.friendships f
      where f.a = least(reporter, reported) and f.b = greatest(reporter, reported)
    )
  );

-- ---------------------------------------------------------------- what the game calls (all SECURITY INVOKER)

create or replace function public.save_profile(new_name text)
returns void
language plpgsql security invoker set search_path = ''
as $$
begin
  update public.profiles set name = new_name where id = auth.uid();
  if not found then
    insert into public.profiles (id, name) values (auth.uid(), new_name);
  end if;
exception when check_violation then
  raise exception 'badName';
end
$$;

-- "I am still here", and everything the friends screen shows, in one request.
create or replace function public.social_sync(my_state text, my_party integer)
returns jsonb
language plpgsql security invoker set search_path = ''
as $$
declare
  me constant uuid := auth.uid();
begin
  if not exists (select 1 from public.profiles p where p.id = me) then
    return jsonb_build_object('me', null);
  end if;
  insert into public.presence (id, state, party_size, seen_at)
  values (me, my_state, my_party, now())
  on conflict (id) do update set state = excluded.state, party_size = excluded.party_size, seen_at = excluded.seen_at;
  return jsonb_build_object(
    'me', (select jsonb_build_object('name', p.name, 'code', p.friend_code) from public.profiles p where p.id = me),
    'friends', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', p.id, 'name', p.name, 'code', p.friend_code,
        'presence', case when s.seen_at > now() - interval '90 seconds' then s.state else 'offline' end,
        'party', case when s.seen_at > now() - interval '90 seconds' then s.party_size else 0 end
      ) order by p.name), '[]')
      from public.friendships f
      join public.profiles p on p.id = case when f.a = me then f.b else f.a end
      left join public.presence s on s.id = p.id
      where me in (f.a, f.b) and f.accepted
    ),
    'requests', (
      select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'code', p.friend_code) order by f.created_at), '[]')
      from public.friendships f join public.profiles p on p.id = f.asked_by
      where me in (f.a, f.b) and not f.accepted and f.asked_by <> me
    ),
    'sent', (
      select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name) order by f.created_at), '[]')
      from public.friendships f join public.profiles p on p.id = case when f.a = me then f.b else f.a end
      where f.asked_by = me and not f.accepted
    ),
    'mail', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', m.id, 'kind', m.kind, 'from', m.sender, 'name', p.name, 'room', m.room,
        'left', extract(epoch from m.expires_at - now())
      ) order by m.expires_at), '[]')
      from public.party_mail m join public.profiles p on p.id = m.sender
      where m.recipient = me and m.expires_at > now()
    )
  );
end
$$;

create or replace function public.add_friend(code text)
returns text
language sql security invoker set search_path = ''
as $$ select private.make_friend(code) $$;

create or replace function public.answer_friend(other uuid, accept boolean)
returns void
language plpgsql security invoker set search_path = ''
as $$
declare
  me constant uuid := auth.uid();
begin
  if accept then
    update public.friendships f set accepted = true
    where f.a = least(me, other) and f.b = greatest(me, other) and f.asked_by = other and not f.accepted;
  else
    delete from public.friendships f
    where f.a = least(me, other) and f.b = greatest(me, other) and f.asked_by = other and not f.accepted;
  end if;
  if not found then
    raise exception 'notFound';
  end if;
end
$$;

create or replace function public.remove_friend(other uuid)
returns void
language sql security invoker set search_path = ''
as $$
  delete from public.friendships f where f.a = least(auth.uid(), other) and f.b = greatest(auth.uid(), other);
$$;

create or replace function public.block_player(other uuid)
returns void
language sql security invoker set search_path = ''
as $$
  insert into public.blocks (blocker, blocked) values (auth.uid(), other) on conflict do nothing;
$$;

create or replace function public.report_player(other uuid, why text)
returns void
language sql security invoker set search_path = ''
as $$
  insert into public.reports (reporter, reported, reason) values (auth.uid(), other, why);
$$;

create or replace function public.send_party_mail(recipient uuid, mail_kind text, room text)
returns void
language plpgsql security invoker set search_path = ''
as $$
begin
  if not exists (
    select 1 from public.friendships f
    where f.accepted and f.a = least(auth.uid(), send_party_mail.recipient) and f.b = greatest(auth.uid(), send_party_mail.recipient)
  ) then
    raise exception 'notFriends';
  end if;
  insert into public.party_mail (sender, recipient, kind, room)
  values (auth.uid(), send_party_mail.recipient, mail_kind, send_party_mail.room);
end
$$;

create or replace function public.drop_party_mail(mail_id uuid)
returns void
language sql security invoker set search_path = ''
as $$ delete from public.party_mail m where m.id = mail_id and m.recipient = auth.uid() $$;

create or replace function public.delete_me()
returns void
language sql security invoker set search_path = ''
as $$ select private.erase_me() $$;

revoke all on function
  public.save_profile(text), public.social_sync(text, integer), public.add_friend(text), public.answer_friend(uuid, boolean),
  public.remove_friend(uuid), public.block_player(uuid), public.report_player(uuid, text), public.send_party_mail(uuid, text, text),
  public.drop_party_mail(uuid), public.delete_me()
from public, anon;
grant execute on function
  public.save_profile(text), public.social_sync(text, integer), public.add_friend(text), public.answer_friend(uuid, boolean),
  public.remove_friend(uuid), public.block_player(uuid), public.report_player(uuid, text), public.send_party_mail(uuid, text, text),
  public.drop_party_mail(uuid), public.delete_me()
to authenticated;
