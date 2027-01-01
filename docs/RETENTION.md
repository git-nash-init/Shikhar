# Why play once more

The layer in `src/meta/` gives a run a score worth beating and a reason to start the next one. It is
pure logic: no DOM, no Three.js, no timers, no network, and no clock of its own. The caller passes play
time (`update(dt)`) and the device's local date (`'YYYY-MM-DD'`).

It is wired into the game by `src/meta/connect.ts` (`ctx.progress`). Part 1 is the design, part 2 the numbers,
part 3 the integration spec. What is still open is listed at the end of part 3. Every number lives in a data table next to its rules (`tables.ts`, `missions.ts`, `rank.ts`,
`streak.ts`, `achievements.ts`, `collections.ts`, `cosmetics.ts`).

# 1. Design

## Fairness rules

These are promises to the player. Where a test can hold them, one does (`tests/meta/`).

1. **Nothing is sold.** The layer knows nothing about purchases or ads.
2. **No loss by luck.** A chest always holds its floor; luck only adds. Wardrobe pieces come from thread in
   a fixed order, not from a draw. A relic is always a new one until the route's set is complete.
3. **Absence costs little.** Only the streak notices it. A rest day covers a missed day. Without one the
   streak resumes at half, and a year away costs the same as two days.
4. **Nothing earned is lost.** Finished missions that were not collected are paid when the day or week turns.
5. **Honest words.** "412 points from an A" is computed from the real numbers. If nothing was close, nothing is said.
6. **Co-op pays solo or better.** Same thresholds, plus 5% score per extra climber.
7. **No farming on the spot.** After a number of repeats in one stage, an action pays a quarter.

## Flow

A meter from 0 to 560. Its height sets the multiplier.

| Step | Name | Flow from | Falls per second when idle |
|---|---|---|---|
| ×1 | Warming up | 0 | 3 |
| ×2 | On the move | 60 | 4 |
| ×3 | Sure-footed | 150 | 5.5 |
| ×4 | In flow | 270 | 7.5 |
| ×5 | Summit fever | 420 | 10 |

- Flow holds for 5 seconds after the last scoring action, then falls. It falls half as fast while the hero keeps moving.
- **A hit** drops one step and lands in the middle of the lower one. Hits within 1.5 seconds count as one. It also
  breaks the chain. Cold, exhaustion and drowning are not hits.
- **Second chance.** Near misses charge it by 1, perfect dodges by 2. At 6 a token is banked (one at most). The next hit
  uses it, and flow and chain stay.
- **Chain.** Each stone adds a link. A chain lives 10 seconds after the last scoring action. Each link adds a
  point to every stone, up to +20.
- Going down sets flow to zero. After a revive it starts again; the score stays.

## Score

Points = value × multiplier. "Full" is how often per stage an action pays in full; after that it pays and feeds 25%.

| Action | Points | Flow | Full | Group |
|---|---|---|---|---|
| stone | 10 | 5 | 60 | finds |
| relic | 200 | 40 | 4 | finds |
| page | 150 | 30 | 2 | finds |
| nearMiss | 40 | 22 | 8 | nerve |
| perfectDodge | 60 | 34 | 8 | nerve |
| hazard | 45 | 18 | 9 | nerve |
| setPiece | 300 | 80 | 2 | nerve |
| kill_crawler | 30 | 14 | 12 | fight |
| kill_wolf | 50 | 20 | 12 | fight |
| kill_yak | 50 | 20 | 8 | fight |
| kill_wraith | 80 | 28 | 8 | fight |
| kill_leopard | 90 | 30 | 6 | fight |
| kill_bear | 110 | 34 | 4 | fight |
| kill_guardian | 110 | 34 | 6 | fight |
| kill_yeti | 150 | 40 | 3 | fight |
| boss | 500 | 100 | 1 | fight |
| stage | 150 | 25 | 1 | pace |
| cleanStage | 150 | 40 | 1 | pace |
| fastStage | 200 | 30 | 1 | pace |
| teamRevive | 250 | 70 | 4 | team |
| cairn | 150 | 40 | 1 | trail |

- `fastStage` pays up to its value: all of it at 45 seconds under par. Par in seconds: valley 120, forest 125, ruins 130,
  glacier 135, and 45 more for the stage with the boss. Slow players lose nothing.
- An obstacle counts as cleared when it has woken and 5 seconds pass without it hurting the hero.
- Outside the multiplier, at the end: 1 point per metre, 1000 × (1 + route difficulty) for the pass, 250 for no revive.

## Grades

| Route | C | B | A | S |
|---|---|---|---|---|
| route1 | 2,500 | 9,000 | 17,500 | 26,000 |
| route2 | 2,700 | 10,000 | 18,500 | 28,500 |
| route3 | 3,000 | 16,000 | 28,500 | 45,000 |
| route4 | 3,000 | 18,000 | 32,500 | 50,000 |
| route5 | 3,200 | 20,000 | 38,000 | 56,000 |

S also needs the pass. A run that was given up has no grade, no chest and no streak credit, but keeps its
experience and its mission progress.

## Medals

| Medal | For |
|---|---|
| cleanStage | a stage without a hit |
| untouched | the pass without a hit or a revive |
| flawlessBoss | the yeti beaten without a hit |
| swift | the pass in 75% of total par |
| pacifist | the pass with no kill but its keeper (it has to fall for the shrine to open) |
| allRelics | the pass with every relic of the route (needs `run:layout`) |
| unbroken | a chain of 25 stones |
| fever | 30 seconds at ×5 |
| closeShave | 12 near misses and perfect dodges |
| steadfast | at least two set pieces met, all untouched |

## Chest

The grade sets the tier (D cloth, C wood, B copper, A silver, S gold). Every three medals lift it by one.

| | cloth | wood | copper | silver | gold |
|---|---|---|---|---|---|
| Stones, floor | 5 | 8 | 12 | 18 | 28 |
| Thread (+1 per medal) | 1 | 2 | 3 | 4 | 6 |

Luck adds 0 to 50% to the stones, and each later route 15% to the floor. 45 threads weave the next of six wardrobe pieces.
After the sixth, a full spool pays 60 stones. There is no chest for less than 60 m: nothing can attack there.

## The first runs

| After run | Opens |
|---|---|
| 1 | daily missions |
| 2 | the wardrobe, with the marigold jacket |
| 3 | the Daily Expedition, weekly missions, and rank 2 if it was not reached already |

## Missions

**Daily:** one easy, one medium, one hard, for 15 / 25 / 40 stones. The date decides. Each level is a shuffled
deck of ten that is played through before anything returns. Missions that need the ruins are only offered once a route with
ruins is open; the player gets the next card instead. So everyone with the same routes open has the same three. One swap a day.

**Weekly:** five from a pool of 14, Monday to Sunday, for 20 stones each and 100 for all five.

Mission and streak rewards grow by 25% for every route opened after the first, because runs pay more there too.

## Streak

One finished run counts for its day. Rewards over seven days: 5, 8, 10, 12, 15, 20, 40, then again from the start. Every seventh
day earns a rest day (two at most).

| Clock | What happens |
|---|---|
| two runs either side of midnight | two days |
| back one or two days (a flight west) | ignored; the streak goes on from the next new day |
| back further (a wrong date put right) | the count continues from the true date; that day itself is not paid |
| far ahead | the same as an absence: once to half |
| back and forth | the last 60 paid dates are remembered; no date pays twice |

A player who only ever moves the clock forward can collect days early. Offline this cannot be told from real days.

## Rank

Experience is the score. Rank 2 takes 5,000; each rank takes 4,000 more than the one before. After rank 30 every
350,000 points are a star (60 stones). Gear discounts add up to 10%.

| Rank | Total score | Stones | Gear | Wardrobe |
|---|---|---|---|---|
| 2 | 5,000 | 10 |  | `emote.wave` |
| 3 | 14,000 | 10 |  | `pack.rust` |
| 4 | 27,000 | 10 |  | `jacket.glacier` |
| 5 | 44,000 | 10 | 2% | `title.pathfinder` |
| 6 | 65,000 | 10 |  | `hat.woolRed` |
| 7 | 90,000 | 10 |  | `trail.embers` |
| 8 | 119,000 | 10 |  | `pack.moss` |
| 9 | 152,000 | 10 |  | `jacket.rhododendron` |
| 10 | 189,000 | 10 | 2% | `emote.sit` |
| 11 | 230,000 | 10 |  | `hat.sky` |
| 12 | 275,000 | 40 |  | `title.ridgewalker` |
| 13 | 324,000 | 10 |  | `pack.indigo` |
| 14 | 377,000 | 10 |  | `jacket.pine` |
| 15 | 434,000 | 10 | 2% | `trail.petals` |
| 16 | 495,000 | 10 |  | `emote.dance` |
| 17 | 560,000 | 10 |  | `hat.striped` |
| 18 | 629,000 | 50 |  | `title.stormreader` |
| 19 | 702,000 | 10 |  | `pack.copper` |
| 20 | 779,000 | 10 | 2% | `jacket.night` |
| 21 | 860,000 | 100 |  |  |
| 22 | 945,000 | 10 |  | `trail.snowglow` |
| 23 | 1,034,000 | 10 |  | `hat.furTrim` |
| 24 | 1,127,000 | 10 |  | `emote.salute` |
| 25 | 1,224,000 | 10 | 2% | `title.highclimber` |
| 26 | 1,325,000 | 10 |  | `jacket.snow` |
| 27 | 1,430,000 | 120 |  |  |
| 28 | 1,539,000 | 10 |  | `hat.goldBand` |
| 29 | 1,652,000 | 150 |  |  |
| 30 | 1,769,000 | 200 |  | `trail.stardust`, `title.legend` |

## Achievements

Fourteen, in bronze, silver and gold (42 in all), for 15 / 35 / 80 stones. Six golds also give a title.

| Id | Category | Counts | Bronze | Silver | Gold |
|---|---|---|---|---|---|
| distance | exploration | metres | 5,000 | 50,000 | 200,000 |
| routes | exploration | routes climbed to the pass | 1 | 3 | 5 |
| kills | combat | creatures beaten | 25 | 250 | 1,000 |
| bosses | combat | yeti of the pass | 1 | 10 | 50 |
| dodges | combat | perfect dodges | 10 | 100 | 500 |
| hazards | survival | obstacles cleared | 25 | 250 | 1,000 |
| clean | survival | stages without a hit | 3 | 30 | 150 |
| setPieces | survival | set pieces untouched | 3 | 25 | 100 |
| relics | collection | different relics | 3 | 9 | 18 |
| pages | collection | journal pages | 3 | 9 | 15 |
| party | coop | runs with friends | 1 | 10 | 50 |
| revives | coop | friends revived | 1 | 10 | 50 |
| grades | mastery | runs graded A or S | 1 | 15 | 75 |
| chain | mastery | longest chain | 15 | 40 | 80 |

## Collections

The game only counts relics. Here they get names: a set for each route. The journal's three pages per route
form a chapter, and the bestiary is one set.

| Set | Items | Perk when complete |
|---|---|---|
| relics1 | yak bell, wooden flute, wool spindle | flow holds 1 second longer |
| relics2 | clay lamp, carved comb, stone seal | runs start at ×2 |
| relics3 | map case, ink pot, tin cup, bronze mirror | +5 health |
| relics4 | iron key, game piece, glass bead, door ring | 3% more stones |
| relics5 | old ice axe, broken compass, camera lens, signal mirror | runs start with a second chance |
| chapter1 | pages r1p1–r1p3 | +5 stamina |
| chapter2 | pages r2p1–r2p3 | 3% less cold |
| chapter3 | pages r3p1–r3p3 | healing 5% better |
| chapter4 | pages r4p1–r4p3 | +1 flare at the start |
| chapter5 | pages r5p1–r5p3 | +1 tea at the start |
| bestiary | all eight creatures met | chains last 2 seconds longer |

A spare relic is traded for 5 stones.

## Bests and the last fall

Per route: score, fastest time to the pass, furthest metres, deepest stage. For the day's expedition the same. A fall
beyond 60 m leaves a cairn on that route. Passing it pays 150 points and 5 stones and removes it.

## Wardrobe

Looks only. The two colours are main and second.

| Id | Colours | Look | From |
|---|---|---|---|
| `jacket.marigold` | #e8a020 #7a3b12 | Down jacket in marigold with brown shoulder panels | run 2 |
| `jacket.glacier` | #5fb6d9 #1f4e66 | Pale ice blue shell, dark blue zips | rank 4 |
| `jacket.rhododendron` | #c2315a #3a1622 | Deep pink of the spring forest, wine cuffs | rank 9 |
| `jacket.pine` | #2f5d46 #b9a26a | Dark pine green with straw stitching | rank 14 |
| `jacket.night` | #1e2a4a #d8dcf0 | Midnight blue with small pale flecks like stars | rank 20 |
| `jacket.snow` | #e9eef2 #d9482b | White shell with one red stripe down each sleeve | rank 26 |
| `jacket.walnut` | #6b4a2f #e8dcc0 | Brown wool coat with a cream fleece collar | thread, piece 2 |
| `jacket.aurora` | #3fd6a0 #5b3fa0 | Green fading to violet from chest to hem | star 1 |
| `pack.rust` | #a8512b #2b2b2b | Rust canvas, black straps | rank 3 |
| `pack.moss` | #6f7f3a #3a2f1e | Moss green canvas, leather straps | rank 8 |
| `pack.indigo` | #34408a #e8e2d0 | Indigo cloth with a cream lid | rank 13 |
| `pack.copper` | #b87333 #2f6f5f | Copper buckles on teal cloth | rank 19 |
| `pack.patchwork` | #d98b2b #7a3f8f | Squares of many old cloths, big stitches | thread, piece 1 |
| `pack.frost` | #cfe6f2 #4a6a80 | White pack rimed with frost at the edges | thread, piece 5 |
| `hat.woolRed` | #b3261e #f2e6d0 | Red knitted hat with a cream band | rank 6 |
| `hat.sky` | #6fa8dc #ffffff | Sky blue knitted hat, white pompom | rank 11 |
| `hat.striped` | #f2c14e #2f6f8f | Yellow and teal stripes, ear flaps | rank 17 |
| `hat.furTrim` | #4a3626 #d8cbb5 | Brown hat with a pale fleece brim | rank 23 |
| `hat.goldBand` | #23262e #e0b84c | Black hat with a thin gold band | rank 28 |
| `hat.tassel` | #7a3f8f #f2c14e | Purple hat with two golden tassels | thread, piece 4 |
| `trail.embers` | #ff8a3c #7a1f0a | A few warm embers rise from each footstep | rank 7 |
| `trail.petals` | #e86a92 #ffd6e2 | Pink petals drift behind while sprinting | rank 15 |
| `trail.snowglow` | #bfe8ff #5fb6d9 | Footprints glow pale blue and fade in two seconds | rank 22 |
| `trail.stardust` | #fff1b8 #b79bff | Fine golden dust with violet sparks | rank 30 |
| `trail.fireflies` | #d8f26a #3a5a1a | Three fireflies follow at shoulder height | thread, piece 3 |
| `emote.wave` |  | A big two-armed wave | rank 2 |
| `emote.sit` |  | Sits down on the pack and looks at the view | rank 10 |
| `emote.dance` |  | A short stamping dance to keep warm | rank 16 |
| `emote.salute` |  | Raises the ice axe to the peak | rank 24 |
| `emote.snowball` |  | Makes a snowball and lobs it (no effect on anything) | thread, piece 6 |
| `title.pathfinder` |  |  | rank 5 |
| `title.ridgewalker` |  |  | rank 12 |
| `title.stormreader` |  |  | rank 18 |
| `title.highclimber` |  |  | rank 25 |
| `title.legend` |  |  | rank 30 |
| `title.farwalker` |  |  | `distance.3` |
| `title.yetibane` |  |  | `bosses.3` |
| `title.untouchable` |  |  | `clean.3` |
| `title.archivist` |  |  | `pages.3` |
| `title.companion` |  |  | `revives.3` |
| `title.inflow` |  |  | `chain.3` |

# 2. Numbers

**How they were made.** Scripted climbers (`tests/meta/simulate.ts`) walk the real layouts from `src/gameplay/` on a flat
test world and send the game's own events. Damage, health, prices and stones are the game's; pace, aim and the chance to be
hit are assumptions. The flat world has no rivers, bridges or lakes. The comparisons (before and after, one route
against another) are more trustworthy than the absolute amounts. **Check both against real runs before release.**
`npx vitest run tests/meta --disable-console-intercept` prints everything again.

## Grades of scripted players (60 seeds each)

| Route | Player | Median score | Reaches the pass | D | C | B | A | S |
|---|---|---|---|---|---|---|---|---|
| route1 | new | 5,561 | 43% | 5% | 82% | 13% | | |
| | average | 15,432 | 98% | | | 75% | 25% | |
| | expert | 29,112 | 100% | | | | 15% | 85% |
| route2 | new | 5,911 | 33% | 8% | 75% | 17% | | |
| | average | 15,967 | 95% | | 2% | 77% | 22% | |
| | expert | 31,023 | 100% | | | | 17% | 83% |
| route3 | new | 6,060 | 17% | 20% | 72% | 8% | | |
| | average | 26,109 | 92% | 2% | 3% | 73% | 22% | |
| | expert | 49,477 | 100% | | | | 15% | 85% |
| route4 | new | 5,633 | 10% | 22% | 78% | | | |
| | average | 29,705 | 90% | | 8% | 72% | 20% | |
| | expert | 53,705 | 100% | | | | 17% | 83% |
| route5 | new | 5,672 | 3% | 22% | 77% | 2% | | |
| | average | 35,065 | 92% | | 5% | 62% | 33% | |
| | expert | 60,239 | 100% | | | | 17% | 83% |

On routes 2 to 5 the "new" player has beginner's hands but gear that fits the route.

## Thirty days

Both players start new and improve with practice. They buy the cheapest upgrade as soon as they can.

| | Casual, 2 runs a day | Keen, 8 runs a day |
|---|---|---|
| Stones per run, before this layer | 569 | 706 |
| Stones per run, with it | 587 + 138 = 725 | 728 + 97 = 825 |
| Added by this layer | +23% | +13% |
| Day 1, trail + this layer | 256 + 64 | 1,610 + 282 |
| Day 7 | 698 + 161 | 4,832 + 671 |
| Day 15 | 1,588 + 159 | 6,642 + 902 |
| Day 30 | 1,700 + 416 | 6,340 + 817 |
| All gear and climbers bought, before → with it | day 16 → day 14 | day 5 → day 5 |
| Rank on day 7 / 14 / 30 | 7 / 13 / 26 | 20 / 30 / 30 and 20 stars |
| Stones left over on day 30 | 31,180 | 185,792 |

Where this layer's stones came from over the 30 days:

| | chest | missions | weekly | streak | achievements | ranks | spare relics |
|---|---|---|---|---|---|---|---|
| Casual | 1,795 | 3,173 | 1,145 | 861 | 725 | 410 | 145 |
| Keen | 11,971 | 4,129 | 1,735 | 893 | 1,480 | 2,090 | 1,100 |

First day of each unlock:

| | Casual | Keen |
|---|---|---|
| Missions, first jacket | 1 | 1 |
| Daily Expedition, weekly missions | 2 | 1 |
| Pass of route 1 / 2 / 3 / 4 / 5 | 2 / 2 / 5 / 8 / 10 | 1 / 2 / 2 / 3 / 3 |
| Dorje / Kabir / Meher | 5 / 9 / 12 | 2 / 3 / 4 |
| Rank 10 / 20 / 30 | 10 / 22 / after day 30 | 4 / 7 / 11 |
| First and sixth woven piece | 10 / 27 | 3 / 9 |
| First A / first S | 16 / after day 30 | 8 / 15 |
| First gold title | after day 30 | 10 |

## What this says about prices

The first prices (gear 10,435 stones in all, climbers 2,100) were gone in two weeks for a casual player and in five
days for a keen one. Prices are now higher: `COST_GROWTH` 2.1 instead of 1.6 (gear 21,655 in all; the first level of
each upgrade costs what it did) and climbers at 2.5 times the cost (1,000 / 1,750 / 2,500). In the simulation everything
is bought on day 21 (casual) and day 7 (keen); `tests/meta/economy.test.ts` keeps both inside bounds.

Still open: a lasting use for stones. Higher prices alone do not help keen players, who have far more than they can
spend after the first weeks. Something bought again and again, for looks only, would.

# 3. Integration spec

## 3.1 Create and feed

`src/gameplay/meta.ts` also exports a `createMeta`, so import this one under another name.

```ts
import { META_EVENTS, createMeta as createProgress, localDay, metaStrings, type MetaEvents } from './meta';

ctx.i18n.register('en', metaStrings.en);
ctx.i18n.register('hi', metaStrings.hi);
const progress = createProgress(ctx.save, localDay(new Date()));

for (const name of META_EVENTS) {
  ctx.events.on(name as keyof GameEvents, (p) => progress.onEvent(name, p as MetaEvents[typeof name]));
}
let report: RunReport | null = null;
ctx.events.on('run:ended', ({ result }) => { report = progress.endRun(result, localDay(new Date())); });
// In the loop, next to gameplay.update, and only while flow.state === 'run':
progress.update(playDt);
```

- `playDt` is the slowed play time that gameplay gets. Do not call `update` while paused.
- `endRun` pays its stones into `save.data.stones` at once. A second call for the same run returns the same report and pays nothing.
- `run:ended` fires before the full-screen ad and before `runOver:phase` `results`, so the report is ready in time.
- After `claim`, `reroll` and `equip`, emit `meta:changed` so that the stone counter redraws.
- `tests/meta/wiring.test.ts` runs this wiring on the real gameplay module.

## 3.2 Events

Already emitted, used as they are:

| Event | Feeds |
|---|---|
| `run:started` | starts the scorer |
| `run:stageEntered`, `checkpoint:reached`, `run:summit` | stages, par, clean stages |
| `player:damaged` | hits |
| `player:died`, `run:revived` | flow to zero and on again |
| `player:step` | slower decay while moving |
| `creature:died` | kills |
| `thrill:nearMiss` | a creature as source is a perfect dodge, anything else a near miss |
| `thrill:cinematic` (`bossIntro`, `bossDown`) | the boss, and whether it was flawless |
| `setPiece:started`, `setPiece:ended` | set pieces |
| `hazard:triggered` | an obstacle woke; without a hit for 5 seconds it counts as cleared |
| `item:collected`, `item:used` | stones, relics, pages, tea, flares |

To be added to `GameEvents` and emitted. Until then the feature stays quiet and nothing breaks:

| Event | Payload | Who and when | Without it |
|---|---|---|---|
| `run:layout` | `{ relics: number }` | gameplay, in `startRun` right after `run:started`: relics in `layout.items` | no "all relics" medal |
| `hazard:cleared` | `{ kind: HazardKind; untouched: boolean }` | gameplay, once per obstacle, when the hero is past it | the 5-second guess is used. It also credits an obstacle the player woke and walked away from |
| `cairn:passed` | `{}` | gameplay, when `p.z` passes `lastFall(routeId).z` | no cairn bonus |
| `coop:party` | `{ players: number }` | co-op, after `run:started` and when someone joins; counts this player | the run counts as solo |
| `coop:revivedTeammate` | `{}` | co-op, only on the device of the player who helped | no revive points |

## 3.3 Perks

`progress.perks()` at the start of a run. Flow and chain perks are applied inside the layer. Gameplay applies the rest:

| Field | Where |
|---|---|
| `maxHealth`, `maxStamina` | add to `v.maxHealth`, `v.maxStamina` in `startRun` |
| `coldLoss`, `healing` | percent: multiply cold loss by `1 - coldLoss / 100`, healing by `1 + healing / 100` |
| `startFlare`, `startTea` | add to `effects.flares`, `effects.teas` and to their caps |
| `stoneBonus` | percent: multiply `effects.stoneBonus` by `1 + stoneBonus / 100` |
| `gearDiscount` | percent, in `listUpgrades` and `buyUpgrade`: `Math.round(cost * (1 - d / 100) / 5) * 5`. Show the old price struck through |

## 3.4 One score, not two

`RunResult.score` comes from `computeScore` and is on another scale. Show only `report.score` on the results, and
`camp().bests[routeId].score` on the route cards and for the daily. Do not show `result.isBest`; use `report.bests`. The chain
and points in `thrill.ts` then have no reader; its slow motion and stamina rewards stay.

## 3.5 Texts

Texts arrive as `Line` (`{ key, params }`), sometimes one inside another. Use `sayLine(line, i18n.t, formatNumber)`, with
`t` bound to the i18n object. Wardrobe names are `meta.cos.<id>`, relics `meta.relic.<id>`, and where a piece comes from
`meta.from.<by>`.

## 3.6 HUD

Read `progress.hud` every frame. It is always the same object, so keep the reference.

- **Meter:** a thin arc or bar filled with `stepFill`, near the score. It is the only thing that moves all the time.
- **Badge:** `×{multiplier}` with `stepKey` under it for 1.5 seconds after a change. One colour per step, warmer going up.
- **Score:** small, beside the badge.
- **Chain:** `chain` from 3 links on, with a ring that empties as `chainLeft` falls.
- **Token:** a small pip that fills with `tokenFill` and glows when `token` is 1.
- **Pops:** remember the last `seq` shown; each frame show those between it and `popCount`. Slots are
  `pops[(seq - 1) % pops.length]`. If more than 12 came at once, start from `popCount - 11`. Copy what is needed, because slots are reused.
  - Actions: `+{points}` and the text of `key`. Join stones that follow within half a second into one rising number. At most three on screen.
  - `stepUp`, `stepDown`, `saved` and `tokenReady` carry no points; they drive the badge, the sounds and the token.
- Hide everything while a cinematic plays. In the tutorial show nothing until its last step.
- With "Reduce motion" on: no shaking or scaling, only fades.

## 3.7 Results, step by step

The whole sequence takes about 6 seconds. A tap skips to the end. "Set out again" and "Back to camp" can be pressed from the first moment.

| Step | Time | Shows | From |
|---|---|---|---|
| 1 | 0.0 s | headline, route, climb bar (as today) | `result` |
| 2 | 0.4 s | breakdown rows, one after another, while the score counts up; "{n} of it from flow" | `breakdown`, `score`, `flowBonus` |
| 3 | 1.6 s | the grade stamps down; under it the next threshold, or `meta.grade.sNeedsPass` | `grade`, `nextGradeAt` |
| 4 | 2.2 s | medals, 0.15 s apart; a tap explains one | `medals` |
| 5 | 2.8 s | new bests | `bests` |
| 6 | 3.2 s | the chest. It opens by itself; cards in `order`, each held for `hold` seconds | `chest.cards` |
| 7 | 4.5 s | the experience bar runs from `before` to `after`; for each rank-up it stops and shows the reward | `xp`, `rankUps` |
| 8 | 5.2 s | only what moved: missions (`before` → `progress`), streak cell, new relics, sets, achievements | `missions`, `weekly`, `streak`, `relics`, `collectionsDone`, `achievements` |
| 9 | 5.8 s | what opened (first runs), then up to three near-miss lines right above "Set out again" | `unlocks`, `nearMisses` |

Leave out steps with nothing to show. A run that was given up has `grade: null` and goes back to camp without this screen. For the stones tile
show `result.stones + report.stones.total`, with the parts on tap.

## 3.8 Camp

`progress.camp(localDay(new Date()))` when the camp opens, after each action, and when the app returns to the front. Not every frame: it builds new
lists. A new "Goals" tab carries `waiting` as its badge.

- **Missions:** three cards with bar and stones; `claim(claimId)` when `done && !claimed`; the swap button while `canReroll`. Below, the weekly five,
  their bonus (`claim('weekly:set')`) and `daysLeft`. If `autoPaid > 0`, a toast with `meta.missions.autoPaid`.
- **Streak:** the seven `cells`, `rest` as small tents, and `meta.streak.today` while `playedToday` is false. No countdown and no warning in red.
  If `atRisk`, say calmly from which day it goes on (`next`).
- **Rank:** the bar `into` / `need` and the next reward, always visible in the camp header. A tap opens the track of 30.
- **Achievements:** by category, unfinished with the fullest bar first. For each family show the tier in progress.
- **Collections:** relic sets here; chapters and the bestiary as a ribbon with the perk inside the existing journal views.
- **Wardrobe:** in the climbers tab, on the live figure. Locked pieces show how to earn them.
- **Closed features:** `opensIn` says after how many runs. Show the Daily Expedition as "opens in {n}" until `features.daily`.

`claim('all')` collects everything at once.

## 3.9 Sounds and effects

| Moment | Sound | Effect | Haptic |
|---|---|---|---|
| `stepUp` | one note, higher for each step | badge grows for 0.2 s; at ×5 a warm glow at the edges while it lasts | light |
| `stepDown` | soft low note, never harsh | badge shrinks | none |
| `tokenReady` / `saved` | glass chime / the same, deeper | token glows / bursts around the badge | light / medium |
| stone in a chain | `pickup`, a little higher per link, up to one octave | rising number | none |
| perfect dodge, set piece | as today | pop only | as today |
| grade | stamp; a bell more for A and S | short shake of the card | medium |
| medal | short metal tap | glint | light |
| chest | latch, cloth or wood by tier; a note per card, brighter with rarity | light from inside in the tier's colour | medium |
| rank-up | three rising notes | reward card turns over | medium |
| collect | `uiBuy` | stones fly to the counter | light |

Sounds are generated in code like the others. None may cover a warning of danger: keep them at least 6 dB under `growl` and `rockfall`.

## 3.10 Wardrobe on the climbers

`camp().equipped` maps a slot to an id; `wardrobe[].def` has the colours. Each climber wears it in their own cut. One set for all four.

| Slot | How |
|---|---|
| jacket | in `humanModel.ts` use the first colour for `pal.jacket` and the second for yoke, cuffs and collar when the figure is built. Add the id to the key in `modelCache.ts`, and to the portrait cache |
| pack | recolour the pack: first colour body, second lid and straps |
| hat | replaces the climber's own hat. Same ring builder, on the head bone (`B.head`). Hair under a hat stays as today |
| trail | particles from `player:step`, at most 12 alive on low quality, none with "Reduce motion". Must not look like a warning marker |
| emote | a pose clip of 1.5 to 3 seconds, at camp, at the shrine and in co-op. Any input ends it. It gives no protection |
| title | text under the name in the results, at camp and over a friend in co-op |

## 3.11 Co-op

- Every device runs its own layer for its own player. Nothing of it has to be sent, except what friends see: `equipped`, title and rank.
- `player:*`, `thrill:nearMiss` and `item:used` only from the own hero. Getting this wrong would break flow for hits on friends.
- `creature:died` counts only when `by` is this player's slot (`src/meta/connect.ts`); alone there is no `by` and every kill counts.
- `bossDown`, `setPiece:*` and `checkpoint:reached` reach everyone who is in the stage, in full. No splitting and no last-hit rule.
- `item:collected`: a stone or relic picked up by one counts for all. That keeps co-op from paying less.
- When the own hero goes down, `player:downed` is emitted and treated like `player:died` by the layer; when a friend helps them up, `run:revived`. Flow restarts from zero, and that run cannot earn "untouched".
- `coop:party` keeps the largest number seen, so a lost connection takes nothing away.

## 3.12 The save

One slot, `modules.meta`, version 1. `repairState` accepts any value and never throws. For a new version raise `META_VERSION` and add one step
to `MIGRATIONS`. Players from before this layer get names for their relics, credit for distance, kills and summits, and all features open. After
`save.reset()` the layer starts again by itself.

# 4. Open choices

- **What stones are for in the long run.** See "What this says about prices".
- **Two kinds of day.** The Daily Expedition changes at midnight UTC (05:30 in India); missions and streak change at local midnight. For
  one "new day", let `getDaily` use `localDay`. Friends in other time zones then have different expeditions for some hours.
- **The daily opens after three runs.** Today it is open from the start.
- **Hiding the wardrobe's emotes** until co-op is out: alone they are only seen at camp.

## 3.13 Still open

- Gestures play at camp when they are put on. The dance (two rounds of 3.6 s) and the snowball (4.5 s, longer
  than the 3 s above) are in `src/player/gestures.ts`; the camera steps back for both, and for sitting down, so that
  head and boots are seen. With "Reduce motion" it cuts instead of moving, the dance does not turn round and the ball leaves no puff.
  The ball is one mesh of 80 triangles, in the camp from the start, so no shader compiles at the first throw.
  Playing together, teammates see both: they are the seventh and eighth emote (`src/net/protocol.ts`), offered in the
  signal tray only to a player who has earned them, and played by the sender's own climber and by the teammate's figure
  (`Showing` in `src/player/gestures.ts`: it waits 0.8 s for the body to stand still, plays once, and ends when the body
  does anything else). Each teammate's figure and the own hero get their snowball while the run loads. Checked by
  `node scripts/gesture-test.mjs` with two pages. A future gesture without
  movement goes into `NO_MOVE` in `src/ui/wardrobe.ts`, which says so and does not let it be worn.
- A hat replaces the climber's own headwear; hair on top is left out under it.
- Gestures during a run. What friends see of each other (clothes, title, rank) is not sent yet; `coop:party` and
  `coop:revivedTeammate` are, by `src/ui/party/`.
