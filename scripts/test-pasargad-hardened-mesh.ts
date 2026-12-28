/**
 * Runnable 3-Phone Offline Airplane-Mode Mesh Relay Verification Script.
 * Usage: npx tsx scripts/test-three-phone-mesh.ts
 *
 * Tests Phone A -> Phone B (Store-and-Forward relay) -> Phone C over simulated
 * BLE/Wi-Fi Direct links with zero internet or central server, plus signed
 * end-to-end delivery receipt (ACK) returning C -> B -> A.
 */
import {
  decodeWirePacket,
  generateIdentity,
  initDoubleRatchet,
  sealDirectMessage,
  unsealDirectMessage,
} from '../src/core/crypto';
import { bytesToBase64Url, bytesToUtf8, utf8ToBytes } from '../src/core/encoding';
import {
  createDeliveryReceipt,
  createEphemeralNodeId,
  createRoutedFrame,
  deriveEphemeralRoutingTag,
  deriveNodeIdHex,
  evaluateRoutedHop,
  verifyDeliveryReceipt,
} from '../src/core/meshRouter';

function assert(cond: boolean, label: string) {
  if (!cond) {
    console.error(`FAIL: ${label}`);
    process.exit(1);
  }
  console.log(`PASS: ${label}`);
}

const phoneA = generateIdentity('گوشی الف');
const phoneB = generateIdentity('گوشی ب (رله)');
const phoneC = generateIdentity('گوشی ج (مقصد)');

const nodeA = deriveNodeIdHex(phoneA.ed25519Public);
const nodeB = deriveNodeIdHex(phoneB.ed25519Public);
const nodeC = deriveNodeIdHex(phoneC.ed25519Public);
assert(new Set([nodeA, nodeB, nodeC]).size === 3, `Unique SHA-256 node IDs (${nodeA}, ${nodeB}, ${nodeC})`);

const ratchetA = initDoubleRatchet(phoneA, phoneC.ed25519Public, phoneC.x25519Public);

const plaintext = 'آزمایش واقعی سه گوشی در حالت هواپیما — مسیر BLE و Wi-Fi Direct';
const sealed = sealDirectMessage({
  sender: phoneA,
  recipientX25519Pub: phoneC.x25519Public,
  ratchet: ratchetA,
  msgId: 'field-3phone-01',
  timestamp: Date.now(),
  text: plaintext,
  transport: 'mesh',
});

// Phase 1: A -> B over BLE (C is out of range / offline)
const frameFromA = createRoutedFrame({
  sourceNodeId: nodeA,
  targetNodeId: nodeC,
  senderEd25519Public: phoneA.ed25519Public,
  senderEd25519Private: phoneA.ed25519Private,
  opaquePayload: utf8ToBytes(sealed.wirePacket),
  originMedium: 'ble-gatt',
  hopLimit: 3,
});
const seenB = new Set<string>();
const atB = evaluateRoutedHop({ frame: frameFromA, myNodeId: nodeB, incomingMedium: 'ble-gatt', seenKeys: seenB });
assert(atB.action === 'forward', 'Phone B accepted encrypted packet into Store-and-Forward queue and prepared forward');
if (atB.action !== 'forward') process.exit(1);
assert(atB.nextFrame.hopLimit === 2, 'Phone B decremented hopLimit from 3 to 2');
assert(atB.nextFrame.hopTrace.length === 2, 'Phone B appended itself to hopTrace');

// Duplicate packet suppressed at B
const dupB = evaluateRoutedHop({ frame: frameFromA, myNodeId: nodeB, incomingMedium: 'ble-gatt', seenKeys: seenB });
assert(dupB.action === 'drop' && dupB.reason === 'DUPLICATE', 'Phone B suppressed duplicate flood frame');

// Phase 2: Tampered payload rejected before delivery at C
const tampered = { ...atB.nextFrame, payloadB64: bytesToBase64Url(utf8ToBytes('evil-tamper')) };
const badC = evaluateRoutedHop({ frame: tampered, myNodeId: nodeC, incomingMedium: 'wifi-direct', seenKeys: new Set() });
assert(badC.action === 'drop' && badC.reason === 'INVALID_SIGNATURE', 'Phone C rejected tampered ciphertext signature');

// Phone B cannot decrypt the E2EE sealed envelope addressed to C
const seenProbeB = new Set<string>();
const probeB = unsealDirectMessage({
  recipient: phoneB,
  wireOrEnvelope: sealed.wirePacket,
  contacts: [],
  seenEnvelopeIds: seenProbeB,
  transport: 'mesh',
  allowUnknownSender: true,
});
assert(!probeB.ok, 'Relay Phone B cannot decrypt sealed ciphertext meant for Phone C');

// Phase 3: C enters range of B and receives forwarded frame over Wi-Fi Direct
const seenC = new Set<string>();
const atC = evaluateRoutedHop({ frame: atB.nextFrame, myNodeId: nodeC, incomingMedium: 'wifi-direct', seenKeys: seenC });
assert(atC.action === 'deliver', 'Phone C delivered frame addressed to it');
if (atC.action !== 'deliver') process.exit(1);
const envelope = decodeWirePacket(bytesToUtf8(atC.payload));
assert(envelope !== null, 'Phone C decoded sealed envelope wire packet');
if (!envelope) process.exit(1);
const decrypted = unsealDirectMessage({
  recipient: phoneC,
  wireOrEnvelope: envelope,
  contacts: [],
  seenEnvelopeIds: new Set<string>(),
  transport: 'mesh',
  allowUnknownSender: true,
});
assert(decrypted.ok && decrypted.data.text === plaintext, 'Phone C decrypted exact plaintext (Phone B never saw plaintext)');

// Phase 4: C sends signed delivery receipt back to A (C -> B -> A)
const receipt = createDeliveryReceipt({
  frame: frameFromA,
  recipientNodeId: nodeC,
  recipientEd25519Public: phoneC.ed25519Public,
  recipientEd25519Private: phoneC.ed25519Private,
  hopsTaken: atC.hopsTaken,
  medium: 'wifi-direct',
});
const seenAckNonces = new Set<string>();
const ackNow = receipt.ackedAt;
assert(verifyDeliveryReceipt(receipt, nodeA, nodeC, { seenAckNonces, now: ackNow }).ok, 'Phone A verified Ed25519-signed delivery receipt from Phone C');
assert(!verifyDeliveryReceipt({ ...receipt, recipientNodeId: nodeB }, nodeA, nodeC, { now: ackNow }).ok, 'Forged receipt spoofing Phone B rejected');

// Phase 5: Replay & ephemeral rotation checks
const replayedAck = verifyDeliveryReceipt(receipt, nodeA, nodeC, { seenAckNonces, now: ackNow });
assert(!replayedAck.ok && replayedAck.reason === 'ACK_REPLAYED', 'Replayed ACK nonce rejected');
const staleAck = verifyDeliveryReceipt(receipt, nodeA, nodeC, { now: ackNow + 10 * 60 * 1000 });
assert(!staleAck.ok && staleAck.reason === 'ACK_TIMESTAMP_OUT_OF_WINDOW', 'Stale ACK outside ±5 min window rejected');
const tagT0 = deriveEphemeralRoutingTag(nodeA, ackNow);
const tagT1 = deriveEphemeralRoutingTag(nodeA, ackNow + 20 * 60 * 1000);
assert(tagT0 !== tagT1 && tagT0 !== nodeA, `Ephemeral routing tag rotated (${tagT0} -> ${tagT1})`);
const ephA = createEphemeralNodeId();
const ephB = createEphemeralNodeId();
assert(ephA !== ephB && ephA !== '00000000' && ephA !== 'ffffffff', 'Rotating ephemeral IDs are unique and valid');

console.log('\nALL 3-PHONE AIRPLANE-MODE MESH + PRIVACY HARDENING CHECKS PASSED (A -> B -> C + ACK C -> B -> A)');
