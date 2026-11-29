# Jobs by Xelyon: desktop app

Jobs puts your Xelyon jobs in their own window, sits in your taskbar or menu bar, nudges you when something needs your yes, and has a Jobs folder: drop a file in and it's sent to Xelyon.

It's a small [Electron](https://www.electronjs.org/) app that opens the Your jobs page of the Xelyon website (`JOBS_SITE` can point it elsewhere for testing). It holds no keys or customer data; you sign in with a code emailed to you.

**Download:** from your Your jobs page on the Xelyon website, or the [latest release](https://github.com/killington19851/jobs-desktop/releases/latest).

**Building:** every push to `main` builds Windows (`Jobs-Setup.exe`) and Mac (`Jobs-Mac.dmg`, Intel and Apple chips) and publishes them as a release (`.github/workflows/build.yml`). Locally: `npm ci`, then `npm start` to run it, or `npm run dist:win` / `npm run dist:mac`.

Not code-signed yet, so the first time it's opened Windows says "Windows protected your PC" (choose More info, then Run anyway) and a Mac says it's from an unidentified developer (right-click Jobs, then Open).

© Xelyon, a trading name of Justin Boger. All rights reserved.
