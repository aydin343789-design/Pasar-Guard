# Privacy-first identity, channels, and Iranstagram plan

Status: implementation contract for the `feat/privacy-first-iranstagram` workstream.
This document is a design constraint, not a claim that the features are already implemented.

## Product principles

Pasargad is a private messenger. Collect and retain only what is strictly necessary to address, authenticate, encrypt, route, and deliver messages or content a user explicitly subscribes to. Do not add analytics, advertising identifiers, contact discovery by phone number, precise location collection, address-book uploads, or behavioral tracking.

## 1. Globally unique user identity

- The cryptographic public key is the source of identity; display names and handles are labels, not identity.
- The current 8-byte/64-bit fingerprint is too short to be the long-term globally unique identifier. Plan a versioned migration to a full SHA-256 fingerprint (32 bytes / 64 lowercase hex characters) or an equally strong 256-bit identifier derived from the public key.
- Preserve existing users and links with explicit legacy-ID resolution. Never silently change an existing user's ID or mailbox address.
- Enforce uniqueness at every authoritative registration/claim boundary with a database UNIQUE constraint and atomic insert; on collision, reject and regenerate/resolve rather than overwrite another account.
- Do not expose a directory that maps IDs to phone numbers or real-world identities.
- A public handle may be changed and must not be used as the cryptographic primary key.

## 2. Data minimization

Allowed only where necessary:
- public-key material and opaque mailbox/routing tags required for end-to-end encryption and delivery;
- encrypted message envelopes, expiry, replay protection, delivery receipts, and minimal transport metadata;
- user-selected display name, handle, and optional avatar when the user explicitly publishes them;
- explicit channel subscriptions, follows, likes, saved items, and comments needed to provide the requested social feature.

Never collect or upload:
- phone numbers or address-book contents;
- precise GPS, background location, or location history;
- device advertising IDs, contact graphs, or cross-app identifiers;
- raw private keys, plaintext messages, plaintext media, or recovery secrets;
- analytics or tracking events unrelated to delivery/security.

Do not infer a user's region from GPS. For relay selection, use an opt-in coarse region chosen by the user or ephemeral network measurements (latency/success) without retaining IP-derived location. Relay providers necessarily see network connection metadata; document this limitation and minimize logs/retention.

## 3. Contact identity and deletion

- Every contact is keyed by the full cryptographic identity, never by display name, handle, or phone.
- Adding the same public identity twice must update/resolve the existing contact, not create a second person.
- Deleting a contact removes that contact and its chat from the current user's local encrypted vault and subscription state; it must not delete the other person's account or messages on their device.
- Keep an explicit local tombstone only if needed to prevent unwanted re-import; it must contain only the cryptographic contact ID and a minimal timestamp, and must be deletable by the user.
- Do not sync contact lists to a central service.

## 4. Per-user channel subscriptions

- A public channel directory is discovery metadata only; it must never be merged automatically into every user's chat list.
- Each user's subscription list is local/private and only changes after that user presses Subscribe.
- Only two official Pasargad channels are globally pinned: Public Pasargad and Pasargad Announcements.
- All other Telegram/Connect channels are individually added and subscribed to by the user.
- Do not publish one user's channel additions to other users.
- Show Telegram's subscriber count only when supplied by a trustworthy source; keep Pasargad subscriber counts separate and never fabricate counts.
- Unsubscribe and remove-channel actions must remove the local chat/feed and stop future fetching.

## 5. Iranstagram (formerly Cyrus the Great)

- Rename the in-app section to «ایران‌ستاگرام» while preserving existing content and cryptographic authorship.
- Full-screen vertical reels, swipe navigation, comments, likes, saves, follow/unfollow, profile pages, and real follower/following counts.
- Follow graph and engagement records must be keyed by public cryptographic identity.
- Store only what is required for these explicit user actions. No location tags or contact-list enrichment by default.
- Media relay/cache may store encrypted media chunks with bounded TTL; do not expose plaintext private media to relays.

## 6. Regional relay selection

- Maintain separate adapters for MQTT, Nostr, Cloudflare mailbox, and Google/Telegram fronting. Do not treat different protocols as interchangeable URLs.
- Probe candidates concurrently with strict timeouts and bounded concurrency.
- Prefer recent measured latency and successful delivery receipts, not geographic assumptions alone.
- Allow optional user-selected coarse region; never request GPS permission for relay selection.
- Cache health results locally with expiry, back off failing endpoints, and re-probe in the background.
- A successful socket write is not a delivery receipt. Require end-to-end acknowledgement where the transport supports it.
- Do not add unverified endpoints to production defaults; candidate relays must pass TLS, protocol, uptime, abuse, and privacy checks.

## 7. Required tests before release

- Generate many identities and assert unique 256-bit IDs; simulate collision and verify atomic uniqueness rejection.
- Verify old 64-bit IDs, invite links, mailbox tags, and existing encrypted chats survive the migration.
- Assert no phone, GPS, or address-book data is serialized to cloud APIs.
- Assert deleting a contact only affects the local user's state.
- Assert a channel added by user A is absent from user B's chat list until B subscribes.
- Assert only the two official Pasargad channels are pinned by default.
- Assert Iranstagram follows, likes, comments, saves, and counts are keyed by cryptographic identity.
- Simulate slow/dead/healthy relays and verify bounded concurrent probing, backoff, cache reuse, and receipt-based delivery.
- Run the three-device mesh scenario A -> B -> C with BLE/Wi-Fi Direct and inspect real hop logs before claiming multi-hop support.

## Implementation order

1. Privacy/data-flow audit and identity-ID migration design.
2. Contact removal and per-user Connect/channel subscriptions.
3. Rename and complete Iranstagram social profile/follow graph.
4. Regional relay health cache, concurrent probing, and delivery receipts.
5. Three-device BLE/Wi-Fi Direct mesh and diagnostic log panel.

Do not merge or deploy this work until migration, privacy, regression, and three-device tests pass.
