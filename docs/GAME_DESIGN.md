# Shikhar — game design brief

Working title **Shikhar** ("summit"). An original, offline, run-based 3D expedition game for Android
phones, played in landscape. Free with ads; a one-time purchase removes ads.

## Audience and constraints

- India first, then global. Sessions of 5-8 minutes. Must run at a steady 30 fps on a 4 GB phone.
- Fully offline. Small download: models, sound and music are generated in code; only the surface
  textures, skies and fonts are bundled files.
- Tone: awe and tension, not horror. No blood or gore. The valley and its people are fictional and
  treated with respect; no real religious figures, places or living traditions are depicted.

## The loop

Base camp -> choose a route -> cross 3-4 stages of 400 m each, climbing towards a high pass -> reach
the pass shrine (summit) or the run ends -> results -> spend stones on camp upgrades -> go again.
Every run is generated from a seed; one shared seed per day is the Daily Expedition.

Stage biomes:

| Biome | Look | Typical threats |
|---|---|---|
| valley | river, meadows, boulders, rope bridges, prayer flags | river current, wolves, yak stampede, rockfall |
| forest | pine and rhododendron, mist, shafts of light | wolves, bear, leopard ambush, rockfall |
| ruins | abandoned monastery walls, stairs, statues, chortens | stone guardians, spike traps, collapsing bridge |
| glacier | snow, blue ice, crevasses, seracs, the pass | crevasses, thin ice, icicles, avalanche, wraiths, crawlers, yeti |

The final stage of every route ends at the pass shrine; a yeti guards it as the route boss.

## The hero

Three meters: **health**, **warmth**, **stamina**.

- Health falls when a monster hits or an obstacle is touched. At zero the run ends.
- Warmth falls with cold, wind and wet; faster in a blizzard and on the glacier. At zero, health
  drains slowly. Campfires, tea and shrines restore it.
- Stamina is spent by sprinting, dodging, climbing and attacking; it returns when walking or still.

Moves: walk, sprint, jump, auto-vault low ledges, climb short walls, slide down steep slopes,
dodge roll (brief invulnerability), ice-axe strike.

Tools: flares (scare creatures away for a few seconds; bosses resist), tea flask (warmth and a
little health), lantern (holds wraiths back while lit; burns oil), rope (saves the hero from one
fatal fall per run).

Playable climbers (one perk each; numbers in `src/core/constants.ts`):

- **Tara** — mountaineer from the foothills, balanced. Free.
- **Dorje** — high-altitude guide; loses warmth more slowly.
- **Kabir** — naturalist and photographer; senses creatures from further away, tires less.
- **Meher** — expedition medic; all healing works better.

Camp characters: **Ama Pema** (camp keeper: gear upgrades, tea), **Lama Tenzin** (lore, journal,
relics), **Sheru** (a mountain dog; with training he joins runs and sniffs out items).

## Obstacles (cost health or stamina on contact)

crevasse, rockfall, avalanche, thin ice, falling icicles, collapsing rope bridge, spike trap,
river current. Each has a visible or audible warning at least 0.8 s before it can hurt.

## Monsters (attack the hero and reduce health)

| Creature | Where | Behaviour |
|---|---|---|
| Yeti | pass (boss) | slow, heavy swings and a ground slam, big damage, long wind-ups |
| Frost wraith | glacier, blizzards | fast, drifts and lunges, drains health and warmth; held back by the lantern |
| Stone guardian | ruins | a statue until a relic is taken or the hero comes close, then relentless and slow |
| Ice crawler | glacier crevasses | small, in packs of 3-5, weak alone |
| Snow leopard | forest, glacier | stalks unseen, pounces once, retreats and circles |
| Wolf | valley, forest | packs of 2-4, circle and take turns |
| Bear | forest | territorial; charges if the hero comes close, otherwise leaves them alone |
| Yak | valley | harmless until spooked, then a stampede crosses the trail |

Every attack has a readable wind-up (pose, sound, ground marker for area attacks) so hits feel
fair. Flares scare everything except bosses. Creatures and obstacles get denser with each stage
and each route.

## Rewards and progression

- **Stones**: the only currency, found on the trail and paid for distance and summits. Earned only
  by playing; nothing that affects play is sold.
- **Relics**: rare, score and unlock value; in the ruins, taking one wakes a guardian.
- **Journal pages**: story fragments of a lost expedition, scattered across the five routes.
- Camp upgrades (levels): warmer coat, stronger lungs, vitality, sharper axe, flare pouch, bigger
  flask, lantern oil, Sheru's training, lucky charm.
- Five routes, each unlocked by reaching the pass on the one before. More climbers cost stones.

## Controls

Landscape. Left thumb: floating joystick. Right thumb: drag to look. Buttons on the right: attack
(large), dodge, jump, sprint (hold or toggle); tool buttons with counts: flare, tea, lantern.
Pause top-right. Left-handed mirror in settings. Touch targets at least 48 dp. Haptics on hits.
A 60-second playable tutorial on the first run.

## Ads and the purchase (fixed rules)

- A full-screen ad may appear **only** after a run has finally ended (died or summited), before the
  results. Never at launch, in menus, on pause, on leaving the app, during a run, when a run is
  abandoned, or after tapping Retry. Not in the first 2 runs, at least 3 minutes apart, at most one
  every 2 runs. If none is loaded, nothing is shown and nothing waits.
- An optional rewarded ad: "Revive once" on the game-over screen. Always the player's choice.
- **Remove Ads** (one-time, Rs 500 set in Google Play): no full-screen ads, and the revive is
  granted without an ad. Restorable.
- The web demo has no ads and no store.

## The 12 realism layers

procedural noise, normal maps, roughness maps, ambient occlusion, HDRI sky, soft shadows, planar
reflection, subsurface scattering, particles, volumetric light, motion blur, colour grade. Each can
be switched on and off at runtime (`?layers=`), and the tiers Low / Medium / High decide which run.
