-- Shikhar, playing with friends (3 of 3): forgetting what is no longer needed.
--
-- Creates
--   extension pg_cron                (part of every Supabase project, off by default)
--   function  private.tidy()         see below
--   job       shikhar-tidy           runs it every night at 03:40 Indian time (22:10 UTC)
--
-- Deletes, for good:
--   - expired party mail;
--   - anonymous identities without a profile after 7 days (sign-in abuse leaves these behind);
--   - anonymous identities not seen for 365 days, with everything that belongs to them.
--
-- Reports are NOT deleted by age: the owner approved the three deletions above only. A report
-- still goes when the player who sent it is deleted.
--
-- Optional: the game works without it, but old rows would pile up and "how long is it kept"
-- in the privacy policy would have no answer. Safe to run again.

create extension if not exists pg_cron;

-- DEFINER: works on all players' rows and on auth.users. Nobody but the job may call it.
create or replace function private.tidy()
returns void
language sql security definer set search_path = ''
as $$
  delete from public.party_mail where expires_at < now();
  delete from auth.users u
  where u.is_anonymous
    and (
      (u.created_at < now() - interval '7 days' and not exists (select 1 from public.profiles p where p.id = u.id))
      or exists (
        select 1 from public.profiles p left join public.presence s on s.id = p.id
        where p.id = u.id and coalesce(s.seen_at, p.created_at) < now() - interval '365 days'
      )
    );
$$;
revoke all on function private.tidy() from public, anon, authenticated;

-- The same name replaces the earlier job.
select cron.schedule('shikhar-tidy', '10 22 * * *', 'select private.tidy()');
