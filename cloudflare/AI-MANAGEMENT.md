# Pasargad OpenRouter, Groq and backend management AI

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

The endpoint accepts only a small allowlisted operational summary, not chat contents, bot tokens, private keys, or arbitrary commands. It returns Persian diagnostics and recommendations; it cannot execute changes, delete data, ban users, or send messages. It tries OpenRouter first (restricted to the free router) and uses Groq with `openai/gpt-oss-20b` if OpenRouter fails and `GROQ_API_KEY` is configured.

## Groq as the app fallback

The app supports three provider modes in Settings → Bots → AI assistant:

- **Automatic:** try OpenRouter first, then Groq when an OpenRouter key is configured and the request fails.
- **OpenRouter only**
- **Groq only**

The Groq client uses the OpenAI-compatible endpoint `https://api.groq.com/openai/v1/chat/completions` and the default model `openai/gpt-oss-20b`. The current Groq Chat Completions setup here is text-only; image questions should use OpenRouter. Both user keys are stored in the app's encrypted local vault. The Cloudflare relay is only used for OpenRouter.

For backend admin analysis, `GROQ_API_KEY` is an optional Cloudflare Worker secret. Add it to GitHub Actions secrets to enable the Worker fallback too:

```bash
gh secret set GROQ_API_KEY --repo aydin343789-design/Pasar-Guard
```

GitHub CLI will prompt for the secret value. Paste the Groq key and press Ctrl+D when the prompt is waiting for input.

## Send secrets from Termux to GitHub Actions

Do not paste either secret into a source file, commit, or chat. GitHub repository secrets are encrypted and are used by the manual deploy workflow.

```bash
pkg update -y
pkg install gh openssl -y
gh auth login
gh auth status

# Paste your existing OpenRouter key when prompted; input stays hidden.
read -rsp "OpenRouter API key: " OPENROUTER_API_KEY
echo
printf '%s' "$OPENROUTER_API_KEY" | gh secret set OPENROUTER_API_KEY --repo aydin343789-design/Pasar-Guard
unset OPENROUTER_API_KEY

# Create a separate private token for the backend admin endpoint.
PASARGAD_ADMIN_AI_TOKEN="$(openssl rand -hex 32)"
umask 077
printf '%s' "$PASARGAD_ADMIN_AI_TOKEN" > "$HOME/.pasargad_admin_ai_token"
printf '%s' "$PASARGAD_ADMIN_AI_TOKEN" | gh secret set PASARGAD_ADMIN_AI_TOKEN --repo aydin343789-design/Pasar-Guard
unset PASARGAD_ADMIN_AI_TOKEN

# Only if these two Cloudflare secrets are not already configured in GitHub:
read -rsp "Cloudflare API token: " CLOUDFLARE_API_TOKEN
echo
printf '%s' "$CLOUDFLARE_API_TOKEN" | gh secret set CLOUDFLARE_API_TOKEN --repo aydin343789-design/Pasar-Guard
unset CLOUDFLARE_API_TOKEN
read -rp "Cloudflare Account ID: " CLOUDFLARE_ACCOUNT_ID
printf '%s' "$CLOUDFLARE_ACCOUNT_ID" | gh secret set CLOUDFLARE_ACCOUNT_ID --repo aydin343789-design/Pasar-Guard
unset CLOUDFLARE_ACCOUNT_ID
```

Then open the repository's **Actions** tab, choose **Deploy Pasargad Worker with backend AI**, select **Run workflow**, and run it from the `feat/telegram-resilient-transport` branch after this PR's changes are merged to the deployment branch. The workflow uploads the OpenRouter and admin-token secrets, uploads the optional Groq secret when present, and deploys the Worker. It fails safely if a required secret is missing.

The generated admin token is kept in Termux at `~/.pasargad_admin_ai_token`; keep it private. There is not yet an in-app admin dashboard that uses it.

## Important deployment note

These code changes do not update the live Worker until the deploy command above is run. They also do not create an admin dashboard or automatically schedule analyses. A future owner-only dashboard can call this endpoint after the app has a trusted admin-authentication flow.
