# Pasargad Cloud Relay (Cloudflare Worker)

An optional, content-blind helper for Pasargad. It never sees plaintext messages, names or phone numbers: DMs arrive as sealed `GEREH1` envelopes, reel media as ChaCha20-Poly1305 ciphertext, and every request is authenticated with an Ed25519 signature.

| Route | Purpose | Auth |
| --- | --- | --- |
| `GET /api/v1/health` | Liveness + whether push is configured | — |
| `POST /api/v1/inbox/store` | Keep a sealed DM for an offline mailbox (7 days, 300 per mailbox) | — (payload is sealed) |
| `POST /api/v1/inbox/drain` | Fetch + delete own mailbox | Ed25519 |
| `POST /api/v1/push/subscribe` / `unsubscribe` | Store the browser push subscription (KV, 60 days) | Ed25519 |
| `POST /api/v1/push/notify` | Send an empty, content-free Web Push (max 1/minute per mailbox) | Ed25519 |
| `POST /api/v1/blob/init`, `PUT/GET /api/v1/blob/:id/:idx`, `GET /api/v1/blob/:id/meta` | Encrypted reel chunk cache (64 MiB, 31 days) | Ed25519 for writes |

## Deploy

```bash
cd cloudflare
npm install
npx wrangler login
node setup.mjs          # creates D1 + KV, applies schema, sets VAPID secrets, deploys
```

`setup.mjs` prints the `https://<worker>.workers.dev` URL and the VAPID public key. Put both into the app (Settings → اعلان‌ها) or bake them in at build time:

```bash
VITE_CLOUD_URL=https://pasargad-relay.example.workers.dev VITE_VAPID_PUBLIC=<key> npm run build
```

Manual path: `wrangler d1 create pasargad_relay`, `wrangler kv namespace create PUSH`, paste the ids into `wrangler.toml`, `wrangler d1 execute pasargad_relay --remote --file=schema.sql --yes`, `wrangler secret put VAPID_PRIVATE`, `wrangler secret put VAPID_PUBLIC`, `wrangler deploy`.

## Local test

```bash
npm install
npx wrangler d1 execute pasargad_relay --local --file=schema.sql -y
npx wrangler dev --port 8787 &
node test-local.mjs
```

## Notes

- Cloudflare limits apply (D1 rows written/day, Worker requests/day). For a small community the free plan is usually enough; reel uploads are the heaviest part.
- Custom domains are supported: set the same URL in every client. If Cloudflare itself is unreachable from a network, the relay is simply skipped and the live MQTT + LAN mesh paths keep working.
