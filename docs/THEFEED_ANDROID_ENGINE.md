# TheFeed Android engine in Pasargad

## What this change does

The Android APK workflow checks out TheFeed at the immutable upstream commit
`97372e4730aa5c0eaaaba6e81732e94d65e93c2a`, builds its gomobile Android AAR,
and packages that AAR as a local dependency of the existing
`pasargad-native` Capacitor plugin.

The build uses TheFeed's own `scripts/gomobile-android-aar.sh` so ABI slices
are compiled sequentially and merged. The expected Android ABIs are
`arm64-v8a`, `armeabi-v7a`, `x86`, and `x86_64`. The upstream MIT license
notice is included in the Android library assets.

## What this change deliberately does not do

- It does not start the TheFeed Go server or expose its local HTTP API yet.
- It does not add a Telegram tab or connect TheFeed's UI to Pasargad.
- It does not copy TheFeed's standalone messenger, feed reader, X feed,
  TeleMirror, resolver scanner, or VPN code.
- It does not change Pasargad identity, contacts, Cloudflare endpoints,
  DNS records, or offline mesh.
- It does not claim Telegram-over-DNS is usable after this build step.

## Next integration work

1. Add a native, app-private lifecycle wrapper around the generated gomobile
   `mobile.Mobile` API. Start and stop it with the existing Capacitor app
   lifecycle; never persist the per-launch loopback Basic-auth password.
2. Add a narrow authenticated bridge for Telegram-only account, chat,
   message, and status APIs. Keep Telegram sessions in a separate private
   directory and protect them with the existing device/passcode policy.
3. Add a Pasargad Telegram screen that consumes that bridge without importing
   TheFeed's standalone navigation shell or merging identities.
4. Validate the server's signed MTProto capability and pinned server key.
   Fail closed when either check fails.
5. Test lifecycle, authentication isolation, session locking, DNS cell
   progress/failure reporting, and real Telegram send/receive before release.

## Server prerequisite

This AAR is only the client engine. Telegram-over-DNS also needs a compatible
TheFeed server with `--mtproto-domains` enabled on a dedicated DNS subdomain
and externally reachable DNS service (normally UDP/53). A normal MTProto
proxy or the existing Cloudflare HTTP Worker is not a substitute. Do not
change DNS or the existing Worker as part of this phase.

## Verification status

This branch contains CI/build wiring only. A successful GitHub Actions run is
still required to prove the AAR and APK compile. Even after that, runtime
startup, Telegram UI integration, server capability validation, and live
two-way Telegram tests remain incomplete.
