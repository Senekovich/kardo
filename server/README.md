# Kardo server

A Cloudflare Worker that stores shared decks and each person's study records for them. Decks reach it only when someone chooses "Share with everyone" in the app.

- D1 holds accounts and the deck list, R2 holds deck files and study records.
- Uploads stop at 9.5 GB in total, below R2's free 10 GB.
- Personal keys are stored as hashes, so a lost key cannot be recovered.

## Deploy

```bash
npm install
npx wrangler login
npx wrangler r2 bucket create kardo
npx wrangler d1 create kardo        # put the printed id into wrangler.jsonc
npm run deploy
npx wrangler secret put INVITE_CODE # lets people join
npx wrangler secret put ADMIN_CODE  # joining with this one allows deleting any shared deck
```

Set the printed address as `SERVER_URL` in `src/state/ServerContext.tsx`. Changing a secret stops the old code from working for new people. Existing accounts are not affected.

## Develop

Put `INVITE_CODE` and `ADMIN_CODE` in `server/.dev.vars`, run `npm run dev`, and start the app with `EXPO_PUBLIC_KARDO_SERVER=http://127.0.0.1:8787`. `npm test` runs the app's sync code against a local copy of the server.
