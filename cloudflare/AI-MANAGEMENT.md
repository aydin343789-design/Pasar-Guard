# Pasargad OpenRouter and backend management AI

## OpenRouter without a VPN

The Android/web client first tries OpenRouter directly. If the direct request fails because of a regional or network restriction (403, timeout, rate limit, or upstream 5xx), it continues to the configured Pasargad Cloudflare relay at:

`POST /api/v1/ai/chat`

The relay forwards the caller's OpenRouter bearer key and request body without storing or logging the key. It does not bypass OpenRouter account limits or policy restrictions; it only changes the network route. The user key remains in the encrypted local vault. This route is already part of the Worker.

## Backend management assistant

The Worker exposes an owner-only, read-only analysis endpoint:

`POST /api/v1/admin/ai/analyze`

It uses the Worker secret `OPENROUTER_API_KEY` and requires a separate `PASARGAD_ADMIN_AI_TOKEN` bearer token. The OpenRouter secret can be the same OpenRouter key already entered in Pasargad, but it must be added separately to Cloudflare because a key stored only in one phone's encrypted vault is not available to the backend.

Configure secrets from the repository root:

```bash
npx wrangler secret put OPENROUTER_API_KEY --config cloudflare/wrangler.toml
npx wrangler secret put PASARGAD_ADMIN_AI_TOKEN --config cloudflare/wrangler.toml
npx wrangler deploy --config cloudflare/wrangler.toml
```

Use the same OpenRouter key in the first prompt that was saved in Pasargad. For the second secret, generate a different long random value and keep it private. Never commit either value to Git or put them in the APK.

Example request (replace the URL and admin token locally; do not publish the token):

```bash
curl -X POST "https://YOUR-WORKER.workers.dev/api/v1/admin/ai/analyze" \
  -H "Authorization: Bearer YOUR_PRIVATE_ADMIN_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "snapshot": {
      "relayStatus": "healthy",
      "activeConnections": 12,
      "queuedMessages": 3,
      "failedMessages": 1,
      "recentErrors": ["example timeout"]
    }
  }'
```

The endpoint accepts only a small allowlisted operational summary, not chat contents, bot tokens, private keys, or arbitrary commands. It returns Persian diagnostics and recommendations; it cannot execute changes, delete data, ban users, or send messages. It defaults to `openrouter/free` and rejects a configured non-free model by falling back to the free router.

## Important deployment note

These code changes do not update the live Worker until the deploy command above is run. They also do not create an admin dashboard or automatically schedule analyses. A future owner-only dashboard can call this endpoint after the app has a trusted admin-authentication flow.
