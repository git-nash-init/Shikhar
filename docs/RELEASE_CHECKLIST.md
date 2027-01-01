# Release checklist for the owner

These are the steps only you can do. Do them in this order. Details are in
`docs/ANDROID_RELEASE.md` ("the guide" below).

## 1. AdMob app and ad units (guide section 1)

- [ ] Sign in to AdMob with the Google account you want to receive ad earnings.
- [ ] Add the app "Shikhar" for Android and note the **App ID** (with `~`).
- [ ] Create one **Interstitial** unit (after a run ends) and one **Rewarded** unit (the optional
      "revive once" ad). Note both **ad unit ids** (with `/`).
- [ ] Publish the consent message under **Privacy & messaging** and complete the payment profile.
- [ ] Set the **maximum ad content rating** to **T** in the AdMob app settings.

## 2. Three GitHub variables (guide section 1)

- [ ] In GitHub, **Settings → Secrets and variables → Actions → Variables**, create
      `ADMOB_APP_ID`, `VITE_ADMOB_INTERSTITIAL_ID` and `VITE_ADMOB_REWARDED_ID`. A wrongly shaped
      id makes the build fail.

## 3. Upload key and four GitHub secrets (guide section 2)

- [ ] Create the upload key with `keytool`.
- [ ] Store the key file and passwords in two safe places outside this repository. Losing the key
      blocks updates until Google resets it.
- [ ] Add the secrets `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`
      and `ANDROID_KEY_PASSWORD`.

## 4. Build and download (guide section 3)

- [ ] In **Actions**, run the **Android** workflow. When it is green, download and unzip
      `shikhar-debug-apk`, `shikhar-release-aab` and `shikhar-release-mapping`.

## 5. Try the debug APK on a phone (guide section 4)

Use a real Android phone. This build shows test ads only, and the purchase does not work yet.

- [ ] **Touch controls.** The left joystick, right-thumb look, attack, dodge, jump, sprint and tool
      buttons all respond and are easy to press. **Left-handed layout** works.
- [ ] **Frame rate and heat.** Play for 15 minutes. The game stays smooth, the phone does not become
      too hot to hold, and battery use is reasonable.
- [ ] **Offline play.** In airplane mode the game starts and plays a run, without ads.
- [ ] **Hindi.** Check menus, camp characters, journal and tips for text that is cut off, missing,
      or shows raw keys such as `tip.3`.

## 6. Create the Play Console app and upload to Internal testing (guide section 5)

- [ ] Create the app **Shikhar: Himalayan Expedition**, type Game, Free, language English (United
      States).
- [ ] Confirm your developer account is verified and complete the payments profile.
- [ ] Upload the signed AAB to **Testing → Internal testing** (accept **Play App Signing** if
      asked) and add your email as a tester.

## 7. Create the one-time product (guide section 5)

- [ ] **Monetise → Products → In-app products**: product ID `remove_ads` (exactly), price
      **Rs 500**. Activate it.

## 8. Licence testers and install (guide sections 5 and 6)

- [ ] Add the testers' Google accounts under **Settings → License testing**.
- [ ] **Before opening the game**, register your phone as a test device in AdMob. This build has
      your live ads. Never tap an ad without a "Test" label.
- [ ] Uninstall the debug APK, then install the game from the internal testing link.

## 9. Test ads and purchase (guide section 6)

- [ ] **Ads timing.** No ad at launch, on menus, on pause, when you leave the app, during a run,
      when you abandon a run, or after tapping Retry.
- [ ] **Ad after a run.** A full-screen ad appears only after a run ends (you died or reached the
      pass), before the results. Not in the first two runs, and at least three minutes apart.
- [ ] **Revive ad.** When you fall, revive is offered only as your choice. The run continues only
      after the rewarded ad is finished.
- [ ] **Privacy options.** Open **Settings → Purchases and privacy → Privacy options**. Where Google
      requires a consent form (for example Europe), the form opens. Elsewhere, including India, the
      game shows "No ad privacy choices are needed where you are." Both are correct.
- [ ] **Purchase.** As a licence tester, buy "Remove ads". Ads stop, and revive works without an ad.
- [ ] **Restore.** Uninstall, reinstall from the testing link and open the game online (or tap
      **Restore purchase**). Ads stay removed. Game progress starts fresh; this is expected.

Write down any problem with the phone model and Android version.

## 10. Play Console forms (guide section 7)

- [ ] **App content → Ads**: **Yes, the app contains ads**.
- [ ] **Advertising ID**: yes, for advertising, analytics and fraud prevention.
- [ ] **Data safety**: give the answers in guide section 7. Collects and shares data: yes. Encrypted
      in transit: yes.

| Data type | Collected and shared | Purposes |
|---|---|---|
| Approximate location (from IP address) | yes | advertising, analytics, fraud prevention |
| App interactions | yes | advertising, analytics, fraud prevention |
| Crash logs and diagnostics | yes | analytics, fraud prevention |
| Device or other IDs (advertising ID, app set ID) | yes | advertising, analytics, fraud prevention |
| Name (the name typed for playing with friends) | collected, not shared; optional | app functionality |
| User IDs (random identity, friend code) | collected, not shared; optional | app functionality |
| Other actions (friends, presence, reports, invitations) | collected, not shared; optional | app functionality |

- [ ] **Data deletion**: in the app under Settings; as web address give the privacy policy.
- [ ] **Content rating**: "users can interact" is yes (names and ready-made signs, no chat).

- [ ] Check Google's current "Data safety" guidance for the Mobile Ads SDK and Play Billing before
      you submit.
- [ ] **Content rating**: answer the questionnaire honestly. The game has fantasy-style peril and
      creature attacks, but no blood or gore and no violence against people.
- [ ] **Target audience**: **13 and over**, not a children's audience. Do not opt in to the
      Families programme. Check that AdMob's maximum ad content rating is **T** (step 1).

## 11. Host the privacy policy

- [ ] In `docs/PRIVACY_POLICY.md`, replace `[CONTACT EMAIL]` and `[DATE]` and delete the note at
      the top.
- [ ] Publish it at a public web address that opens without a login.
- [ ] Paste that address into **App content → Privacy policy**.

## 12. Store listing

- [ ] Copy the name, descriptions and tags from `docs/STORE_LISTING.md`, English and Hindi. Use
      "What's new" as the release notes.
- [ ] Add the icon, screenshots and feature graphic.

## 13. Release (guide section 8)

- [ ] Invite two or three friends to Internal testing. Ask them to register their phones as test
      devices, or never to tap ads.
- [ ] Run the **Closed testing** that Play Console requires of your account.
- [ ] Release to **Production**. Play offers staged rollout for updates only, so watch crashes, ANRs
      and reviews closely after the first release.
- [ ] For each later update, start a **staged rollout** at 5 per cent, then 20, 50 and 100 per cent
      while the crash rate stays low. Halt it if a serious problem appears.

## Afterwards

- [ ] Optional: let invitation links open the app directly, without the "Open in the app" button.
      Put a file `.well-known/assetlinks.json` at the root of `https://git-nash-init.github.io`
      (the repository `git-nash-init.github.io`, not this one) with the package name
      `com.gitnashinit.shikhar` and the SHA-256 fingerprint of the release key. With Play App
      Signing that is the **app signing key** shown in Play Console, not your upload key. Then have
      an `https` intent filter with `android:autoVerify="true"` for `/Shikhar/` added to the app.
- [ ] Keep the upload key and passwords safe. Keep AdMob and Play Console access for yourself.
- [ ] Check AdMob reports once a week for invalid traffic warnings.
