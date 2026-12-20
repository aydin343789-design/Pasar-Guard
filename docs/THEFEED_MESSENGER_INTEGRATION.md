# TheFeed messenger integration (Android-first)

## Scope

Integrate TheFeed's independent encrypted messenger into Pasargad. This is
not Telegram account integration and does not add VPN engines. Pasargad's
existing identity, ?u= / ?j= invite links, contacts, conversations, and
Cloudflare-backed transports remain intact.

TheFeed and Pasargad currently use different identity systems and different
wire protocols. A Pasargad contact card must never be treated as a TheFeed
address. A verified, explicit mapping is required before a contact can use
both transports.

## Confirmed upstream architecture

TheFeed exposes its messenger through the local HTTP API under /api/chat/*.
Its Android mobile Go package starts the complete web server in-process on
127.0.0.1 and protects it with a fresh per-launch HTTP Basic password. The
upstream Android app uses the gomobile-generated mobile.aar and its Android
service/bridge to own that lifecycle.

Relevant upstream implementation:
- mobile/mobile.go: NewAndroidServer(dataDir, preferredPort), Port(),
  Password(), Stop(), and message notification callback.
- internal/web/handlers_chat.go: identity, recovery, contacts, threads,
  messages, send and poll handlers.
- internal/web/web.go: route registration and server configuration.
- scripts/gomobile-android-aar.sh: multi-ABI AAR build.

## First integration slice committed

src/core/thefeedChat.ts is a typed client for the confirmed local API:
- GET /api/chat/info
- POST /api/chat/enable with action=create or action=server
- GET|POST /api/chat/seed
- GET|POST /api/chat/contacts
- GET /api/chat/threads
- GET /api/chat/messages?peer=...
- POST /api/chat/send
- POST /api/chat/poll

It accepts a request function from the native host. It intentionally does not
store or construct the Basic password in React, localStorage, or app settings.

## Required native work before this can run on Android

1. Build TheFeed's mobile.aar from a pinned, reviewed upstream commit and
   include the four supported Android ABIs. Do not fetch a floating main
   dependency during every app build.
2. Add a Capacitor Android plugin/service that starts Mobile.newAndroidServer
   in the app-private data directory, exposes only the loopback base URL and
   an authenticated request method, and stops the server with the app
   lifecycle. Keep the per-launch password in native memory only.
3. Enforce loopback-only requests, bounded timeouts, response-size limits and
   strict path allowlisting. Never expose the local server's Basic credential
   to web content, external intents, logs, analytics or persistent storage.
4. Add a Pasargad UI section backed by TheFeedChatClient. Keep TheFeed
   contacts and recovery seed separate from Pasargad contacts and keys.
5. Add explicit contact-linking UX: a user can paste a TheFeed address/link,
   verify it through TheFeed's address parser/handshake, then store a local
   mapping to a Pasargad contact. Never auto-map by display name or short code.
6. Add lifecycle and notification integration through the upstream
   MessageNotifier interface, with notification permission and duplicate
   suppression. Do not run competing JS polling loops; upstream already owns
   its polling loop.
7. Test on a real Android device with VPN off and on, Wi-Fi and mobile data,
   app restart, identity recovery, add-contact, send/receive, offline recovery,
   and battery/background restrictions.

## Important limits / open questions

- The typed adapter is a first slice, not a working Android messenger yet:
  the native AAR, plugin, startup lifecycle and UI wiring are still required.
- The upstream mobile package requires the upstream Go module and build
  toolchain. Pasargad's current GitHub Actions workflow must be extended
  carefully; the current APK pipeline must not be replaced or destabilized.
- TheFeed's DNS transport depends on a compatible server configuration and
  working resolvers. The supplied public config must be tested from the
  actual device; a successful public-channel fetch alone does not prove
  peer-to-peer chat send/receive is working.
- TheFeed's recovery seed is a high-value secret. It must remain app-private,
  be displayed only in an explicit backup flow, and never be sent to Pasargad
  Cloudflare or logged.
- No changes to the main branch, Cloudflare Worker, existing Pasargad
  messaging protocol, or release workflow are part of this first slice.

## Validation status

The TypeScript adapter has been committed to the isolated feature branch.
A full APK build and runtime test have not yet been performed. Do not publish
or merge this branch until native integration and device tests pass.
