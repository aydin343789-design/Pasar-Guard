# TheFeed Telegram-over-DNS extraction assessment

## Scope

This assessment is pinned to the upstream TheFeed repository `sartoopjj/thefeed`, inspected at commit `97372e4730aa5c0eaaaba6e81732e94d65e93c2a` (the upstream `main` snapshot inspected for this work).

The intended Pasargad feature is **Telegram account messaging over TheFeed's DNS transport**. It is not a VPN, and it must remain separate from Pasargad's own identity, contacts, Cloudflare relay, and offline mesh.

The upstream project is MIT-licensed. Any source copied into Pasargad must retain the upstream copyright and license notice.

## Relevant upstream components

| Upstream path | Role | Pasargad use |
|---|---|---|
| `internal/client/mtproto_tunnel.go` | Implements a `net.Conn` over TheFeed's DNS-cell tunnel so the unmodified MTProto stack can use it | Required transport core |
| `internal/protocol/` | DNS cell framing, handshake, sealing, sequencing, and reply protocol | Required with the tunnel; do not reimplement or partially copy |
| `internal/web/handlers_tel.go` | Telegram account/session lifecycle, connection management, operations, cache, and progress | Required Telegram service layer |
| `internal/tgbridge/` | gotd/Telegram bridge and protocol integration | Required dependency of the Telegram service layer |
| `internal/telcreds/` | Handling of Telegram API credentials | Required where referenced by the Telegram service |
| `internal/web/` | Local HTTP API and the upstream Telegram UI/assets | Needed either as the local API host or as the source for a carefully isolated Telegram screen |
| `mobile/mobile.go` | gomobile entry point; starts the Go web server in-process on loopback and provides a native message-notifier callback | Preferred Android embedding seam; avoids launching an executable subprocess |
| `android/app/src/main/java/com/thefeed/android/ThefeedService.kt` | Android foreground service that owns the gomobile server lifecycle | Reference implementation for a Pasargad-native service |
| `android/app/src/main/java/com/thefeed/android/AndroidBridge.kt` | Native bridge for local API authentication, Telegram data locking, media handoff, and Android functions | Reference only; port only the methods actually needed |
| `android/app/src/main/java/com/thefeed/android/MainActivity.kt` | WebView authentication, lifecycle and notification integration | Reference for secure WebView/API access, not a file to copy wholesale |

The current upstream Go module declares Go 1.26.1 and includes `github.com/gotd/td`, `github.com/miekg/dns`, `golang.org/x/crypto`, and `golang.org/x/mobile` among its direct dependencies. Its Android AAR script builds gomobile slices separately and merges them; this is a substantial native build, not a small JavaScript library.

## Keep out of Pasargad

Do not import these as part of this feature:

- TheFeed's standalone E2E messenger (`handlers_chat.go` and its identity/recovery model). It is a different messenger and is not Telegram.
- Feed reader, X feed, TeleMirror, channel scanner, config scanner, resolver discovery UI, and unrelated VPN engines.
- The upstream standalone APK, Windows executable, or any prebuilt binary copied from LML-VPN.
- LML's Google Translate TeleMirror scanner. It is not the MTProto-over-DNS transport.

## Required server-side condition

The Telegram-over-DNS feature is not client-only. The upstream server must enable `--mtproto-domains` on a dedicated DNS subdomain, separate from feed and messenger subdomains, and receive external DNS traffic (normally UDP/53). A normal MTProto proxy does not implement this DNS-cell protocol.

A TheFeed config must advertise the signed MTProto capability before the client should offer it. Do not hard-code an arbitrary domain or claim that a server supports it without checking that capability.

A Cloudflare Worker HTTP endpoint is not, by itself, the required UDP DNS relay. Therefore this extraction must not silently repoint Pasargad's existing Worker or DNS records. No self-hosted server or public config with verified MTProto capability was established during this source review.

## Pasargad integration boundary

1. Keep Telegram account/session data in a separate app-private namespace from Pasargad identity and contacts.
2. Keep the existing Pasargad chat UI, contacts, Cloudflare transport, and offline mesh untouched.
3. Expose a distinct Telegram-over-DNS service to the UI; do not merge TheFeed messenger identities with Pasargad identities.
4. Use the upstream's signed capability and pinned server-key checks (fail closed).
5. Preserve Telegram's client-side MTProto auth key and session-at-rest protection.
6. Surface DNS query rate, resolver health, tunnel phase, cell progress, and explicit failure reasons; do not present queued or accepted DNS cells as delivered Telegram messages.
7. Keep background polling off by default unless the user explicitly enables it; the upstream documentation notes that it consumes DNS queries continuously.

## Recommended implementation sequence

- **Phase A — build seam:** add a pinned upstream source checkout and build a gomobile AAR in CI for the ABI(s) Pasargad ships. Do not add a standalone TheFeed APK.
- **Phase B — native runtime:** adapt the in-process Go server lifecycle and local HTTP Basic-auth boundary into the existing Capacitor Android plugin. The local loopback password must remain app-private and per-launch.
- **Phase C — Telegram UI/API:** expose only the Telegram account, chats, messages, media, and status functions to a Pasargad Telegram screen. Prefer a narrow adapter over copying the full TheFeed navigation shell.
- **Phase D — server validation:** test only with a TheFeed config whose signed MTProto capability and server key validate. If no suitable public config is available, a compatible external DNS server is a prerequisite.
- **Phase E — tests:** add protocol/unit tests, native lifecycle tests, session-lock tests, and two-device/network tests before producing a release APK.

## Current status

This is a source-selection and architecture assessment only. No upstream source has yet been copied, no Android AAR has been built, no Pasargad endpoint or DNS record has been changed, and no APK or live Telegram-over-DNS session has been tested.
