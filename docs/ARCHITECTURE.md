# Architecture and working rules

TypeScript + Three.js + Vite; wrapped with Capacitor for Android. One page, one canvas (`#game`),
one DOM overlay (`#ui`).

## Modules and ownership

Each folder has exactly one owner. Owners change only their own folder.

| Folder | Factory | Contract | Owns |
|---|---|---|---|
| `src/core/` | — | — | **Frozen.** Contracts, flow, input, save, i18n, noise, constants |
| `src/render/` | `createRender(ctx, canvas)` | `RenderApi` | Renderer, sky, light, shadows, materials, water, particles, post effects, quality tiers |
| `src/world/` | `createWorld(ctx)` | `WorldApi` | Terrain, biomes, scenery, features, collision, weather, time of day |
| `src/player/` | `createPlayer(ctx)` | `PlayerApi` | Hero movement, camera, character rigs and animation (hero, camp characters, dog) |
| `src/gameplay/` | `createGameplay(ctx)` | `GameplayApi` | Run plan, vitals, obstacles, items, tools, spawn director, score, upgrades, unlocks |
| `src/creatures/` | `createCreatures(ctx)` | `CreaturesApi` | Monster models, animation, behaviour, attacks |
| `src/ui/` | `createUi(ctx, root)` | `UiApi` | Menus, camp panels, HUD, touch controls, results, settings, tutorial, UI strings |
| `src/audio/` | `createAudio(ctx)` | `AudioApi` | Generated sound effects, ambience, music |
| `src/monetization/` | `createMonetization(ctx)` | `MonetizationApi` | Ad policy, AdMob, Play Billing, consent; also `android/` and `.github/workflows/` |
| `src/content/` | `createContent(ctx)` | `ContentApi` | Story and names in English and Hindi; also `docs/` store and policy texts |

All contracts are in `src/core/types.ts`. Read it first. `src/main.ts` wires the modules and runs
the loop; `src/core/flow.ts` is the state machine. Both are frozen.

## Rules

1. **Do not edit `src/core/`, `src/main.ts`, `index.html`, `src/style.css`, `package.json`,
   `tsconfig.json`, `vite.config.ts` or another owner's folder.** If the contract lacks something,
   work around it inside your folder and list the gap in your final report. (Exception: the
   monetization owner may add Capacitor dependencies to `package.json`.)
2. Keep your factory's name and signature and implement the whole interface.
3. Factories must not touch other modules. Use `ctx.<module>` from `init()` onwards.
4. Other modules in your working copy are placeholders. Code against the **contract**, not against
   what a placeholder happens to do, and expect the real ones to be richer and stricter.
5. Talk across modules through the contract and through events (`ctx.events`, see `GameEvents`).
   Emit the events your module is responsible for; other modules rely on them:
   - gameplay: `run:started`, `run:stageEntered`, `checkpoint:reached`, `run:summit`, `run:revived`,
     `run:ended`, `player:damaged`, `player:healed`, `player:died`, `hazard:triggered`,
     `item:collected`, `item:used`, `meta:changed`
   - player: `player:attack`, `player:step`, `player:jump`, `player:land`, `player:dodge`. The
     player module itself listens to `player:damaged` / `player:died` to play its animations.
   - creatures: `creature:spawned`, `creature:alert`, `creature:attack`, `creature:hit`,
     `creature:died`. Creatures hurt the hero only through `ctx.gameplay.damagePlayer(...)`.
   - world: `weather:changed`, and calls `ctx.render.setEnvironment(...)` when light or weather moves.
   - ui: `settings:changed` after writing `ctx.save.data.settings`.
6. Input goes through `ctx.input` only (see `src/core/input.ts` for who consumes which action).
7. Text shown to players goes through `ctx.i18n.t(key)`. Register your own strings in English and
   Hindi with `ctx.i18n.register(...)`. Key prefixes: `ui.*` (ui), `char.*`, `npc.*`, `route.*`,
   `creature.*`, `journal.*`, `tip.*`, `biome.*`, `cause.*` (content: one per DamageSource),
   `upgrade.*`, `tool.*`, `item.*`, `hazard.*` (gameplay).
8. Determinism: anything generated for a run comes from `Rng`/`Noise2D` seeded from `plan.seed`.
   Never `Math.random()` for layout. Same seed, same run.
9. Models, animation, sound and music are generated in code. The only bundled files are the scanned
   surface textures and skies in `public/assets/` (Poly Haven, CC0; see `docs/ASSETS.md`) and the two
   fonts in `public/fonts/` (SIL OFL). Code-generated textures stay as the instant fallback. No
   network requests at runtime, with one exception: playing with friends (`src/net/`, loaded only when the
   player opens it) talks to the game's Supabase project and to the other players. A solo game stays offline. No new npm dependencies without a strong reason (list them).
10. Clean up: `clear()`/`dispose()` must remove objects and dispose geometries, materials and
    textures you created. A run is rebuilt many times per session; leaks will crash phones.

## Performance budget (phones, not desktops)

Limits per tier are in `PERF_BUDGET` (`src/core/constants.ts`): draw calls, triangles, textures and
maximum pixel ratio. They are for the whole frame, so each module gets a share:

| Module | Draw calls (low / medium / high) | Triangles (low / medium / high) |
|---|---|---|
| world (terrain, scenery, water meshes) | 60 / 90 / 130 | 100k / 200k / 340k |
| render extras (sky, particles, post passes) | 15 / 25 / 45 | 5k / 15k / 30k |
| player + camp rigs | 15 / 20 / 25 | 12k / 25k / 40k |
| creatures (all visible) | 20 / 30 / 45 | 25k / 50k / 90k |
| gameplay (obstacles, items, markers) | 20 / 35 / 55 | 18k / 30k / 50k |

- Use `InstancedMesh` and merged geometry for anything repeated. Share materials.
- No allocations in per-frame code: reuse vectors, pool objects, avoid closures and array
  spreading in `update`.
- Generated textures: at most 512 px on low, 1024 px on medium/high; build them once.
- Shaders must compile on WebGL2 / GLSL ES 3.00 with `mediump`-safe maths; avoid loops with
  dynamic bounds and more than ~8 texture samples per fragment on low.
- Read `ctx.render.tier` and `ctx.render.isLayerEnabled(layer)` rather than assuming High.

## Checking your work

```
npm run typecheck                 # whole project must pass
npm test                          # Vitest; put tests in tests/<module>/*.test.ts
node scripts/shot.mjs --query "autostart=route1&seed=7&mute=1" --wait 5000 --out shots/x.png
```

`scripts/shot.mjs` runs the game in headless Chromium as a phone (844x390) with a software
renderer, can hold keys, tap selectors and evaluate expressions (`window.__shikhar` is the game
context when a debug parameter is present). See the header of the script and
`src/core/debug.ts` for the address parameters. **Look at your screenshots** (open the PNG) before
calling something done. The software renderer is slow: keep waits short, run one browser at a
time, and do not judge frame rate from it; judge draw calls and triangles from
`ctx.render.getStats()`.

Keys on desktop: WASD move, Shift sprint, Space jump, J attack, K dodge, E interact, 1 flare,
2 tea, 3 lantern, Esc pause, drag to look.

## Finishing

Commit your work on your branch with a clear message. In your final report give: what you built,
how you verified it (commands and what the screenshots showed), anything unfinished or uncertain,
every contract gap or cross-module assumption, and any dependency you added.

## Quality, frame timing and the layers added in 0.3

- **Automatic quality.** `detectTier()` only picks a start: phones on low, desktops on medium. With the
  setting on Auto the renderer measures frames and adapts (`RenderApi.setAutoQuality`): expensive extras go
  first, then the tier, and the internal resolution last, and never below a per-tier floor in megapixels, so
  the picture stays sharp. What settled is remembered per device in the `render` save slot.
- **Frame timing.** `ctx.perf.sample` is always on (per-module milliseconds, long frames). The on-screen
  readout is in Settings, or `?perf=1`. `scripts/perf.mjs` measures main-thread cost with the CPU slowed.
- **Nothing is built during play.** Terrain for the whole run, creature bodies, hazards and set pieces are
  built behind the loading screen and every material is drawn once there, so no shader compiles mid-run.
  Check with `node scripts/playtest.mjs stutter`. A shader that fails to compile fails no test: look at a
  screenshot after every merge.
- **`src/coop/`** joins `src/net/` to the game and is reached only through `import()` (`ctx.openNet()`). In a shared run
  `ctx.coop` is set; alone it is null and **every module must then behave as if co-op did not exist**. The host decides about
  creatures, stages, set pieces and the end; each game looks after its own hero, and only it may take their health. Anything in
  a run that moves for everyone draws its chance from the seed at the moment it starts, never from a counter of frames. Use
  `onTheMountain(ctx)` (`src/core/shared.ts`) instead of `flow.state === 'run'`: the pause screen does not stop a shared run.
  Check with `node scripts/coop-test.mjs`.
- **`src/ui/party/`** is what the player sees of it. Only `gate.ts` belongs to the main bundle; everything else, `src/net/` included,
  is loaded at the first tap on "Play with friends". Other screens reach it through `kit.party`, which is null until then, and
  import from it with `import type` only. Check with `node scripts/party-test.mjs` and `node tests/ui/party.mjs`.
- **`src/meta/`** (flow and score, missions, streak, ranks, chests; see docs/RETENTION.md) reaches the game as
  `ctx.progress`, made once in `src/main.ts` by `connectProgress`. It listens to the event bus; screens read
  `progress.hud`, `progress.report` (the run that just ended) and `progress.camp(progress.today())`, and never
  its save slot. Its score is the only one a player sees; `RunResult.score` stays for old saves.
- **Wardrobe.** `src/player/outfit.ts` turns what is worn into colours for the sculptor. Everything kept per
  climber (sculpts, pictures, rigs) has the outfit in its key. Figures are dressed at camp and behind the
  loading screen, never during a run.
