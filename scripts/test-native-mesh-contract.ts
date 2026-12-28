import { generateIdentity } from '../src/core/crypto';
import {
  createNativeMeshSession,
  signNativeMeshAck,
  validateNativeMeshWire,
  verifyNativeMeshAck,
} from '../src/core/nativeMeshProtocol';

function assert(condition: boolean, label: string) {
  if (!condition) throw new Error(`FAIL: ${label}`);
  console.log(`PASS: ${label}`);
}

const identity = generateIdentity('contract-test');
const sessionA = createNativeMeshSession(1_000_000);
const sessionB = createNativeMeshSession(1_000_000);
assert(sessionA.alias !== sessionB.alias && sessionA.alias.length === 22, 'session aliases are random 128-bit values');
const ack = signNativeMeshAck({
  packetDigest: 'a'.repeat(64),
  sessionAlias: sessionA.alias,
  acceptedAt: 1_000_000,
  status: 'accepted',
  signer: identity.ed25519Public,
  privateKey: identity.ed25519Private,
});
const seen = new Set<string>();
assert(verifyNativeMeshAck(ack, identity.ed25519Public, 1_000_100, seen).ok, 'signed ACK verifies inside freshness window');
const replay = verifyNativeMeshAck(ack, identity.ed25519Public, 1_000_100, seen);
const stale = verifyNativeMeshAck(ack, identity.ed25519Public, 2_000_000, new Set());
assert(!replay.ok && replay.reason === 'REPLAY', 'duplicate ACK is rejected');
assert(!stale.ok && stale.reason === 'STALE', 'stale ACK is rejected');
assert(validateNativeMeshWire({ version: 'pasargad-native-mesh-v1', sessionAlias: sessionA.alias, packetDigest: 'b'.repeat(64), ciphertext: 'opaque', ackRequested: true }), 'wire contract excludes identity and radio metadata');
console.log('ALL NATIVE MESH CONTRACT CHECKS PASSED (no physical radio claim)');
