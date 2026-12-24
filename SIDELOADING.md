# Installing Kardo on iPhone ($0 — Zero-PC PWA or Sideloaded `.ipa`)

No Mac and no $99/year Apple Developer account required.

---

## 0. Easiest Method: Zero-PC Offline iPhone App (Safari PWA — Never Expires)

1. Push this repo to GitHub and enable **Settings → Pages → Source: GitHub Actions**.
2. `.github/workflows/deploy-pwa.yml` builds and deploys Kardo automatically to:
   `https://senekovich.github.io/kardo/`
3. Your friends open that link in **iPhone Safari → Share → Add to Home Screen**.
4. **Everything runs 100% offline** in IndexedDB (hundreds of MB for large `.apkg` decks, images, and `[sound:...]` MP3 audio), imports `.apkg`/`.colpkg` directly from iPhone **Files**, and **never expires**.

---

## 1. Live Preview Right Now (From Windows -> Your iPhone)

While developing on Windows, you can test Kardo live on your iPhone in 10 seconds:

1. Install **Expo Go** from the iOS App Store.
2. In this folder, run:
   ```powershell
   npm start
   ```
3. Scan the QR code with your iPhone Camera app.

---

## 2. Build Standalone `.ipa` for Your Peers ($0 via GitHub Actions)

1. Push this repo to a **public GitHub repository** (public repos get unlimited free `macos-latest` runner minutes).
2. Replace `Senekovich` in `docs/altstore-source.json` with your GitHub username.
3. Tag a release to trigger the automated Xcode iOS build:
   ```bash
   git tag v1.0.0
   git push origin v1.0.0
   ```
4. Wait ~8–12 minutes for **Actions -> Build Sideloadable iOS IPA** to finish.
5. `Kardo.ipa` is automatically attached to your GitHub Release and `docs/altstore-source.json` is automatically updated!

---

## 3. How Your Peers Install Kardo (3 Options)

### Option A: SideStore (Best — No PC needed after setup, auto-refreshes over Wi-Fi)
1. Install [SideStore](https://sidestore.io/) on iPhone.
2. Open SideStore -> **Sources** -> `+` -> paste:
   ```
   https://raw.githubusercontent.com/Senekovich/kardo/main/docs/altstore-source.json
   ```
3. Tap **Kardo -> GET**.
4. Whenever you push a new `v1.x.x` tag, your peers get a one-tap **Update** button inside SideStore!

### Option B: AltStore Classic
1. Install [AltStore](https://altstore.io/) on Windows/Mac + iPhone.
2. Open AltStore on iPhone -> **Sources** -> `+` -> paste the same `altstore-source.json` URL above (or download `Kardo.ipa` from Releases and open it in AltStore).

### Option C: Sideloadly / TrollStore
1. Download `Kardo.ipa` directly from the GitHub Releases page.
2. Drop `Kardo.ipa` into [Sideloadly](https://sideloadly.io/) on Windows/Mac (or tap **Install** directly in TrollStore on supported iOS versions).

---

## 4. Importing and Sharing Decks

- **`.apkg` / `.colpkg`:** Tap any Anki deck sent in Discord, Telegram, Safari, or Files -> **Share -> Kardo** (or tap `.apkg` inside the Decks tab).
- **Shared decks:** Join with an invite code under **Settings -> Shared decks**, then download what others share. Study records for shared decks sync between your devices. Other decks stay on the device. The server is in [`server/`](server/README.md).
