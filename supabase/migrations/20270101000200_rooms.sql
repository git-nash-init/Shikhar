-- Shikhar, playing with friends (2 of 3): who may enter a room on Realtime.
--
-- Creates
--   two policies on realtime.messages: signed-in players may listen and speak on private
--   channels named 'coop:' and a six-character room code.
--
-- A room code is the key to its room: knowing it is enough, exactly as with an invite link.
-- There are 387 million codes, and rooms live for minutes. No table is needed: nothing
-- said in a room is stored.
--
-- Row-level security on realtime.messages is already on in every project; it belongs to
-- Supabase and must not be altered here. For these rules to be the only way in, "Allow public
-- access" in Realtime > Settings has to be switched off.
--
-- Safe to run again.

drop policy if exists "shikhar: listen in a room" on realtime.messages;
create policy "shikhar: listen in a room" on realtime.messages for select to authenticated
  using (
    realtime.messages.extension in ('broadcast', 'presence')
    and (select realtime.topic()) ~ '^coop:[BCDFGHJKMNPQRSTVWXZ23456789]{6}$'
  );

drop policy if exists "shikhar: speak in a room" on realtime.messages;
create policy "shikhar: speak in a room" on realtime.messages for insert to authenticated
  with check (
    realtime.messages.extension in ('broadcast', 'presence')
    and (select realtime.topic()) ~ '^coop:[BCDFGHJKMNPQRSTVWXZ23456789]{6}$'
  );
