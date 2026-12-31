# Shikhar

An original Himalayan expedition game for Android phones, played in landscape. Cross three or four
stages (valley, pine forest, old ruins, glacier), fight off or escape eight kinds of creature, get
past crevasses, rockfall, avalanches and collapsing bridges, and reach the shrine on the pass.
Five routes, four climbers, camp upgrades, a daily expedition and journal pages to find, in English
and Hindi. Built with TypeScript, Three.js and Capacitor. Models, animation, sound and music are generated in
code; surface textures and skies are CC0 scans from Poly Haven (see [assets](docs/ASSETS.md)).

The Android app is free with ads (only after a run has ended, plus an optional revive) and has a
one-time "Remove ads" purchase. The web build has no ads and no store.

## Run it

```
npm install
npm run dev              # play in a browser
npm run typecheck
npm test
npm run build            # web build in dist/
npm run android:debug    # debug APK; needs a JDK and the Android SDK
```

Desktop keys: WASD move, mouse drag look, Shift sprint, Space jump, J attack, K dodge, E interact,
1 flare, 2 tea, 3 lantern, Esc pause.

`node scripts/shot.mjs` opens the game as a phone in headless Chromium and saves a screenshot
(needs Playwright installed); the options are listed at the top of the script.

## The 12 realism layers

Procedural noise, normal maps, roughness maps, ambient occlusion, HDRI sky, soft shadows, planar
reflection, subsurface scattering, particles, volumetric light, motion blur and colour grade. Each
can be switched at run time (`?layers=none`, `?layers=hdriSky,softShadows`), and the Low, Medium
and High quality tiers decide which run. **[See each one before and after](docs/gallery/README.md).**

## Documents

- [Game design](docs/GAME_DESIGN.md)
- [Architecture and working rules](docs/ARCHITECTURE.md)
- [Releasing on Android](docs/ANDROID_RELEASE.md) and the [release checklist](docs/RELEASE_CHECKLIST.md)
- [Store listing](docs/STORE_LISTING.md)
- [Privacy policy](docs/PRIVACY_POLICY.md)
- [Bundled assets and their licences](docs/ASSETS.md)
