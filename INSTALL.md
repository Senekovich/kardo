# Installing Kardo on iPhone

No Mac and no $99/year Apple Developer account required.

---

## 0. Add the Web App to the Home Screen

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

## 2. Importing and Sharing Decks

- **`.apkg` / `.colpkg`:** Save the deck to **Files**, then import it inside the Decks tab.
- **Shared decks:** Join with an invite code under **Settings -> Shared decks**, then download what others share. Study records for shared decks sync between your devices. Other decks stay on the device. The server is in [`server/`](server/README.md).
