# Jobs for iPhone and iPad

Built 18 Dec 2026. The app is Jobs itself (https://xelyon.co.uk/jobs) plus three things only an app can do:

- **Notifications from Apple** when Jobs needs your yes or has finished something (the website's web-push doesn't work inside an app).
- **"Jobs" in the Share menu:** send photos, PDFs, Word or Excel files, a link or some text to Jobs. They appear in the chat's message box.
- **A Home Screen widget** (and a Lock Screen one): how many things are waiting for your yes, and the newest ones.

Plans and payments are hidden in the app, as in the Google Play app (Apple wants digital subscriptions bought through the App Store). People change plans on the website.

## How it's built
- `project.yml` is turned into `Jobs.xcodeproj` by XcodeGen. Nobody needs a Mac: `.github/workflows/ios.yml` builds it on GitHub's Mac machines on every change.
- `Jobs/`: the app (a web view of Jobs and the bridge to the page). `Share/`: the Share menu. `Widget/`: the widget. `Shared/`: code all three use.
- The page side is in screenshot-match: `src/routes/jobs.tsx` (search "iPhone app") and `engine/app/index.ts` (`apns_subscribe`, `widget`, `apnsSend`).
- Bundle id `uk.co.xelyon.jobs` (same as the Android app), plus `.share` and `.widget`. App group `group.uk.co.xelyon.jobs`.

## To put it in the App Store (needs the Apple Developer account, $99 a year)
1. **Justin:** join the Apple Developer Program as an individual (Justin Boger, trading as Xelyon), with his own Apple ID and ID check.
2. In Certificates, Identifiers & Profiles: register the three bundle ids above, the app group, and Push Notifications on `uk.co.xelyon.jobs`.
3. **Push key:** Keys → + → Apple Push Notifications service. Download the .p8 once. Put it in Supabase secrets (Justin types these): `APNS_KEY` (the file's text), `APNS_KEY_ID`, `APNS_TEAM_ID`. Until then, notifications to the iPhone app wait unsent (they show "Apple key not set up yet" in xe_push_queue).
4. Put the team id in `DEVELOPMENT_TEAM` in `project.yml`, and an App Store Connect API key in this repo's secrets, then add the signing and TestFlight upload step to `ios.yml`.
5. App Store Connect: create the app "Jobs by Xelyon", fill the listing (wording, screenshots, privacy answers and the reviewer sign-in are in screenshot-match's project doc `claude/app-store-listing.md`), and submit.

## Not in this version
- Google sign-in (Google refuses it inside apps): the email code works, and the button is hidden in the app.
- Connecting other apps (Gmail, Xero…) opens Safari; finish there, then come back.
