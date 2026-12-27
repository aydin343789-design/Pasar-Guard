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
