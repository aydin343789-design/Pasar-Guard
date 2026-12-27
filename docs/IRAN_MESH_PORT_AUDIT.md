# Iran Mesh source audit and Pasargad port status

Audit date: 2026-12-27
Source: https://github.com/aydin343789-design/Iran, branch main
Audited source commit: 73148e35f13f7728864065cb5c16ca01d3b85f29
Previous source commit: 922d486f39f80d3155f2ceb632984a3b8c906e3d

## Source changes since the previous review

The latest commit adds:
- `IranMeshCapacitorPlugin.kt` and a `MainActivity.kt` that registers it.
- an Android library Gradle file under `android-native/`.
- changes to native routing, SQLite queue, and service ACK handling.
- a TypeScript three-node simulation script.
- changes to server relay rate limiting and personal-relay owner-token handling.

## Important distinction: bridge code exists, app integration is not complete

The Iran repository tree has no root `android/` Capacitor project, no root Gradle settings/build files, and no `.github/workflows/` CI workflows. The README instructs the operator to copy the native sources and merge the manifest manually into a separately generated Android project. Therefore the presence of the Capacitor plugin class does not prove it is packaged, registered, compiled, or running in an APK.

The plugin registers `IranMesh` methods for service start/stop, outbox flush, notification operations and Keystore sealing. The JavaScript interface in `src/core/native.ts` also advertises direct BLE/Wi-Fi send methods, but the plugin class does not expose matching `@PluginMethod` entries for those methods. The service itself owns radio activity, so this mismatch must be resolved explicitly rather than assuming every TypeScript method is callable.

## Release blockers in the native transport

1. `IranMeshRouter.buildAckReceiptFrame` creates an ACK JSON without an Ed25519 signature.
2. `MeshForegroundService.handleIncomingMeshPayload` accepts that ACK by parsing three string fields; it does not call the signed `verifyDeliveryReceipt` logic.
3. `MeshDatabase.recordDeliveryReceipt` marks matching outbox rows delivered based on those unverified fields.
4. `flushPendingOutbox` also marks an item delivered as soon as Wi-Fi socket write or BLE queue submission returns success. Neither is proof of recipient acceptance.
5. BLE `sendEncrypted` returns success after enqueuing chunks, not after a peer-level complete-message acknowledgement.
6. The native 16-byte Meshtastic-style header and `deriveNodeIdHex` use a 32-bit node address. This is a short routing alias, not a safe globally unique identity for a nationwide public messenger. The signed TS frame also truncates source and target IDs to 8 hex characters. A versioned wider node identifier is required before public rollout.
7. `scripts/test-three-phone-mesh.ts` uses in-memory TypeScript identities and routing functions. It is a simulation, not a test of BLE radios, GATT, Wi-Fi Direct, background service behavior, or three physical devices.

## Relay server findings

- Personal relay creation is rate-limited and returns a random owner token while storing only its SHA-256 hash.
- Owner token authentication is applied to relay deletion. The read and write mailbox endpoints are intentionally public in the current implementation; this still needs explicit abuse controls, per-mailbox authorization or capability design, quotas and privacy review before production.
- The IP rate limiter reads `x-forwarded-for`; deployment must ensure a trusted proxy overwrites this header, otherwise it can be spoofed.
- WebSocket frame rate limiting exists, but the mesh `hello`, `sub`, `pub`, and `mesh_packet` operations do not establish a cryptographically authenticated peer identity in the shown handshake.

## What has been ported to Pasargad in this branch

- `src/core/meshRouter.ts`: the TypeScript signed-frame, duplicate suppression, hop evaluation and signed delivery-receipt primitives.
- `scripts/test-pasargad-mesh-router.ts`: a three-node in-memory simulation adapted to Pasargad's crypto module.
- `npm run test:mesh-router` and a feature-validation workflow step.

The simulation is deliberately labelled as a simulation. It must never be reported as proof of physical multi-hop radio delivery.

## Required next implementation steps

1. Replace the 32-bit node alias with a versioned 128-bit or 256-bit routing identity and define a compatible binary frame before porting Kotlin radio code.
2. Make native ACK creation and verification use the exact signed TS receipt contract; reject malformed, unsigned, stale, wrong-origin and wrong-recipient receipts.
3. Keep outbox rows pending until the recipient's signed end-to-end ACK is verified. Socket writes and BLE chunk enqueue are transport progress only.
4. Wire the Kotlin module into Pasargad's existing `plugins/pasargad-native` Capacitor plugin; do not copy Iran's MainActivity or manifest wholesale over the working Pasargad notification/HTTP bridge.
5. Add Android Gradle compilation to the existing APK workflow, then validate on three physical phones in airplane mode.
6. Review relay mailbox capabilities, quotas, proxy trust, and log retention before deploying any relay server changes.

## Privacy constraints

- Never collect phone numbers, address books, precise GPS, location history, or advertising IDs for mesh routing.
- Relay selection must use ephemeral latency/success measurements or an explicitly selected coarse region.
- Relays store opaque ciphertext only; keep routing metadata minimal and apply short retention.
- Mesh node identifiers are pseudonymous cryptographic routing identifiers; do not expose them as a searchable real-world identity directory.


## Additional privacy requirements from the owner — 2026-12-28

The following rules are release requirements, not optional diagnostics preferences:

- Diagnostic allowlist: transport type, generic success/failure outcome, coarse error code, aggregate latency/throughput/byte-count buckets, hop-count bucket, retry count, and queue depth. Do not attach these metrics to a user, contact, device, mailbox, message, or stable session.
- Never log or expose in diagnostics: message text or media, names, handles, phone numbers, address-book entries, public/private keys, mailbox tags, contact IDs, message IDs, FCM tokens, BLE/Wi-Fi MAC addresses, IP addresses, SSID/BSSID, device names, or per-peer RSSI.
- The current Iran source emits peer address, node ID, and RSSI through `MeshNativePlugin.emitPeerEvent`; `startMeshService` persists a stable node ID in SharedPreferences; and `BleMeshEngine` advertises a short prefix derived from that stable ID. These paths must be redesigned before porting. Use short-lived random discovery identifiers and keep radio addresses only in volatile memory for the active connection.
- Do not persist story-view history or other behavioral analytics. The Iranstagram port in Pasargad keeps story-view indicators in memory for the current app session only.
- Android automatic cloud backup is disabled in the APK preparation step so local identity material and private app data are not copied into Android backup services. The app's explicit encrypted user-controlled backup remains separate.
- Current push storage needs a separate privacy remediation before claiming strict data minimization: the Worker currently stores raw FCM registration tokens in D1 and raw Web Push subscription endpoint/keys in KV. These are operational routing endpoints rather than message content, but they are stable device-linked identifiers. They are not written to diagnostic logs; nevertheless, they should be encrypted at rest with a dedicated Worker secret and an opaque lookup index, with short retention and no owner-facing inspection endpoint. Until that is implemented, do not claim that all device-linked metadata is inaccessible to the owner.

### Mesh release blockers reaffirmed

- Replace the persistent 32-bit node alias with a versioned privacy-preserving routing design; do not simply widen the stable identifier.
- Remove unsigned delivery receipts and only mark delivery after a valid end-to-end authenticated acknowledgement.
- Do not mark messages delivered after socket write or BLE enqueue.
- Do not copy the standalone Iran Kotlin module until the missing Gradle/Kotlin integration, Capacitor bridge method mismatch, permissions, service lifecycle, and physical-device tests are addressed.
