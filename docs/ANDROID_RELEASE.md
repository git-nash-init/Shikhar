# Releasing Shikhar on Android

Written for the owner. No Android experience is assumed: the app is built by GitHub, and you only
copy a few ids and passwords into the right places. `docs/RELEASE_CHECKLIST.md` puts the steps in
order. Menu names in Google's and GitHub's websites
change from time to time; if one differs, look for the closest match.

App package name (never change it after the first upload): `com.gitnashinit.shikhar`

## What you need

| Account | Cost | Used for |
|---|---|---|
| Google Play Console | one-time fee | publishing the app and the Rs 500 purchase |
| AdMob (admob.google.com) | free | ads and ad earnings |
| This GitHub repository | free | building the APK and AAB |

## Never tap your own live ads

**Never tap, or ask friends and family to tap, real ads in your own app.** Google treats it as
invalid traffic and can suspend your AdMob account and keep the earnings.

The debug APK from GitHub **always** shows Google's test ads, even after you set your real ids.
Test ads are safe to tap. Only the release bundle (AAB) carries your real ad ids, so you first see
live ads in the build installed from Play's internal testing link. **Register your phone as a test
device in AdMob before you open that build** (see section 6).

## 1. Create the AdMob app and the two ad units

1. Sign in at admob.google.com, then **Apps → Add app → Android**. Say it is not yet listed on a
   store (link it to the store listing after publishing). Name it Shikhar.
2. Copy the **App ID**. It contains a `~`, like `ca-app-pub-1111111111111111~2222222222`.
3. In the app, **Ad units → Add ad unit → Interstitial**. Name it "Run over". Copy its id (it
   contains a `/`).
4. Add a second unit of type **Rewarded** (not "Rewarded interstitial"), named "Revive". Reward
   amount 1, item "revive". Copy its id.
5. **Privacy & messaging**: create and publish the **European regulations (GDPR)** message for
   Shikhar, and the US states message if you want it. The app shows it automatically where the law
   requires it. Without a published message, players in Europe may get no ads.
6. Set the **maximum ad content rating** to **T** (Teen) in Shikhar's app settings in AdMob (or
   under **Blocking controls**). The game is for ages 13 and over and already asks Google for ads
   rated no higher than Teen; this makes the console agree with the app.
7. Complete the payment profile so you can be paid.

Where each id goes, in GitHub under **Settings → Secrets and variables → Actions → Variables →
New repository variable**:

| Variable name | Value |
|---|---|
| `ADMOB_APP_ID` | the App ID (with `~`) |
| `VITE_ADMOB_INTERSTITIAL_ID` | the "Run over" ad unit id (with `/`) |
| `VITE_ADMOB_REWARDED_ID` | the "Revive" ad unit id (with `/`) |

Set all three or none. None means test ads (the build warns that they earn nothing); only some
of them makes the build fail on purpose.

The build also fails if an id has the wrong shape:

- `ADMOB_APP_ID`: `ca-app-pub-` + 16 digits + `~` + 10 digits.
- Each ad unit id: `ca-app-pub-` + 16 digits + `/` + 10 digits.

The common mistake is pasting the app id (with `~`) where a unit id (with `/`) belongs.

Only if you build on your own computer instead: put the App ID in `android/gradle.properties`
(`ADMOB_APP_ID=`), and the two ad unit ids in a file named `.env.local` (copy `.env.example`).
A build on your own computer uses the ids in these files, so leave your real ids out unless you are
building the release.

After publishing, AdMob also asks for an **app-ads.txt** file on the developer website listed in
your Play store entry. Follow the instructions on the AdMob "app-ads.txt" tab.

## 2. Create an upload key and add the four GitHub secrets

The upload key proves that an update comes from you. Do this once, on your own computer.

1. Install a JDK (for example "Temurin 21" from adoptium.net); it includes `keytool`.
2. In a terminal:

   ```
   keytool -genkeypair -v -keystore shikhar-upload.jks -alias shikhar -keyalg RSA -keysize 2048 -validity 10000
   ```

   Choose a long password and answer the name questions. If it asks for a separate key password,
   press Enter to use the same one.
3. **Keep `shikhar-upload.jks` and the password somewhere safe and backed up. Never add the file to
   the repository.**
4. Turn the file into text:
   - Windows (PowerShell): `[Convert]::ToBase64String([IO.File]::ReadAllBytes("$PWD\shikhar-upload.jks")) | Set-Clipboard`
   - Mac: `base64 -i shikhar-upload.jks | pbcopy`
   - Linux: `base64 -w0 shikhar-upload.jks`
5. In GitHub, **Settings → Secrets and variables → Actions → Secrets → New repository secret**:

| Secret name | Value |
|---|---|
| `ANDROID_KEYSTORE_BASE64` | the long text from step 4 |
| `ANDROID_KEYSTORE_PASSWORD` | the password |
| `ANDROID_KEY_ALIAS` | `shikhar` |
| `ANDROID_KEY_PASSWORD` | the password (or the separate key password) |

For a signed build on your own computer, create `android/keystore.properties` (ignored by git):

```
storeFile=/full/path/to/shikhar-upload.jks
storePassword=...
keyAlias=shikhar
keyPassword=...
```

## 3. Download the APK and AAB

1. Open the repository's **Actions** tab, choose the **Android** workflow. It runs on every change
   to `main`; **Run workflow** starts it by hand. After you add or change a variable or secret,
   start a new run so the build picks it up.
2. Open the newest green run and scroll to **Artifacts**:
   - `shikhar-debug-apk`: for installing on your phone to try the game. It always has test ads.
   - `shikhar-release-aab`: the file you upload to Play. It has your real ad ids (if the three
     variables are set). It is only signed if the four secrets exist; Play refuses an unsigned one.
     A phone cannot install an `.aab` directly: install it through Play (section 5).
   - `shikhar-release-mapping`: upload in Play Console with the release so crash reports are
     readable.
3. Each download is a zip; unzip it first.

The version code is the workflow run number, so each new build is accepted by Play. To change the
version players see, edit `VERSION_NAME` in `android/gradle.properties`.

## 4. Install the debug APK on a phone

Android 8.0 or newer. This build shows test ads only. The purchase does not work until the app and
product exist in Play Console (section 5).

1. Copy the `.apk` to the phone (USB, Drive, or download it on the phone).
2. Tap it. Android asks you to allow "Install unknown apps" for the app you opened it with; allow it,
   install, then switch it off again if you like.
3. If it says the app cannot be installed, uninstall the older Shikhar first. Each GitHub build of
   the debug APK is signed with a different temporary key, so it cannot update the previous one.
   Uninstalling deletes the game's progress on that phone.

## 5. Play Console: the app, the first upload and the "Remove Ads" purchase (Rs 500)

1. In Play Console, **Create app**: name Shikhar: Himalayan Expedition, type **Game**, **Free**.
2. Set up a **payments profile** (Monetise → Set up), needed before anything can be sold.
3. Upload the signed AAB to **Testing → Internal testing**, accept **Play App Signing** if asked,
   and add your own email as a tester. Play only allows products once a build with billing has been
   uploaded.
4. **Monetise → Products → In-app products (one-time products) → Create**:
   - Product ID: `remove_ads` (exactly; it cannot be changed later)
   - Name: Remove Ads. Description: "No more full-screen ads. Revive without watching an ad."
   - Price: **INR 500**. Let Play convert the price for other countries, or set them yourself.
   - If asked for a purchase option, make it a single **Buy** option marked as backwards compatible.
   - **Activate** it. It must not be consumable; the app treats it as a permanent purchase.
5. **Settings → License testing**: add the Google accounts that will test. Their purchases are not
   charged.
6. Register your phone as an AdMob test device (section 6), then uninstall the debug APK and install
   the game from the internal testing link.

The app shows the price Play returns. "₹500" appears only when Play cannot be reached.

## 6. Testing before release

### Ads

- The debug APK always shows Google's **test ads** (labelled "Test Ad"). Safe to tap. So does the
  release bundle if no variables are set.
- The release bundle with your real ids shows live ads. Before you open it, register your phone:
  AdMob → **Settings → Test devices → Add test device**, using the phone's advertising ID (Android
  Settings → Google → Ads). Never tap an ad that does not show the "Test" label.
  Developers can instead put the hashed device id that the SDK prints in logcat into the
  `VITE_ADMOB_TEST_DEVICES` variable.
- What you should see:
  - no full-screen ad during the first 2 finished runs;
  - after that, at most one every 2 finished runs and at least 3 minutes apart, only after dying or
    reaching the pass, never after a run shorter than 30 seconds or one you quit;
  - never at launch, in menus, on pause or after tapping Retry;
  - "Revive" offers a video only when one has loaded; closing it early gives no revive;
  - with no internet the game plays normally, with no ads and no waiting.

### Purchase

Install from the internal testing link on a phone whose Play account is a licence tester.

1. Buy "Remove Ads" with the test card "always approves". Ads stop at once.
2. Reinstall the app and open it online: it should be recognised automatically. "Restore purchase"
   does the same by hand.
3. Refund it: Play Console → **Order management** → refund and remove access. Open the app online;
   ads come back.
4. Try "slow test card, approves after a few minutes": ads must stay until the payment completes.
5. Try "always declines" and pressing Back on the payment sheet: nothing changes.

## 7. Play Console forms

This section is the single source for the data answers; the checklist and the privacy policy follow
it. Google Play counts data collected by software built into an app as the app's own. The table is
based on Google's published disclosure for the Mobile Ads SDK. Before you submit, check Google's
current "Data safety" guidance for both the Mobile Ads SDK and Play Billing ("Google Play data
disclosure" in the AdMob Android documentation, and the Play Billing documentation), including
whether purchase history must be declared. You are responsible for the answers.

- **Contains ads:** Yes.
- **In-app purchases:** yes (created above).
- **Advertising ID:** yes, used for advertising, analytics and fraud prevention.
- **Target audience:** 13 and over (age groups 13-15, 16-17 and 18+). Do not include children; that
  brings the Families rules, which this setup is not configured for.
- **Data safety:** the app collects and shares data (through Google's SDKs), and collects data itself
  when a player uses "Play with friends". Data is encrypted in transit. Collection by the SDKs is
  required; collection for playing with friends is optional. Neither is only processed temporarily.
- **Account and data deletion:** playing with friends creates an anonymous identity, so answer that
  users can ask for deletion. In the app: **Settings > Delete my multiplayer data**, at once. Google
  also asks for a **web address**: give the address of the privacy policy, whose section "Playing with
  friends" says how to ask without the app. The same button in the web version deletes only the
  identity of that browser, not that of a phone. Answering such e-mails is your task.

| Data type | Collected and shared | Purposes |
|---|---|---|
| Approximate location (from IP address) | yes | advertising, analytics, fraud prevention |
| App interactions | yes | advertising, analytics, fraud prevention |
| Crash logs and diagnostics | yes | analytics, fraud prevention |
| Device or other IDs (advertising ID, app set ID) | yes | advertising, analytics, fraud prevention |
| Name (the name typed for playing with friends) | collected, not shared; optional | app functionality |
| User IDs (random identity, friend code) | collected, not shared; optional | app functionality |
| Other actions (friends, presence, reports, invitations) | collected, not shared; optional | app functionality |

  Payments are handled by Google Play; the app never sees card details.
- **Privacy policy:** required. Host the policy text on a public web page and give Play its address.
- **Permissions in the built app:** internet, network state, advertising ID, vibration, Play
  billing, camera, plus the ads-related permissions Google's SDK adds. The game asks the player only
  for the camera, and only when they tap "Scan" to read a friend's QR code. Pictures are read on the
  phone and never sent, so the camera is not a data type to declare. The camera is marked as not
  required, so that phones without one can install the game.
- **Content rating:** answer "users can interact" with yes: names are visible to others, and players
  send ready-made signs and greetings. There is no chat. Players can report and block friends and
  whoever sends them a request; a host can remove anyone from a party.
- **Sharing with other players:** a name, and in a direct connection the internet address, reach the
  other players of a party. Google does not count data sent at the user's own action as "shared".

**Backups.** Game progress is not backed up to a Google account and does not move to a new phone.
The Remove Ads purchase does come back through "Restore purchase", because Google Play remembers it.

## 8. Publishing

1. Fill in the store listing (text, icon, screenshots, feature graphic).
2. New personal developer accounts must run a **closed test** with a minimum number of testers for
   14 days before Play allows production; Play Console shows the exact requirement.
3. Upload the signed AAB to **Production**, attach the mapping file, and submit for review. Play
   offers staged rollout (a percentage of players) for updates, not for the very first release.

## For developers

- Node 24 is required by the Capacitor 9 command line; JDK 21; the Android SDK for Gradle.
- `npm run android:sync` builds the web app and copies it into `android/`.
  `npm run android:debug` and `npm run android:bundle` also run Gradle (macOS/Linux; on Windows run
  `gradlew.bat` in `android/`).
- Ad rules live in `src/monetization/adPolicy.ts`, ids in `src/monetization/config.ts`.
- The web demo (`npm run build`) has no ads and no store.
- Owner's preview build, for looking at the whole game on your own phone: ads removed, every climber
  and route open, 5,000 stones. It installs beside the normal app as "Shikhar Premium". Build it with
  `VITE_OWNER_PREVIEW=1 npm run android:sync`, then `./gradlew assembleDebug -POWNER_PREVIEW=1` in
  `android/`. It skips the Play purchase, so never share or upload it: the release build refuses to
  package it. Run `npm run android:sync` again without the variable before any other build.

## Web demo

The playable web version needs GitHub Pages switched on once:

1. In the repository, open **Settings → Pages → Build and deployment**.
2. Set **Source** to **GitHub Actions**.

After that the **Web demo** workflow publishes the game on every change to `main` at
`https://git-nash-init.github.io/Shikhar/`. To publish right away, run that workflow by
hand from the Actions tab. The web demo has no ads and no purchase.
