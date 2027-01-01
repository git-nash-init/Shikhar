# Playing together

Co-operative play for two to four friends, on Android and on the web. This file says how it works,
what it can honestly do, how to switch it on, and what every module has to add. The network layer is
in `src/net/` and is complete and tested; **nothing in the game uses it yet**.

1. [How it works](#1-how-it-works)
2. [Three ways to get together, and their limits](#2-three-ways-to-get-together)
3. [Co-op rules](#3-co-op-rules)
4. [Messages](#4-messages)
5. [Setting up Supabase](#5-setting-up-supabase)
6. [Integration, module by module](#6-integration-module-by-module)
7. [Ads, purchases, privacy, Play Console](#7-ads-purchases-privacy)
8. [What is proven, and what is not](#8-what-is-proven)

## 1. How it works

**The host's game is the referee.** It runs creatures, set pieces, weather and progress. Every player
runs their own hero, so moving and striking feel the same as alone. Terrain, scenery and obstacles are
never sent: all games build the same mountain from the same seed.

```
 guest ──own hero, 15/s──▶ host ──all heroes 15/s, creatures 10/s──▶ every guest
 guest ──"my axe hit 7"──▶ host ──"7 lost 12 health", "7 strikes at 4:31.2"──▶ every guest
```

| Layer | File | What it does |
|---|---|---|
| Meeting | `signalling.ts`, `supabase.ts` | Finds the room by code; carries connection notes |
| Route | `rtc.ts`, `auto.ts` | Direct WebRTC connection; the relay after 5 s without one, or 2.5 s of silence |
| Link | `link.ts` | Numbers, repeats and orders what must arrive; round-trip time; flood protection |
| Protocol | `protocol.ts`, `snapshot.ts`, `wire.ts` | Compact binary messages, each one checked |
| Time | `clock.ts`, `interp.ts` | One shared clock; smooth drawing a moment in the past |
| Party | `lobby.ts`, `coop.ts`, `party.ts` | Lobby, countdown, run, rejoining, helping up |
| Friends | `social.ts`, `supabase.ts` | Name, friend code, requests, who is online, invitations |
| Door | `index.ts` | `createNet()`; the only file the game imports |

**No timers of its own.** Everything happens in `net.update(dt)`, except time limits while a room is being
opened, the camera scanner, and one short timer that lets a goodbye leave before a connection closes. All end by
themselves; all are cleared by `dispose()` or within a second of it.

**Trust.** Friends play against the mountain, so cheating is a small worry, but nothing a peer sends is trusted:
lengths, indices, names, times and rates are checked, bad messages are dropped and counted, and 20 of them in
ten seconds (or a flood) end the connection. Who sent something is known from the connection, not from the message.
On the relay a sender's identity is only as good as the room code: everyone in the room could in principle pose as
another. A stranger cannot get in without the code.

**If the host's app goes to the background, the mountain stops for everyone.** Browsers and Android stop the frame loop.
After 2.5 s guests get `hostSilent` ("Waiting for the host..."); after 12 s their run ends with what they earned.
Tell the host this in the lobby.

**Host migration** (another player takes over) is not built. Every guest would need the full hidden state of the
creatures, spawner, set pieces and random generators, kept up to date, plus a vote and a new set of connections.
Estimated cost: about as much again as the integration below. Rejoining and "keep what you earned" cover most of the pain.

## 2. Three ways to get together

### A. Friends

Name, eight-letter friend code, requests, who is online, "Invite" and "Ask to join". Needs the internet and Supabase.
There is no e-mail or password: the device makes itself an identity the first time. **Clearing the app's data or
changing phones loses it**, with the friend list.

The game asks for news every 8 seconds in camp (4 with the friends panel open, 60 during a run) instead of holding a connection open.
An invitation therefore takes up to 8 seconds to appear, and lasts two minutes. The reason is the free plan's limit of 200 open
connections: this way only people *in a room* use one.

### B. Room code or link

Six letters or digits without look-alikes, or `https://git-nash-init.github.io/Shikhar/?join=CODE`. No friend list needed. Needs the internet and Supabase.
The code is the key: whoever has it can enter until the run starts.

### C. Local (same Wi-Fi or hotspot)

Two QR codes, no server: the host's phone shows one, the guest scans it, the guest's phone shows the answer, the host scans that.
Once per guest. About 150 to 200 characters, a small QR (41 to 49 squares wide), also usable as text to paste.

**The honest answer: local mode is a bonus, not a promise.** What decides is whether the WebView can find the phone's own
address, which it does by asking which network leads to the internet. (Read from Chromium's source; *not tried on phones*.)

| Situation | Local mode (QR) |
|---|---|
| Both on the same Wi-Fi, router working | **Should work**, also if the internet behind it is down, as long as the phone keeps that Wi-Fi as its default network |
| Wi-Fi without internet, mobile data on | Unsure: Android may make mobile data the default, and then the wrong address is offered. Turn mobile data off |
| One phone's hotspot, others joined to it | Unsure: the hotspot phone offers its mobile address, or none with mobile data off. It can still work, because one good address (the guest's) can be enough |
| Guest or office Wi-Fi with "client isolation" | Does not work: the router forbids it |
| No network at all, Bluetooth only | **Cannot work**: the browser has no address to offer. The game says `noLocalNetwork` |
| Computer browser with a phone | Computers hide their address behind an mDNS name. Phones may be unable to look it up. Unsure |

- The WebView's camera permission does not help: it never counts as "granted" for the purpose of listing all networks.
- **What to tell players:** "Same Wi-Fi? Use a room code" first. With the same Wi-Fi and a room code the internet is needed only for the handshake; play then
  runs directly between the phones, at local speed, and (unlike QR) rejoining works. Offer QR under "No internet?".
- **If zero-internet play matters**, the reliable way is a small native Android plugin (Google Nearby Connections, or network discovery plus sockets)
  behind the same `Transport` interface: 4 methods. It would not reach the web version.
- **Scanning** uses `BarcodeDetector` where it exists and the `jsqr` library otherwise. The manifest needs `CAMERA` (below); Capacitor's WebView
  then asks the player by itself. On the web it needs HTTPS. Without a camera or permission, offer "paste text".

### When no direct connection can be made

Many Indian mobile networks put thousands of phones behind one address, and two such phones often cannot reach each other. After five
seconds the relay (Supabase Realtime) carries the game.

| | Direct | Relay |
|---|---|---|
| Teammates and creatures updated | 15 and 10 times a second | 3-5 times a second |
| Drawn behind the present | about 0.15 s | about 0.45 s |
| Own hero, own strikes | immediate | immediate |
| Feels like | playing together | playing together over a bad line: teammates glide, a creature reacts to a guest's blow after about half a second |

**A better relay exists.** The relay above is limited by *message count* for the whole project (section 5). A TURN server is made for this:
it forwards the direct connection at full rate. Cloudflare's costs nothing up to 1,000 GB a month according to its price page (a relayed four-player run is a few MB), but needs a
small server function that hands out short-lived passwords, and an account of the owner's. The place for it is `NET_CONFIG.iceServers`. Recommended before
any advertising of online play.

## 3. Co-op rules

| Rule | Value | Where |
|---|---|---|
| Players | 2-4. All ready, then a 3 s countdown | `lobby.ts` |
| Joining | Only in the lobby. "Already on the mountain" afterwards | `lobby.ts` |
| Dropping out | Shown as away after 6 s; seat kept 30 s more, also over an app restart | `TIMING` in `config.ts` |
| Building the mountain | 60 s at most, then the slow player is left behind | `lobby.ts` |
| Health, warmth, stamina, items | Each player's own | game |
| Loot | Each player sees and takes their own; nobody can steal | game |
| Falling | Down, not dead. No revive offer, no ad | game |
| Helping up | A teammate within 2.2 m for 3 s; up with 40% health, 60% warmth, 2 s of safety | `COOP` in `coop.ts` |
| End | All connected players down at once for 1.7 s; or the shrine reached; or the host ends it | `coop.ts` |
| Creature health | x1.5 / 1.95 / 2.35 for 2 / 3 / 4 players; the yeti x1.7 / 2.35 / 3 | `partyScale` |
| Pack size | x1.3 / 1.55 / 1.8, never above 18 | `packSize` |
| Stage | The first player to cross a stage line moves it on for all | host |
| Dog | Follows the host | host |
| Rewards | Each game works out its own player's and banks them in its own save | game |
| Talking | Six pings and eight emotes (the last two, dance and snowball, only for those who have earned them in the wardrobe). No chat, by design | `PingKind`, `EmoteKind` |

The party size is fixed at the start: if someone leaves, the mountain does not get easier.

## 4. Messages

Every packet begins with `0x5` and a kind: `0` reliable batch, `1` acknowledgement, `2`/`3` ping and pong, `4` hero, `5` snapshot.
Positions are sent to 1 cm across and 3 cm along and up, angles to 1.4 degrees. `PROTOCOL_VERSION` must go up with any change to a list or field; a guest with another version is told so. It is 2 since game version 0.4.3 (two emotes added): 0.4.2 and older cannot join a 0.4.3 room and are told to update.

| State | From | Rate direct / relay | Size |
|---|---|---|---|
| Hero | each guest | 15 / 3-4 | 15 bytes and a time |
| Snapshot: all heroes | host | 15 / 5 | about 20 bytes per player |
| ... with creatures and movers | host | 10 / 5 | only what changed; the nearest 24 within 75 m of anyone |

| Event | Said by | Goes to | Replayed after rejoining |
|---|---|---|---|
| `strike` | player | host only | |
| `flare`, `pickup`, `downed`, `ping`, `emote` | player | everyone | |
| `hazard` | player | everyone; the first report of an id wins | yes |
| `creatureSpawned`, `creatureHit`, `creatureDied`, `creatureGone`, `creatureStrike`, `projectile` | host | guests | |
| `setPiece`, `setPieceEnded`, `weather`, `stage` | host | guests | yes |
| `cinematic` | host | guests | |
| `revived` | the session itself | everyone | |

Events arrive exactly once and in order on every route. Those about creatures are held back until the picture has reached
their moment, so a wolf is never hit before it is seen. Exact fields: `PlayerEventMap` and `HostEventMap` in `src/net/types.ts`.

**Measured** (four players, 18 creatures, 80 ms with 40 ms jitter and 5% loss, simulated): a guest receives at most 5.1 KB/s and sends 0.4; the host sends 13.3 in all, 4.4 per
guest. A guest therefore uses about 2.6 MB in an eight-minute run, the host about 7. On the relay a full room sends 14 messages a second.

## 5. Setting up Supabase

The project's address and publishable key are in `src/net/config.ts`. Both are meant to be public. A build can use another project with
`VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY`; if either is **set to nothing**, online play is off and nothing is loaded.
Never put a secret or service-role key in the game.

**A. The database.** Review and apply, in order, the three files in `supabase/migrations/`:

| File | Creates |
|---|---|
| `..._friends.sql` | Players, presence, friendships, blocks, party mail, reports; the ten functions the game calls |
| `..._rooms.sql` | Who may enter a room on Realtime |
| `..._housekeeping.sql` | A nightly clean-up (needs `pg_cron`, included). Optional, but the privacy policy needs its answer to "how long" |

`bash supabase/tests/run.sh` tries them, twice, on a throw-away local Postgres with 49 checks, and never contacts Supabase.

**B. The dashboard.**

1. **Authentication > Sign In / Providers: turn on "Allow anonymous sign-ins".** Without it every online feature answers `serviceBusy`. Turn the *Email* provider off: the game does not use it.
2. **Realtime > Settings: turn off "Allow public access".** Then the rules in the second file are the only way in.
3. **Authentication > Rate Limits: anonymous sign-ins** are limited to 30 an hour for one internet address. That is right against abuse, but one mobile operator's address can stand for
   thousands of phones. Start with 30; raise it (to about 150) if players report "busy" when they first go online. It matters only the very first time on each device.
4. **CAPTCHA protection: leave it off for now.** Supabase recommends it with anonymous sign-ins, but once on, *every* sign-in without a CAPTCHA token fails, and the game does not send one. If fake accounts appear, add
   Cloudflare Turnstile to `signedIn()` in `supabase.ts` first. Until then the nightly job removes identities that never made a profile after 7 days.
5. **Reports** are in the table `reports`. Look now and then; to remove a player, delete them under Authentication > Users.

**C. What the free plan holds** (from Supabase's documentation; check the current page before launch)

| Limit | What it means here |
|---|---|
| 200 connections at once | 200 people in rooms or relayed. Camp and friends need none |
| **100 messages a second, whole project** (sending and each delivery count) | A relayed room of four makes about 56, of two about 18. So **one relayed room of four, or five of two, at the same moment**. Direct rooms make almost none |
| 2 million messages a month | About 75 relayed eight-minute runs of four, or 230 of two; direct runs cost a few dozen each |
| 5 GB of traffic a month | About 7,000 player-hours in camp with friends on (estimate) |
| 50,000 monthly players, 500 MB database | Far away |
| Paused after a week without use | Online play stops until someone presses "restore" in the dashboard |

**At the limit** Supabase refuses new connections or disconnects clients. The game says "the online service is busy"; direct runs that have begun carry on; relayed players freeze and,
if it lasts, their run ends with what they earned. The Pro plan ($25 a month) allows 10,000 connections and 2,500 messages a second. TURN removes the tightest limit for less.

**D. To check live, once the address can be reached** (everything here has only met a faithful fake)

1. `signInAnonymously` works, and the session survives a restart of the app.
2. `save_profile`, then `social_sync`, from two browsers: request, accept, presence, invite, ask to join, block, `delete_me`.
3. The two policies on `realtime.messages` were accepted when applied, and a private channel `coop:XXXXXX` reaches `SUBSCRIBED`; `lobby:x` does not.
4. Presence: the guest sees `{ r: 'host' }` within 4 s of subscribing; the host sees the guest; closing a tab removes it.
5. Two devices join by code and `party.stats.route` becomes `direct`.
6. Relay: the same with `iceServers: []` and phones on different mobile networks (or WebRTC blocked): `relay`, no `tenant_events` errors in the Realtime logs, 14 messages a second or fewer.
7. Turn Wi-Fi off and on in a run: the channel comes back and `rejoined` is shown.
8. **Database > Advisors** shows no security warning.

## 6. Integration, module by module

### State of things

The simulation half is done and lives in `src/coop/` (session, teammates' signs), `src/creatures/mirror.ts` (creatures on a guest), `src/gameplay/party.ts` (stages, summit, packs) and `src/player/remoteHero.ts`. The menus are not.

- [x] `core`: `ctx.net`, `ctx.coop`, `flow.startCoopRun`, `flow.endCoopRun`, `flow.lastCoop`; no pause, hit-stop or slow motion in a shared run; everything loaded with `import()` only
- [x] `player`: teammates with their own climber, all animations, name and arrow above them
- [x] `gameplay`: down and helped up, stages, summit, all down, packs and health by party size, flares, relics, stones for everyone near
- [x] `creatures`: targets among all heroes, stable ids, strikes, blows, boulders, boss; guests draw and simulate nothing
- [x] obstacles that move for everyone (rockfall, avalanche, covered crevasse) and the set pieces, by event
- [x] map: teammates; colour per slot in `SLOT_COLOURS` (`src/coop/types.ts`)
- [x] pings and emotes in the 3D scene and their buttons
- [x] `ui`: every screen in the table below (`src/ui/party/`), the display in a run, and the party's tally in the results
- [x] `audio`: joining, leaving, ready, countdown, ping, down, helped up (`src/audio/sfxParty.ts`). Teammates' steps and blows are heard
- [x] `meta`: `coop:party` and `coop:revivedTeammate` are sent, so the achievements for climbing with friends can be reached
- [ ] coming back after the game was closed (`net.rejoin()`): built, offered as a notice in the menus, not yet tried in a browser
- [ ] the dog runs only with the host and guests do not see it. Thin ice, icicles, planks, spikes and rivers are each player's own, and so is the falling bridge

**Without menus**, in two windows *side by side* of one browser (a window in the background gets no frames and stands still):

```
?coop=host&room=TEST01            &party=3 waits for three players, &autostart=route1&seed=7 choose the run
?coop=join&room=TEST01
```

Both words are needed, the room must be six capitals or digits, and nothing in the game links there. Nothing leaves the computer.

**What the menus have to call.** The run starts and ends by itself: as soon as a party says `loading`, the game builds the mountain, and when it ends the results appear.

```ts
const net = await ctx.openNet();                     // loads the network code; the same object every time
const party = await net.host({ mode: 'online', name, climber, routeId: 'route1' });   // or net.join(code, { ... })
party.onChange((state) => drawLobby(state.members, state.secondsLeft));
party.setReady(true);                                // guests
party.setRoute('route2', {});                        // host
party.start();                                       // host: countdown, then the run begins on every device
// after the results
ctx.flow.retry();                                    // host: everyone back to the lobby. Guest: back to camp, still in the party
party.leave();                                       // or this, to part
// for the wheel of pings and emotes, during a run
ctx.coop?.party.send('emote', { kind: 'wave' });     // others see it; `CoopSession.ping()` also marks the place for oneself
```

While a run goes on `ctx.coop` is set: `ctx.coop.heroes` (name, colour, position, down), `ctx.coop.party.heroes` (health, warmth, `reviveProgress`), `ctx.coop.party.ownRevive`. If the HUD draws the names itself, set `Signs.names = false`.

What follows is the plan this was built from. It still describes the rules.

### First: load it only when needed

The network code is about 30 KB (compressed), so load it when the player first opens Play with friends, follows an invite link, or has an identity already:

```ts
const { createNet } = await import('./net');
const net = createNet({ storage: localStorage, dev: import.meta.env.DEV });
```

Types cost nothing: `import type { PartyApi } from './net'`. From then on `ctx.net` is a `NetApi`; before that and when alone, `ctx.net?.party` is undefined or null, and **every module must behave exactly as today**.

Three questions decide every branch:

```ts
const party = ctx.net?.party ?? null;
const coop  = party !== null && party.state.phase !== 'lobby';
const host  = !coop || party.state.isHost;   // "I run the mountain". True when alone.
```

### `core` (contract, flow, main loop)

- `GameContext` gets `net: NetApi | null`. `Flow` gets `startCoopRun(party)`.
- **Loop:** call `net.update(dt)` once per frame in *every* state (camp, menus, results), **before** gameplay. Use the real time step, not one slowed by hit-stop.
- **Start.** On `party.onChange` with `phase === 'loading'` and a new `runId`: build with `createRunPlan(setup.routeId, { daily: setup.daily, seed: setup.seed })`, call `party.loaded(layoutHash(parts))`, and hold input until
  `phase === 'run'` and `party.state.secondsLeft === 0`.
- **`layoutHash` parts:** for each stage the kinds and counts of hazards, set pieces and guardians, e.g. `['s0', 'rockfall', 'crevasse', ...]`. *No positions*: different browsers may differ in the last digit. *No items*: they depend on the player's own journal.
- **No pausing.** Menus open over a running game; set `busy: true` in the hero sample. The app in the background: guests simply go silent, and may return within 30 s.
- **No hit-stop or slow motion** that changes the simulation step (`time.scale`) in co-op. Camera effects are fine.
- **Death:** `player:died` must not start the run-over sequence. See `gameplay`.
- **End:** `party.onResult(result)` ends the run on every device, the host's included: `finalizeRun(result.end === 'summit' ? 'summit' : ...)`, results screen, then the ad policy as today. If `onClosed` follows (the host is gone), return to camp after the results.
  For `end === 'hostLost'` the distance and stage in the result are 0: use the game's own.
- **Invite links:** at start read `readInvite(location.href)`; if there is a code, ask for a name if needed and open the lobby. Clean the address with `history.replaceState`.
- **Coming back:** at start, if `net.rejoinable`, offer "Rejoin your friends (23 s)" and call `net.rejoin()`. The party arrives in phase `run`: build the mountain, call `loaded`, then spawn beside the nearest standing teammate.
  Kept events arrive with `replay: true`: apply the state (stage, weather, collapsed bridge), skip the show.

### `world`

- Nothing to send. **Must stay independent of quality tier, screen and frame rate** wherever a position is decided.
- Weather: guests do not choose it; they apply `weather` events (`setWeather(kind, intensity)`, starting at `time`).
- Terrain streaming follows the own hero. The *host* also needs ground heights around distant teammates (creatures fight there): `heightAt`, `resolveCollision` and `waterDepthAt` must work anywhere in the corridor, not only in loaded chunks.

### `player`

- Each frame fill one reused `HeroSample` and call `party.sendHero(sample)`. Raise `stateSeq` whenever a one-shot animation starts again.
- **Remote heroes:** `createRemoteHero(climber): { group, update(dt, view: HeroView), dispose() }`, using the *same climber rigs* and the same animation blending as the own hero, driven by `state`, `stateSeq`, velocity and `facing` instead of input. The existing `createRig()` has too few animations for this.
  Restart a one-shot when `stateSeq` *changes* (it wraps at 16). Plant the feet with the local `heightAt` when `grounded` and within 0.5 m. `down`: the fallen pose. `busy`: idle. `!fresh`: fade to half.
- `party.heroes` holds only the others, in slot order, already smoothed. The objects are reused: do not keep them.
- No collision between heroes. A spawn point per slot: 1.2 m apart, side by side.
- New state "down": cannot move or strike; ends with the `revived` event. The camera may watch a teammate.
- The dog follows the host's hero on every device: on guests its target is `party.heroes` slot 0.

### `gameplay`

| Subject | Host (and alone) | Guest |
|---|---|---|
| Spawner | Runs. Its "front" is the furthest standing hero. Pack size `packSize(n, partySize)`; health x `partyScale(partySize)` | Off |
| Own vitals, items, tools, stones | Own | Own |
| Stage | First hero over the line: `sendHost('stage', { index, time })` | Applies `stage`; the restore at a checkpoint is for everyone |
| Shrine guard, boss, summit | Decides. Summit: all standing heroes near the shrine, or 10 s after the first: `endRun('summit', facts)` | Waits for `onResult` |
| Set pieces | Triggers, with the furthest hero: `sendHost('setPiece', { index, kind, time, x, z })` | Starts the same one at `time`; `setPieceEnded` ends it |
| Obstacles | Each game runs all of them, see below | same |

- **Strikes.** The hero's own game decides what the axe touched, against the creatures *as drawn*. Alone and as host: `damageInArc` as today. As guest: a new query `creatures.idsInArc(...)`, then `party.send('strike', { targets, damage, dir })`, with sound and
  sparks at once. The host answers with `creatureHit`. Do not lower health on the guest.
- **`strike` on the host:** apply `damage` to each id in `targets` with `by = event.from` as the credit. The session has already dropped impossible targets (more than 9 m away) and capped the damage at 160: raise `STRIKE_MAX` in `party.ts` if an upgraded axe can do more.
- **Being hurt.** Each game judges only its own hero, dodges included. Nobody can say "you were hit".
- **Down instead of dead.** At zero health in co-op: `run.down`, sample `down: true`, `party.send('downed', { cause })` once, no `player:died`. On the `revived` event for the own slot: vitals to `COOP.revivedHealth` and `COOP.revivedWarmth`, `COOP.revivedShield` seconds of safety. Turn the
  one-time self-revive and its ad off.
- **All down:** the host sees `party.allDown === true` and calls `party.endRun('allDown', { elapsed, distance, stageReached })`.
- **Obstacles.** `hazardId` = index in `HazardField.list` (the order comes from the seed). Whoever sets one off sends `hazard` with `party.time`; everyone who receives it starts the same obstacle, fast-forwarded by `party.time - time`. If it is already running, ignore it. Obstacles that aim at the
  hero (rockfall) must aim at the event's `x, z`, and draw random numbers from a generator seeded with `(seed, hazardId)` at that moment, not from one that has been counting frames.
- **Set pieces** the same way: a generator per `(seed, index)`; the avalanche starts from the event's `z`, not from the own hero's.
- **Items** are per player. `pickup` is sent only for a relic (it wakes the guardians: the host calls `relicTaken(x, z)`) and for rare finds worth showing. Item indices are *not* equal between players (journal pages differ): never send one.
- **Flares:** `send('flare', { x, z })`; the host calls `creatures.scare`. The lantern is in the hero sample; the host must use every hero's lantern.
- **Kills.** Stones for a kill go to *everyone* within 40 m of `creatureDied`. Combos and kill counts to `by`.
- `run.stones`, score and `bankRun` stay as they are, per player.

### `creatures`

The largest piece of work.

- **Ids:** `CreatureSystem.clear()` sets `nextId` back to 1. In a run, ids must **never be used again**, not even after `clear()`. They must stay below 65,536.
- **Many heroes (host).** `CreatureHost.heroPosition`, `heroVelocity`, `heroSprinting`, `heroInvulnerable` and `heroDown` become a list, `heroes: HeroTarget[]` with a `slot`; alone it has one entry. Build it from the own hero and `party.latestHero(slot)`. Each creature has a `target` slot: the nearest standing hero, kept for at least 4 s,
  switched when struck by another. The limit on simultaneous attackers applies per target.
- **Publishing (host):** `party.publish(system.live)` every frame. `Creature` already fits `CreatureSource`; add `target`. If creatures get new states or attacks, add them to the *end* of `CREATURE_STATES` or `ATTACKS` in `src/net/protocol.ts`.
- **Events (host):** `emit('spawned')` to `creatureSpawned`; `hit` to `creatureHit`; `died` to `creatureDied`; removal without death to `creatureGone`. At the moment a blow lands (`strike()`): `creatureStrike` with `party.time`. A boulder thrown: `projectile`. Boss moments: `cinematic`.
- **Guests simulate nothing.** Each frame, match the views to `party.creatures` by id: create a model for a new one, remove it when it is gone. Position and state are given; take `y` from the local ground plus `lift`. On `creatureDied`, take over the model and play the death locally: it is no longer in the list.
- **Judging a blow (every device):** on `creatureStrike`, run the same reach test as `strike()` with the event's position and aim against the *own* hero only, then `gameplay.damagePlayer`. The host does this for its own hero directly.
- **Boulders:** all fly the same curve from `from` to `to` over `span` seconds, starting at `time`; each device judges its own hero. They need no `movers`. Those are for things that roll freely, if any appear.
- Drive wind-up warnings from the view's `state`, `stateTime` and `stateSpan`.

### `ui`

**Built.** `gate.ts` is the only part that is always loaded: the two entries (title screen, and beside "Set out" at camp) and the
mount points. The first tap loads `index.ts` (what is going on, what a button does), `panel.ts` (name, three ways, lobby, QR),
`hud.ts`, `tally.ts`, `trouble.ts` (each failure with its message and ways on), `strings.ts` and `party.css`. A device that already
has an identity loads them at the start, so that invitations arrive. Closing the lobby keeps the party: the camp's button then shows
"2 / 4". Inside another page's frame there is no camera and no share sheet; paste and copy work.
Check with `node scripts/party-test.mjs` (live service, cleans up after itself) and `node tests/ui/party.mjs` (pictures of everything).

What was asked for. All words come from `NetErrorCode`, `PartyNotice`, `PingKind` and so on; add strings in English and Hindi for each.

| Screen | Needs |
|---|---|
| **Party panel in camp** (new tab "Together") | Name field (`checkName`); three buttons: *Friends*, *Room code*, *Same place (no internet)*. Greyed out by `net.can` |
| **Friends list** | `social.state`; own code with `showCode` and a copy button; add by code; presence dot; Invite, Ask to join, Remove, Block, Report. Call `social.watch(true)` while it is open. "Delete my online identity" (`deleteAccount`) |
| **Requests and invitations** | `social.onRequest`, `social.onMail`: a toast with Accept and Decline and the time left. `mail.asked`: join at once. *Never over a run in progress*: keep them for camp |
| **Room code** | Large code; Share (`navigator.share` with `inviteLink(code)`; also a `https://wa.me/?text=` link); "Joining..." can take 5 s and more |
| **QR** | `createLocalInvite()`, `drawQr(canvas, invite.text)`, then `scanQr(video, t => t.includes('SHK1')).found` and `invite.accept(text)`; guest: scan, `joinLocal(text)`, `drawQr(canvas, answer)`, await `party`. Always offer "copy" and "paste" as well. The screen must stay on |
| **Lobby** | `party.state.members`: climber, name, ready, host. Host: route, remove, Start. Countdown from `secondsLeft`. Say: "Keep the game open: if the host leaves it, the run stops for everyone" |
| **HUD** | Teammate health and warmth at the edge; name and arrow over each (from `party.heroes`); a small signal picture from `stats.route` and `stats.rtt`; "Waiting for the host..." on `hostSilent` |
| **Helping up** | On the fallen: a ring with `reviveProgress`; on oneself: `party.ownRevive` and "Hold on, stay near Binod" |
| **Pings and emotes** | One button, held for a wheel of twelve. `party.send('ping', { kind, x, z })`: a marker for 6 s |
| **Results** | `result.members`: kills, helped up, falls. Each player's own rewards as today. Host: "Again" (`backToLobby`) |

Show other players' names with `textContent`, never as HTML. They have been filtered, but that is not a reason to trust them.

### `audio`

New sounds: friend joined, countdown, ping, emote, teammate down, helping up, invitation. Teammates' strikes and steps come from their `HeroView` (`stateSeq`), placed in space, about 6 dB quieter than one's own. Creature sounds on guests follow the views and `creatureStrike`.

### `monetization` and Android

- See section 7 for when ads may appear.
- Manifest, only if QR scanning ships: `<uses-permission android:name="android.permission.CAMERA" />` and `<uses-feature android:name="android.hardware.camera.any" android:required="false" />`. Without the second line, Play hides the game from devices without a camera.
- Links that open the app: the app answers to `shikhar://join?code=CODE` (second `<intent-filter>`). The `https` link still opens the web version, which offers "Open in the app" in Android browsers, by an `intent://` address that leads back to the same page where the app is missing; never in a frame. `src/ui/party/applink.ts` hears the links through `@capacitor/app` and keeps one that arrives during a run until the title or camp, where it is offered. Opening the `https` link in the app directly needs verified App Links, see `docs/RELEASE_CHECKLIST.md`.
- Keep the screen on in lobby, QR screen and run.

### Suggested order

1. `core` and a bare lobby in `ui` with mode `dev` (two tabs of one browser); both heroes visible (`player`). *First moment of joy.*
2. `creatures` on the host with several heroes, views on guests; strikes and blows.
3. Down and helping up, stages, end and results.
4. Obstacles and set pieces by event.
5. Friends, QR, polish.

## 7. Ads, purchases, privacy

**Ads.** Only at the end of a run, after `onResult`, by the same policy as today. Never in lobby, countdown or run. No revive ad in co-op. An ad is full-screen and stops the game: the host's lobby falls silent for its length, so show the ad *before* "Again" can be pressed, and let guests see "Binod is still looking at the results" (not ready).
**Purchases.** Per player. "Remove ads" removes that player's ads only; nobody else's.

**The privacy policy** (`docs/PRIVACY_POLICY.md`, and the short text in Settings) says:

- Playing together is optional. It creates an anonymous identity (a random number) on the developer's Supabase project in Mumbai, India.
- Stored there: the name the player typed, friend code, friends, blocks, reports, invitations (two minutes), when last seen, and party size. Not: e-mail, phone, contacts, location, messages.
- Supabase, as processor, also sees and logs the internet address and the browser's description when a player signs in or connects.
- **Friends in a direct connection learn each other's internet address.** A STUN server of Cloudflare or Google sees it too. Nothing in the relay is stored.
- The camera, if used, only reads the QR code. No picture leaves the phone.
- Deleting: in the game ("Delete my multiplayer data" in Settings), at once. Otherwise after 365 days without use.

**Play Console, Data safety:** declare *Name* and *User IDs* (collected, optional, app functionality, encrypted in transit, can be deleted), and *Other actions / app interactions* for presence. Data is shared with other players at the user's own action. Because identities can be created in the app, Google asks for deletion **in the app and through a web
address**: the web version deletes only the identity of that browser, so the policy also offers an e-mail with the friend code.
**Content rating:** answer "users can interact" with yes (names, pings; no chat). User-generated content rules ask for a way to report and to block: both exist for friends and requests. A stranger in a room can only be removed by the host; they have no identity there that could be reported.
**Permissions:** `INTERNET` is there. `CAMERA` only with QR.

## 8. What is proven

| Test | Shows |
|---|---|
| `npm test` (`tests/net/`, 119 tests) | Encoding and 40,000 hostile inputs; lobby, helping, smoothing; whole runs with 2 and 4 players at 0, 80 and 250 ms with jitter, 5% loss and doubled packets; dropping, rejoining, restarts, the host's loss; relay limits; friends |
| `node scripts/net-test.mjs` | Two real browser pages over real WebRTC, by room code and by the two local texts (`--slow`: the answer is scanned 40 s later). No special browser flags |
| the same with `--no-network` | A real browser without any network address: falls back to the relay; local mode says why it cannot work |
| `node scripts/coop-test.mjs` (`--players 4` measures traffic and cost) | The whole game in two or four pages: same mountain and creatures, blows, kills, falling and helping up, rockfall, stampede, yeti, all down, summit, back to the lobby |
| `node scripts/invite-test.mjs` | Invitation links without the service: who is offered the app, the address behind the button, and, with a stand-in for Android, links that start the app, arrive in a run or are wrong |
| `node scripts/party-test.mjs` | The same through the menus only, in two separate browsers on the **live** service: name, room code, link, a run with its results, friends, invitation, request to join, the two local texts; then both players delete themselves and the service is asked whether anyone remains. With `room --relay` the direct way is blocked and the whole run goes through the live relay |
| `tests/coop/` | The same rules with two games and the loopback transport, without pictures |
| `bash supabase/tests/run.sh` | The database rules: 49 checks as strangers, friends and blocked players |

The third needs Linux and root: `unshare -n sh -c '<bring up lo>; node scripts/net-test.mjs --no-network'`.

**Not proven:** anything on real phones or real mobile networks; how often Indian carriers allow a direct connection; every "unsure" in the local table; scanning with a real camera in the WebView; the relay on a real network;
that Android WebView, Chrome, Firefox and Safari build the same mountain from the same seed (the hash will tell).
