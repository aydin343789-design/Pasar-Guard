# Iran mesh/offline integration

This branch integrates the offline transport capabilities from the Iran web edition into Pasargad:

- BLE GATT MTU-safe encrypted chunk transport with reassembly and reconnect status.
- Local blind WebSocket relay with deduplication, DTN store-and-forward, traceroute and Nostr fan-out.
- Persistent DTN/outbox/checkpoint management in IndexedDB.
- Route logging and diagnostics UI without exposing plaintext, private keys, MAC addresses or RSSI.
- Privacy-hardened rotating routing tags, replay-resistant signed delivery receipts and constant-size payload padding.

The existing Pasargad WebRTC LAN mesh and TURN credential path remain separate and are not replaced by the BLE path.
