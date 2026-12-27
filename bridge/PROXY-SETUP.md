# Pasargad Telegram proxy bridge

The Android app can try several independent Pasargad Bridge URLs before falling back to the Cloudflare Worker. Each bridge exposes `POST /api/v1/bot/call` and forwards only to the fixed Bot API host for the selected platform.

## Run a local bridge on Android (Termux)

1. Start AutoConnector (or another trusted local SOCKS5 proxy) and confirm its local SOCKS port. AutoConnector commonly exposes `127.0.0.1:55001` and `127.0.0.1:55002`; use the port shown by that app.
2. In Termux, install the bridge dependencies and start the service:

```bash
cd ~/Pasar-Guard/bridge
python -m pip install -r requirements.txt
export TELEGRAM_HTTPS_PROXY="socks5://127.0.0.1:55001"
uvicorn pasargad_bridge:app --host 127.0.0.1 --port 8000
```

3. In Pasargad → Settings → Bots → Telegram, enter `http://127.0.0.1:8000` as one of the bridge URLs.
4. Use **Check token** and **Test send**. The app first tries the direct Telegram API, then each configured bridge in order, and finally the Cloudflare Worker.

## Remote bridge

For a bridge on another host, set `TELEGRAM_HTTPS_PROXY` on that host to an HTTP CONNECT or SOCKS5 proxy URL reachable from the bridge. Use HTTPS for the bridge URL when it is not loopback. Add up to five bridge URLs in the Telegram settings, separated by commas or newlines.

## Security notes

- The bridge does not persist bot tokens. It receives the token per request and forwards it to the provider's fixed API hostname.
- Configure the proxy only on a bridge you control. Do not send bot tokens to unknown public bridges.
- The SOCKS/HTTP proxy protects the bridge's outbound route to Telegram; it does not make an unreachable bridge URL reachable. If the bridge itself is remote, the phone still needs a working route to that bridge.
- Keep the bridge bound to loopback when it runs on the same phone. Do not expose it on a public interface without authentication and TLS.
