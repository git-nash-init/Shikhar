# Release checklist for the owner

This list is for you, the owner. It covers the steps only you can do: creating accounts, filling
in forms, choosing prices and testing on a real phone. The technical build steps (Capacitor, Gradle,
signing the app bundle) are in `docs/ANDROID_RELEASE.md`, written by the team. Follow that file
when you reach the build step below. Do the steps in this order.

## 1. Create the AdMob app and ad units

- [ ] Sign in to AdMob with the Google account you want to receive ad earnings.
- [ ] Add the app "Shikhar" for Android. Note the **AdMob app ID**. The team puts it in the build.
- [ ] Create the ad units: one **Interstitial** unit (full-screen, shown only after a run ends) and
      one **Rewarded** unit (the optional "revive once" ad). Note both **ad unit IDs**.
- [ ] Give the team the three IDs. Do not paste them into public places.

## 2. Create the Play Console app

- [ ] In Google Play Console, create a new app. Name it **Shikhar: Himalayan Expedition**.
      Language: English (United States), with Hindi added later as a store listing.
- [ ] Confirm the developer account is verified and the payments profile is complete, so you can
      sell the one-time product.
- [ ] Copy the title, short description, full description, "What's new" and tags from
      `docs/STORE_LISTING.md`. Use the English and the Hindi blocks.

## 3. Create the one-time product

- [ ] Open **Monetize > Products > In-app products** and create a one-time product.
- [ ] Product ID: `remove_ads` (exactly this, it is in the code).
- [ ] Price: **Rs 500** (India). Let Google set the other countries' prices, or set them yourself.
- [ ] Activate the product.

## 4. Fill in the Data safety form

- [ ] Declare that the app **collects** device or other identifiers, and that they are used for
      **advertising**. This covers the advertising ID and device identifiers collected by the Google
      Mobile Ads SDK.
- [ ] Declare approximate location (derived from IP address) and app interaction data as collected by
      the ads SDK, for advertising.
- [ ] Answer the sharing question as the form asks, using Google's own disclosures for the Mobile
      Ads SDK. The game itself does not sell or share personal data for any other purpose.
- [ ] Answer the encryption and deletion questions carefully. The game keeps its progress only on
      the device, and uninstalling the app removes it.
- [ ] Check the answers against `docs/PRIVACY_POLICY.md`. The two must say the same thing.

## 5. Ads declaration

- [ ] In **App content > Ads**, answer **Yes: the app contains ads**.

## 6. Content rating and target audience

- [ ] Complete the content rating questionnaire. The game has fantasy-style peril and creature
      attacks, but no blood or gore and no real-world violence against people. Answer honestly.
- [ ] Set the **target audience** to **13 and over**. The game is not directed at children.
- [ ] Do not opt in to the "Designed for Families" programme.

## 7. Host the privacy policy

- [ ] Open `docs/PRIVACY_POLICY.md`. Replace `[CONTACT EMAIL]` and `[DATE]`, and delete the note
      at the top.
- [ ] Publish it at a public web address that opens without a login.
- [ ] Paste that address into **App content > Privacy policy**.

## 8. Create the upload key

- [ ] Create the upload key with Android's keystore tool, as explained in `docs/ANDROID_RELEASE.md`.
- [ ] Store the key file and its passwords in two safe places that are not this repository (for
      example a password manager and an encrypted drive). Losing the key blocks future updates.
- [ ] Enrol in **Play App Signing** when Play Console asks. Google then holds the signing key.

## 9. Build and test on a real phone

Build the release bundle as described in `docs/ANDROID_RELEASE.md`, then install it on at least one
real Android phone (not an emulator). Check each item:

- [ ] **Touch controls.** The left joystick, the right-thumb look, attack, dodge, jump, sprint and the
      tool buttons all respond. Every button is easy to press. Left-handed mirror works.
- [ ] **Frame rate and heat.** Play a full run for 15 minutes. The game stays smooth, the phone does
      not become too hot to hold, and battery use is reasonable.
- [ ] **Ads timing.** No ad appears at launch, on the menus, on pause, when you leave the app, during a
      run, when you abandon a run, or after tapping Retry.
- [ ] **Ad after a run.** A full-screen ad appears only after a run ends (you died or reached the
      pass), before the results. Not in the first two runs, and at least three minutes apart.
- [ ] **Revive ad.** On the game-over screen, the revive button appears only as your choice. Tapping
      it shows a rewarded ad, and the run continues only after the ad is finished.
- [ ] **Purchase.** Add a licence tester account in Play Console, then buy "Remove ads" with it. Ads
      stop, and the revive works without an ad.
- [ ] **Restore.** Uninstall the app, reinstall it, and tap Restore purchase. Ads stay removed.
- [ ] **Offline play.** Turn on airplane mode. The game starts and plays a run. Ads are simply not
      shown.
- [ ] **Hindi.** Switch the language to Hindi. Check the menus, camp characters, journal and tips for
      text that is cut off, missing, or shows raw keys such as `tip.3`.
- [ ] **Privacy options.** Open Settings > Privacy options and check that the consent form opens.

Write down any problem you see, and send it to the team with the phone model and Android version.

## 10. Staged rollout

- [ ] Upload the release bundle to the **Internal testing** track first. Invite yourself and two or
      three friends to test.
- [ ] Move to **Closed testing** once the internal build passes section 9.
- [ ] For the production release, start a **staged rollout** at 5 per cent. Watch crashes, ANRs and
      reviews in Play Console for two to three days.
- [ ] Increase the rollout (for example to 20, then 50, then 100 per cent) only when the crash rate
      stays low. Halt the rollout in Play Console if a serious problem appears.

## Afterwards

- [ ] Keep the upload key and passwords safe. Keep AdMob and Play Console access for yourself.
- [ ] Check AdMob reports once a week for invalid traffic warnings.
