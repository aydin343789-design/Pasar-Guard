import {
  createChannelKeyPair,
  createSenderKey,
  decodeChannelInvite,
  decodeContactCard,
  decodeGroupInvite,
  decodeWirePacket,
  encodeChannelInvite,
  encodeContactCard,
  encodeGroupInvite,
  encodeWirePacket,
  generateIdentity,
  identityToCard,
  initDoubleRatchet,
  ratchetDecrypt,
  sealDirectMessage,
  sealGroupMessage,
  signChannelPost,
  unsealDirectMessage,
  unsealGroupMessage,
  verifyChannelPost,
} from './crypto';
import { base64UrlToBytes, bytesToBase64Url, bytesToHex, bytesToUtf8, utf8ToBytes } from './encoding';
import { BTP_MAX_FRAME_BYTES, BtpStreamSession } from './btpFraming';
import {
  createSignedDtnBundle,
  diffBundleInventory,
  DtnBundleStore,
  verifyDtnBundle,
} from './dtnBundle';
import {
  computeChannelHash,
  createDeliveryReceipt,
  createEphemeralNodeId,
  createRoutedFrame,
  decodeMeshHeader,
  deriveEphemeralRoutingTag,
  deriveNodeIdHex,
  encodeMeshHeader,
  evaluateRoutedHop,
  MESH_HEADER_BYTES,
  MeshFloodRouter,
  nodeIdToUint32,
  padMeshPayload,
  unpadMeshPayload,
  verifyDeliveryReceipt,
} from './meshRouter';
import { readCyrusEngagement } from './cyrus';
import { mergeConnectSnapshot } from './connectChat';
import { rankRelaysByRegionAndLatency } from './relayProbe';
import {
  clearMissedAlerts,
  formatAlertRouteLabel,
  markAllMissedAlertsRead,
  readMissedAlerts,
  recordMissedAlert,
} from './notifications';
import {
  buildCssFilter,
  findSlideAtTime,
  parseStoryboardJson,
  totalTimelineDuration,
} from './mediaStudio';
import {
  signChannelSubscription,
  signUsernameClaim,
  verifyChannelSubscription,
  verifyUsernameClaim,
} from './usernameRegistry';
import {
  getMissingChunkIndices,
  getTransferProgressPercent,
  PersistentDtnManager,
} from './persistentDtn';
import {
  HybridTransportCoordinator,
  rankRoutesForProfile,
} from './hybridTransport';
import {
  createEphemeralNostrKeyPair,
  NOSTR_EPHEMERAL_KIND,
  signNostrEvent,
  verifyNostrEvent,
} from './nostrRelay';
import {
  BLE_MAX_CHUNK_BYTES,
  BleChunkReassembler,
  splitBleChunks,
} from './bluetoothMesh';
import {
  clearRouteLog,
  getRouteLog,
  mapTransportToRoute,
  recordRouteLog,
} from './routeLog';
import { sha256 } from '@noble/hashes/sha2.js';
import type { Contact, SecurityTestResult } from './types';

function makeContactPair() {
  const alice = generateIdentity('آلیس');
  const bob = generateIdentity('باب');
  const aliceRatchet = initDoubleRatchet(alice, bob.ed25519Public, bob.x25519Public);
  const bobRatchet = initDoubleRatchet(bob, alice.ed25519Public, alice.x25519Public);
  const aliceAsContactForBob: Contact = {
    id: alice.id,
    displayName: alice.displayName,
    handle: alice.handle,
    avatarColor: alice.avatarColor,
    ed25519Public: alice.ed25519Public,
    x25519Public: alice.x25519Public,
    mailboxTag: alice.mailboxTag,
    verified: true,
    addedAt: Date.now(),
    ratchet: bobRatchet,
  };
  return { alice, bob, aliceRatchet, aliceAsContactForBob };
}

export function runAllSecurityTests(): SecurityTestResult[] {
  const results: SecurityTestResult[] = [];

  // Test 1: Tamper Rejection (Core Protection #1)
  {
    const t0 = performance.now();
    const { alice, bob, aliceRatchet, aliceAsContactForBob } = makeContactPair();
    const sealed = sealDirectMessage({
      sender: alice,
      recipientX25519Pub: bob.x25519Public,
      ratchet: aliceRatchet,
      msgId: 't-tamper-1',
      timestamp: Date.now(),
      text: 'قرار ساعت ۱۸ میدان انقلاب',
      transport: 'relay',
    });

    const env = decodeWirePacket(sealed.wirePacket)!;
    const ctBytes = base64UrlToBytes(env.ct);
    const beforeByte = ctBytes[Math.floor(ctBytes.length / 2)];
    ctBytes[Math.floor(ctBytes.length / 2)] = beforeByte ^ 0x01; // flip exactly 1 bit
    const afterByte = ctBytes[Math.floor(ctBytes.length / 2)];
    const tamperedWire = encodeWirePacket({ ...env, ct: bytesToBase64Url(ctBytes) });

    const outcome = unsealDirectMessage({
      recipient: bob,
      wireOrEnvelope: tamperedWire,
      contacts: [aliceAsContactForBob],
      seenEnvelopeIds: new Set(),
      transport: 'relay',
    });

    const passed = !outcome.ok && outcome.code === 'TAMPERED_ENVELOPE';
    results.push({
      id: 'tamper-rejection',
      stage: 'مرحله ۱ · هسته',
      title: 'دفع پیام دست‌کاری‌شده (ChaCha20-Poly1305 AEAD)',
      description: 'برعکس کردن دقیقاً ۱ بیت در میانه‌ی متن رمزشده‌ی بسته فرستنده مخفی و بررسی رد خودکار توسط گیرنده.',
      passed,
      durationMs: Math.max(0.2, Number((performance.now() - t0).toFixed(2))),
      details: [
        `طول بسته رمزشده: ${ctBytes.length} بایت`,
        `بیت دست‌کاری‌شده: 0x${beforeByte.toString(16).padStart(2, '0')} ← 0x${afterByte.toString(16).padStart(2, '0')}`,
        `نتیجه موتور: ${outcome.ok ? 'خطا! پیام پذیرفته شد' : `${outcome.code} — دور ریخته شد`}`,
      ],
    });
  }

  // Test 2: Unknown Sender Rejection (Core Protection #2)
  {
    const t0 = performance.now();
    const { bob, aliceAsContactForBob } = makeContactPair();
    const mallory = generateIdentity('ناشناس');
    const malloryRatchet = initDoubleRatchet(mallory, bob.ed25519Public, bob.x25519Public);

    const sealed = sealDirectMessage({
      sender: mallory,
      recipientX25519Pub: bob.x25519Public,
      ratchet: malloryRatchet,
      msgId: 't-unknown-1',
      timestamp: Date.now(),
      text: 'سلام از یک فرستنده ناشناس',
      transport: 'nearby',
    });

    const env = decodeWirePacket(sealed.wirePacket)!;
    const leaksSender = JSON.stringify(env).includes(mallory.ed25519Public) || JSON.stringify(env).includes(mallory.id);

    const outcome = unsealDirectMessage({
      recipient: bob,
      wireOrEnvelope: sealed.wirePacket,
      contacts: [aliceAsContactForBob], // Mallory is NOT in Bob's contacts
      seenEnvelopeIds: new Set(),
      transport: 'nearby',
    });

    const passed = !leaksSender && !outcome.ok && outcome.code === 'UNKNOWN_SENDER';
    results.push({
      id: 'unknown-sender',
      stage: 'مرحله ۱ · هسته',
      title: 'دفع فرستنده ناشناس و پنهان‌سازی هویت (Sealed Sender)',
      description: 'تضمین اینکه روی بسته بیرونی هیچ نشانی از فرستنده نیست و پس از باز شدن نیز پیام غیرمخاطبان دور ریخته می‌شود.',
      passed,
      durationMs: Math.max(0.2, Number((performance.now() - t0).toFixed(2))),
      details: [
        `نشت هویت روی لایه رله/شبکه: ${leaksSender ? 'ناموفق' : 'صفر (کاملاً مخفی)'}`,
        `کلید موقت یک‌بارمصرف: ${env.ep?.slice(0, 18)}…`,
        `نتیجه موتور: ${outcome.ok ? 'خطا! پیام پذیرفته شد' : `${outcome.code} — دور ریخته شد`}`,
      ],
    });
  }

  // Test 3: Replay Attack Protection (Core Protection #3)
  {
    const t0 = performance.now();
    const { alice, bob, aliceRatchet, aliceAsContactForBob } = makeContactPair();
    const seen = new Set<string>();

    const sealed = sealDirectMessage({
      sender: alice,
      recipientX25519Pub: bob.x25519Public,
      ratchet: aliceRatchet,
      msgId: 't-replay-1',
      timestamp: Date.now(),
      text: 'تأیید انتقال کلید جلسه',
      transport: 'relay',
    });

    const first = unsealDirectMessage({
      recipient: bob,
      wireOrEnvelope: sealed.wirePacket,
      contacts: [aliceAsContactForBob],
      seenEnvelopeIds: seen,
      transport: 'relay',
    });
    if (first.ok) {
      seen.add(first.data.envelopeId);
    }

    const second = unsealDirectMessage({
      recipient: bob,
      wireOrEnvelope: sealed.wirePacket,
      contacts: first.ok
        ? [{ ...aliceAsContactForBob, ratchet: first.data.nextRatchet }]
        : [aliceAsContactForBob],
      seenEnvelopeIds: seen,
      transport: 'relay',
    });

    const passed = first.ok && !second.ok && second.code === 'REPLAY_ATTACK';
    results.push({
      id: 'replay-protection',
      stage: 'مرحله ۱ · هسته',
      title: 'دفع حمله تکرار (Replay Guard)',
      description: 'تحویل موفق بسته معتبر در بار اول و رد فوری هنگام تزریق مجدد دقیقاً همان بایت‌ها.',
      passed,
      durationMs: Math.max(0.2, Number((performance.now() - t0).toFixed(2))),
      details: [
        `شناسه یکتای بسته: ${sealed.envelope.id}`,
        `تلاش اول: ${first.ok ? `موفق («${first.data.text}»)` : first.code}`,
        `تلاش دوم (تکراری): ${second.ok ? 'خطا! دوباره پذیرفته شد' : `${second.code} — دور ریخته شد`}`,
      ],
    });
  }

  // Test 4: Double Ratchet Forward Secrecy
  {
    const t0 = performance.now();
    const { alice, bob, aliceRatchet, aliceAsContactForBob } = makeContactPair();
    const m1 = sealDirectMessage({
      sender: alice,
      recipientX25519Pub: bob.x25519Public,
      ratchet: aliceRatchet,
      msgId: 't-dr-1',
      timestamp: Date.now(),
      text: 'سلام همیشگی',
      transport: 'nearby',
    });
    const m2 = sealDirectMessage({
      sender: alice,
      recipientX25519Pub: bob.x25519Public,
      ratchet: m1.nextRatchet,
      msgId: 't-dr-2',
      timestamp: Date.now() + 1000,
      text: 'سلام همیشگی', // identical plaintext
      transport: 'nearby',
      rotateDhBeforeSend: true,
    });

    const seen = new Set<string>();
    const r1 = unsealDirectMessage({
      recipient: bob,
      wireOrEnvelope: m1.wirePacket,
      contacts: [aliceAsContactForBob],
      seenEnvelopeIds: seen,
      transport: 'nearby',
    });
    let oldKeyBlocked = false;
    if (r1.ok) {
      seen.add(r1.data.envelopeId);
      const r2 = unsealDirectMessage({
        recipient: bob,
        wireOrEnvelope: m2.wirePacket,
        contacts: [{ ...aliceAsContactForBob, ratchet: r1.data.nextRatchet }],
        seenEnvelopeIds: seen,
        transport: 'nearby',
      });
      if (r2.ok) {
        // Attempt to decrypt message #1 again using advanced DH ratchet state
        try {
          ratchetDecrypt(
            r2.data.nextRatchet,
            { dh: aliceRatchet.dhSendPub, n: 0, pn: 0 },
            m1.envelope.n,
            m1.envelope.ct,
            utf8ToBytes('dm-in')
          );
          oldKeyBlocked = false;
        } catch {
          oldKeyBlocked = true;
        }
      }
    }

    const keysDiffer = m1.messageKeyHexPreview !== m2.messageKeyHexPreview;
    const cipherDiffers = m1.envelope.ct !== m2.envelope.ct;
    const passed = keysDiffer && cipherDiffers && oldKeyBlocked;

    results.push({
      id: 'double-ratchet',
      stage: 'مرحله ۲ · Ratchet',
      title: 'امنیت پیش‌رو و چرخش کلید Double Ratchet',
      description: 'ارسال دو پیام با متن دقیقاً یکسان، تأیید یک‌بارمصرف بودن کلید پیام، DH step و غیرقابل‌بازگشایی بودن پیام قبلی با وضعیت جدید.',
      passed,
      durationMs: Math.max(0.2, Number((performance.now() - t0).toFixed(2))),
      details: [
        `کلید پیام ۱: ${m1.messageKeyHexPreview}… (DH ${m1.proof.dhPubShort})`,
        `کلید پیام ۲: ${m2.messageKeyHexPreview}… (DH ${m2.proof.dhPubShort})`,
        `بازگشایی پیام قدیمی با کلید جدید: ${oldKeyBlocked ? 'مسدود (Forward Secrecy برقرار)' : 'ناموفق'}`,
      ],
    });
  }

  // Test 5: Group Sender Keys & Re-keying after member removal
  {
    const t0 = performance.now();
    const admin = generateIdentity('مدیر گروه');
    const groupId = 'grp-test-1';
    const keyV1 = createSenderKey(admin.displayName, 1);

    const beforeRotate = sealGroupMessage({
      groupId,
      senderKey: keyV1,
      sender: admin,
      msgId: 'g-1',
      timestamp: Date.now(),
      text: 'پیام قبل از چرخش کلید',
      transport: 'mesh',
    });
    const memberReadsV1 = unsealGroupMessage({
      groupId,
      senderKey: keyV1,
      wireOrEnvelope: beforeRotate.wirePacket,
      seenEnvelopeIds: new Set(),
      transport: 'mesh',
    });

    const keyV2 = createSenderKey(admin.displayName, 2); // rotated after removing ex-member
    const afterRotate = sealGroupMessage({
      groupId,
      senderKey: keyV2,
      sender: admin,
      msgId: 'g-2',
      timestamp: Date.now() + 500,
      text: 'پیام محرمانه بعد از حذف عضو',
      transport: 'mesh',
    });
    const exMemberReadsV2 = unsealGroupMessage({
      groupId,
      senderKey: keyV1,
      wireOrEnvelope: afterRotate.wirePacket,
      seenEnvelopeIds: new Set(),
      transport: 'mesh',
    });
    const activeMemberReadsV2 = unsealGroupMessage({
      groupId,
      senderKey: keyV2,
      wireOrEnvelope: afterRotate.wirePacket,
      seenEnvelopeIds: new Set(),
      transport: 'mesh',
    });

    const passed = memberReadsV1.ok && activeMemberReadsV2.ok && !exMemberReadsV2.ok;
    results.push({
      id: 'sender-keys',
      stage: 'مرحله ۳ · گروه',
      title: 'کلید گروهی (Sender Keys) و قطع دسترسی عضو حذف‌شده',
      description: 'پس از چرخش Sender Key از نسخه ۱ به ۲، عضو فعلی پیام را می‌خواند اما کلید قدیمی فوراً رد می‌شود.',
      passed,
      durationMs: Math.max(0.2, Number((performance.now() - t0).toFixed(2))),
      details: [
        `نسخه ۱ (${keyV1.keyId}): ${memberReadsV1.ok ? 'بازگشایی موفق' : 'خطا'}`,
        `نسخه ۲ (${keyV2.keyId}) برای عضو جدید: ${activeMemberReadsV2.ok ? 'بازگشایی موفق' : 'خطا'}`,
        `کلید قدیمی روی پیام جدید: ${exMemberReadsV2.ok ? 'خطا!' : `${exMemberReadsV2.code} — مسدود شد`}`,
      ],
    });
  }

  // Test 6: Channel Ed25519 Publisher Signature Verification
  {
    const t0 = performance.now();
    const channel = createChannelKeyPair();
    const signed = signChannelPost({
      channelId: channel.channelId,
      channelPubKey: channel.publicKey,
      channelPrivKey: channel.privateKey,
      msgId: 'ch-1',
      timestamp: Date.now(),
      text: 'نسخه جدید گره بدون سرور منتشر شد.',
      transport: 'relay',
    });

    const verifiedValid = verifyChannelPost({
      expectedPubKey: channel.publicKey,
      wireOrEnvelope: signed.wirePacket,
      seenEnvelopeIds: new Set(),
      transport: 'relay',
    });

    // Forge altered payload using same signature
    const env = decodeWirePacket(signed.wirePacket)!;
    const forgedBody = bytesToBase64Url(
      utf8ToBytes(
        JSON.stringify({
          channelId: channel.channelId,
          msgId: 'ch-1',
          ts: Date.now(),
          text: 'پیام جعلی تزریق‌شده توسط رله خرابکار!',
        })
      )
    );
    const verifiedForged = verifyChannelPost({
      expectedPubKey: channel.publicKey,
      wireOrEnvelope: encodeWirePacket({ ...env, ct: forgedBody }),
      seenEnvelopeIds: new Set(),
      transport: 'relay',
    });

    const passed = verifiedValid.ok && !verifiedForged.ok;
    results.push({
      id: 'channel-signature',
      stage: 'مرحله ۴ · کانال',
      title: 'امضای دیجیتال ناشر کانال (Ed25519)',
      description: 'تأیید صحت پست امضاشده‌ی ناشر توسط مشترک و رد فوری پستی که رله متن آن را تغییر داده است.',
      passed,
      durationMs: Math.max(0.2, Number((performance.now() - t0).toFixed(2))),
      details: [
        `کلید عمومی کانال: ${bytesToHex(base64UrlToBytes(channel.publicKey), 10)}…`,
        `پست امضاشده اصلی: ${verifiedValid.ok ? 'امضا تأیید شد' : 'خطا'}`,
        `پست دست‌کاری‌شده رله: ${verifiedForged.ok ? 'خطا! پذیرفته شد' : `${verifiedForged.code} — رد شد`}`,
      ],
    });
  }

  // Avatar sharing regression: avatars must survive all invite/card codecs.
  {
    const t0 = performance.now();
    const avatarUrl = 'data:image/jpeg;base64,' + 'A'.repeat(96);
    const identity = generateIdentity('عکس‌آزمایی');
    const profile = decodeContactCard(encodeContactCard({ ...identityToCard(identity), avatarUrl }));
    const group = decodeGroupInvite(encodeGroupInvite({
      v: 1, kind: 'group-invite', groupId: 'grp-123456789abc', title: 'گروه آزمایشی',
      avatarColor: '#123456', avatarUrl, senderKey: createSenderKey('آزمایش'), members: [],
    }));
    const channelKeys = createChannelKeyPair();
    const channel = decodeChannelInvite(encodeChannelInvite({
      v: 1, kind: 'channel-invite', channelId: channelKeys.channelId, title: 'کانال آزمایشی',
      avatarColor: '#123456', avatarUrl, channelPubKey: channelKeys.publicKey,
      estimatedSubscribers: 1,
    }));
    const passed = profile?.avatarUrl === avatarUrl && group?.avatarUrl === avatarUrl && channel?.avatarUrl === avatarUrl;
    results.push({
      id: 'avatar-invite-codecs',
      stage: 'مرحله ۵ · اشتراک‌گذاری',
      title: 'انتقال عکس پروفایل و گروه/کانال',
      description: 'کدک‌های کارت مخاطب و دعوت گروه و کانال باید عکسِ محدودشده را بدون حذف به گیرنده برسانند.',
      passed,
      durationMs: Math.max(0.2, Number((performance.now() - t0).toFixed(2))),
      details: [
        `پروفایل: ${profile?.avatarUrl === avatarUrl ? 'عکس حفظ شد' : 'عکس گم شد'}`,
        `گروه: ${group?.avatarUrl === avatarUrl ? 'عکس حفظ شد' : 'عکس گم شد'}`,
        `کانال: ${channel?.avatarUrl === avatarUrl ? 'عکس حفظ شد' : 'عکس گم شد'}`,
      ],
    });
  }

  // Test 8: Briar BTP-inspired 1,024-byte Encrypted Stream Framing & Key Rotation
  {
    const t0 = performance.now();
    const alice = generateIdentity('آلیس');
    const bob = generateIdentity('باب');
    const aliceBtp = BtpStreamSession.fromX25519({
      myX25519Private: base64UrlToBytes(alice.x25519Private),
      peerX25519Public: base64UrlToBytes(bob.x25519Public),
      isInitiator: true,
      rotateEveryFrames: 4,
    });
    const bobBtp = BtpStreamSession.fromX25519({
      myX25519Private: base64UrlToBytes(bob.x25519Private),
      peerX25519Public: base64UrlToBytes(alice.x25519Public),
      isInitiator: false,
      rotateEveryFrames: 4,
    });

    const largeText = 'ایران — قاب‌بندی جریانی امن BTP با حداکثر طول ۱۰۲۴ بایت. '.repeat(48);
    const largeBytes = utf8ToBytes(largeText);
    const frames = aliceBtp.encodeStream(largeBytes, true);
    const allBounded = frames.every((f) => f.length <= BTP_MAX_FRAME_BYTES);
    const reassembled = bobBtp.decodeStream(frames);
    const okReassembly = Boolean(reassembled && bytesToUtf8(reassembled) === largeText);

    // Replay attack must be rejected
    const replayed = bobBtp.decodeFrame(frames[0]);

    // Tampered frame must be rejected
    const freshFrame = aliceBtp.encodeFrame(utf8ToBytes('تست دستکاری'));
    const tampered = freshFrame.slice();
    tampered[tampered.length - 1] ^= 0xff;
    const tamperedResult = bobBtp.decodeFrame(tampered);

    // Epoch rotation must still decrypt cleanly on receiver
    const newEpoch = aliceBtp.rotateKey();
    const afterRotate = aliceBtp.encodeFrame(utf8ToBytes('پس از چرخش کلید'));
    const decodedAfterRotate = bobBtp.decodeFrame(afterRotate);

    const passed =
      frames.length >= 2 &&
      allBounded &&
      okReassembly &&
      replayed === null &&
      tamperedResult === null &&
      decodedAfterRotate !== null &&
      decodedAfterRotate.epoch === newEpoch;

    aliceBtp.destroy();
    bobBtp.destroy();

    results.push({
      id: 'briar-btp-framing',
      stage: 'مرحله ۶ · Briar BTP',
      title: 'قاب‌بندی جریانی BTP، سقف ۱۰۲۴ بایت و چرخش کلید',
      description: 'برش پیام بلند به قاب‌های رمزنگاری‌شده ≤۱۰۲۴ بایت با ChaCha20-Poly1305، رد بازپخش، رد دست‌کاری و چرخش دوره کلید.',
      passed,
      durationMs: Math.max(0.2, Number((performance.now() - t0).toFixed(2))),
      details: [
        `تعداد قاب‌های ساخته‌شده: ${frames.length} (سقف مجاز: ${BTP_MAX_FRAME_BYTES} بایت — ${allBounded ? 'رعایت شد' : 'نقض شد'})`,
        `بازسازی کامل پیام: ${okReassembly ? 'موفق' : 'خطا'}`,
        `بازپخش قاب تکراری: ${replayed === null ? 'رد شد' : 'خطا! پذیرفته شد'}`,
        `قاب دست‌کاری‌شده: ${tamperedResult === null ? 'رد شد' : 'خطا! پذیرفته شد'}`,
        `چرخش دوره کلید (Epoch ${newEpoch}): ${decodedAfterRotate ? 'موفق' : 'خطا'}`,
      ],
    });
  }

  // Test 9: Serval Rhizome-inspired Signed DTN Bundle Manifest & Anti-Entropy Diff
  {
    const t0 = performance.now();
    const alice = generateIdentity('آلیس');
    const store = new DtnBundleStore(50);

    const v1 = createSignedDtnBundle({
      identity: alice,
      logicalName: 'post-42',
      service: 'meshms',
      payload: utf8ToBytes('بستهٔ نسخه یک'),
      version: 1,
      priority: 2,
    });
    const v2 = createSignedDtnBundle({
      identity: alice,
      logicalName: 'post-42',
      service: 'meshms',
      payload: utf8ToBytes('بستهٔ نسخه دو به‌روزشده'),
      version: 2,
      priority: 2,
    });

    const addV2 = store.put(v2);
    const addDowngrade = store.put(v1); // Must reject stale version downgrade

    // Tampered payload must fail SHA-256 + manifest check
    const corruptedPayload = v2.payload.slice();
    corruptedPayload[0] ^= 0xaa;
    const corruptedCheck = verifyDtnBundle({ manifest: v2.manifest, payload: corruptedPayload });

    // Anti-entropy inventory diff should detect newer remote version
    const localMap = new Map([[v2.manifest.id, { version: 2, expiresAt: v2.manifest.expiresAt }]]);
    const wanted = diffBundleInventory(localMap, [
      { id: v2.manifest.id, version: 3, service: 'meshms', size: 12, expiresAt: v2.manifest.expiresAt },
      { id: v2.manifest.id, version: 2, service: 'meshms', size: 12, expiresAt: v2.manifest.expiresAt },
    ]);

    const passed =
      addV2.accepted &&
      !addDowngrade.accepted &&
      !corruptedCheck.ok &&
      wanted.length === 1 &&
      wanted[0] === v2.manifest.id;

    results.push({
      id: 'serval-rhizome-dtn',
      stage: 'مرحله ۷ · Serval DTN',
      title: 'مانیفست امضاشدهٔ DTN و همگام‌سازی ضدآنتروپی',
      description: 'امضای Ed25519 مانیفست بسته، بررسی هش SHA-256 محتوا، جلوگیری از بازگشت نسخه و تشخیص بسته‌های جدیدتر بین دو گره.',
      passed,
      durationMs: Math.max(0.2, Number((performance.now() - t0).toFixed(2))),
      details: [
        `BID ۲۵۶ بیتی: ${v2.manifest.id.slice(0, 16)}…`,
        `ثبت نسخه ۲: ${addV2.accepted ? 'پذیرفته شد' : 'خطا'} · رد بازگشت به نسخه ۱: ${!addDowngrade.accepted ? addDowngrade.reason : 'خطا'}`,
        `بررسی محتوای دست‌کاری‌شده: ${!corruptedCheck.ok ? corruptedCheck.reason : 'خطا'}`,
        `تفاوت موجودی (Anti-Entropy): ${wanted.length === 1 ? 'نسخه ۳ شناسایی شد' : 'خطا'}`,
      ],
    });
  }

  // Test 10: Meshtastic-inspired 16-Byte Header, Hop-Limit Flooding & Duplicate Suppression
  {
    const t0 = performance.now();
    const alice = generateIdentity('آلیس');
    const relayRouter = new MeshFloodRouter('bb001122');
    const originAddr = nodeIdToUint32(alice.id);

    const header = {
      destinationId: 0xffffffff,
      senderId: originAddr,
      packetId: 0x1234abcd,
      hopLimit: 3,
      hopStart: 3,
      wantAck: true,
      viaRelay: false,
      channelHash: computeChannelHash('pasargad-mesh'),
      nextHop: 0,
      relayNode: originAddr & 0xff,
    };

    const encoded = encodeMeshHeader(header);
    const decoded = decodeMeshHeader(encoded);
    const firstPass = decoded ? relayRouter.processIncoming(decoded, 'webrtc-btp', 'آلیس') : null;
    const duplicatePass = decoded ? relayRouter.processIncoming(decoded, 'ws-relay', 'آلیس') : null;
    const zeroHopPass = decoded
      ? relayRouter.processIncoming({ ...decoded, packetId: decoded.packetId + 1, hopLimit: 0 }, 'mqtt')
      : null;

    const passed =
      encoded.length === MESH_HEADER_BYTES &&
      decoded !== null &&
      decoded.packetId === header.packetId &&
      firstPass?.action === 'deliver_and_forward' &&
      firstPass.updatedHeader?.hopLimit === 2 &&
      duplicatePass?.action === 'drop_duplicate' &&
      zeroHopPass?.action === 'deliver_only';

    results.push({
      id: 'meshtastic-flood-router',
      stage: 'مرحله ۸ · Meshtastic',
      title: 'سربرگ ۱۶ بایتی، سقف جهش و جلوگیری از طوفان بسته',
      description: 'کدگذاری دودویی سربرگ ۱۶ بایتی، کاهش hopLimit، توقف بازپخش در hop=0 و حذف بسته‌های تکراری (senderId, packetId).',
      passed,
      durationMs: Math.max(0.2, Number((performance.now() - t0).toFixed(2))),
      details: [
        `طول سربرگ دودویی: ${encoded.length} بایت`,
        `عبور اول: ${firstPass?.action} · hopLimit بعدی: ${firstPass?.updatedHeader?.hopLimit}`,
        `بسته تکراری از مسیر دوم: ${duplicatePass?.action === 'drop_duplicate' ? 'حذف شد' : 'خطا'}`,
        `بسته با hopLimit=0: ${zeroHopPass?.action === 'deliver_only' ? 'فقط تحویل محلی (بدون بازپخش)' : 'خطا'}`,
      ],
    });
  }

  // Test 11: Zemzeme / Bitchat-inspired Nostr NIP-01 Ephemeral Schnorr Relay Events
  {
    const t0 = performance.now();
    const keys = createEphemeralNostrKeyPair();
    const ev = signNostrEvent({
      privateKeyHex: keys.privateKeyHex,
      mailboxTag: 'deadbeefcafebabe',
      ciphertextPayload: 'GEREH1:blinded-e2ee-test-payload',
      kind: NOSTR_EPHEMERAL_KIND,
    });

    const validOk = verifyNostrEvent(ev);
    const tamperedContentOk = verifyNostrEvent({ ...ev, content: 'GEREH1:tampered' });
    const tamperedSigBytes = ev.sig.slice(0, -2) + (ev.sig.endsWith('00') ? 'ff' : '00');
    const tamperedSigOk = verifyNostrEvent({ ...ev, sig: tamperedSigBytes });

    const passed = validOk && !tamperedContentOk && !tamperedSigOk && ev.kind === NOSTR_EPHEMERAL_KIND;

    results.push({
      id: 'zemzeme-nostr-nip01',
      stage: 'مرحله ۹ · Zemzeme / Nostr',
      title: 'رویداد موقت Nostr (NIP-01) با امضای Schnorr secp256k1',
      description: 'ساخت کلید یک‌بارمصرف ناشناس، محاسبه ID استاندارد NIP-01، امضای BIP-340 Schnorr و رد رویدادهای دست‌کاری‌شده.',
      passed,
      durationMs: Math.max(0.2, Number((performance.now() - t0).toFixed(2))),
      details: [
        `کلید عمومی موقت (secp256k1): ${ev.pubkey.slice(0, 16)}…`,
        `kind موقت: ${ev.kind} · برچسب کور صندوق: t=${ev.tags[0][1]}`,
        `اعتبارسنجی رویداد اصلی: ${validOk ? 'موفق' : 'خطا'}`,
        `رد تغییر متن: ${!tamperedContentOk ? 'رد شد' : 'خطا'} · رد تغییر امضا: ${!tamperedSigOk ? 'رد شد' : 'خطا'}`,
      ],
    });
  }

  // Test 12: Offline Encrypted File Transfer (BTP <= 1024B + SHA-256 + DTN Bundle)
  {
    const t0 = performance.now();
    const alice = generateIdentity('آلیس');
    const bob = generateIdentity('باب');
    const senderBtp = BtpStreamSession.fromX25519({
      myX25519Private: base64UrlToBytes(alice.x25519Private),
      peerX25519Public: base64UrlToBytes(bob.x25519Public),
      isInitiator: true,
      rotateEveryFrames: 8,
    });
    const receiverBtp = BtpStreamSession.fromX25519({
      myX25519Private: base64UrlToBytes(bob.x25519Private),
      peerX25519Public: base64UrlToBytes(alice.x25519Public),
      isInitiator: false,
      rotateEveryFrames: 8,
    });

    // Deterministic synthetic binary file payload (3,500 bytes)
    const fileBytes = new Uint8Array(3500);
    for (let i = 0; i < fileBytes.length; i++) fileBytes[i] = (i * 37 + 13) & 0xff;
    const expectedHash = bytesToHex(sha256(fileBytes), 32);

    const encryptedFrames = senderBtp.encodeStream(fileBytes, true);
    const allWithinBtpLimit = encryptedFrames.every((f) => f.length <= BTP_MAX_FRAME_BYTES);
    const restoredFile = receiverBtp.decodeStream(encryptedFrames);
    const restoredHash = restoredFile ? bytesToHex(sha256(restoredFile), 32) : '';

    // Also seal the file inside a signed Serval DTN bundle for offline store-and-forward
    const dtnBundle = createSignedDtnBundle({
      identity: alice,
      logicalName: 'offline-file-01.bin',
      service: 'asset',
      payload: fileBytes,
      version: 1,
      priority: 1,
    });
    const dtnValid = verifyDtnBundle(dtnBundle);
    const corrupted = fileBytes.slice();
    corrupted[123] ^= 0x01;
    const dtnCorrupted = verifyDtnBundle({ manifest: dtnBundle.manifest, payload: corrupted });

    senderBtp.destroy();
    receiverBtp.destroy();

    const passed =
      allWithinBtpLimit &&
      encryptedFrames.length >= 4 &&
      restoredFile !== null &&
      restoredFile.length === fileBytes.length &&
      restoredHash === expectedHash &&
      dtnValid.ok &&
      !dtnCorrupted.ok;

    results.push({
      id: 'offline-file-btp-dtn',
      stage: 'مرحله ۱۰ · فایل آفلاین',
      title: 'رمزنگاری، تکه‌تکه‌کردن و بازسازی فایل آفلاین (BTP + DTN)',
      description: 'انتقال فایل باینری ۳.۵ کیلوبایتی به‌صورت قاب‌های رمزنگاری‌شده ≤۱۰۲۴ بایت با بررسی هش SHA-256 و بسته‌بندی امضاشده DTN.',
      passed,
      durationMs: Math.max(0.2, Number((performance.now() - t0).toFixed(2))),
      details: [
        `تعداد قاب‌های رمزنگاری‌شده فایل: ${encryptedFrames.length} (سقف ${BTP_MAX_FRAME_BYTES} بایت)`,
        `تطابق هش SHA-256 فایل بازسازی‌شده: ${restoredHash === expectedHash ? 'دقیقاً یکسان' : 'عدم تطابق'}`,
        `بسته امضاشده DTN: ${dtnValid.ok ? 'معتبر' : 'خطا'} · رد فایل دست‌کاری‌شده: ${!dtnCorrupted.ok ? dtnCorrupted.reason : 'خطا'}`,
      ],
    });
  }

  // Test 13: Bluetooth LE GATT MTU-Safe 180-Byte Chunk Splitting & Out-of-Order Reassembly
  {
    const t0 = performance.now();
    const { alice, bob, aliceRatchet } = makeContactPair();
    const sealed = sealDirectMessage({
      sender: alice,
      recipientX25519Pub: bob.x25519Public,
      ratchet: aliceRatchet,
      msgId: 't-ble-1',
      timestamp: Date.now(),
      text: 'پیام رمزنگاری‌شده‌ی آزمایشی از طریق بلوتوث کم‌مصرف (BLE GATT) با بیش از یک بسته MTU '.repeat(5),
      transport: 'mesh',
    });

    const wireBytes = utf8ToBytes(sealed.wirePacket);
    const chunks = splitBleChunks(wireBytes, 0x20260401);
    const allMtuSafe = chunks.every((c) => c.length <= BLE_MAX_CHUNK_BYTES);

    // Deliver chunks intentionally out of order (reverse) to verify reassembler
    const reassembler = new BleChunkReassembler();
    let recovered: Uint8Array | null = null;
    for (let i = chunks.length - 1; i >= 0; i--) {
      const maybe = reassembler.push(chunks[i]);
      if (maybe) recovered = maybe;
    }

    const oversizedRejected = reassembler.push(new Uint8Array(BLE_MAX_CHUNK_BYTES + 1)) === null;
    const recoveredWire = recovered ? bytesToUtf8(recovered) : '';
    const passed =
      chunks.length >= 2 &&
      allMtuSafe &&
      recoveredWire === sealed.wirePacket &&
      oversizedRejected;

    results.push({
      id: 'ble-gatt-chunking',
      stage: 'مرحله ۱۱ · بلوتوث BLE',
      title: 'قاب‌بندی ۱۸۰ بایتی BLE GATT و بازسازی غیرترتیبی',
      description: 'برش بسته رمزنگاری‌شده GEREH1 به قاب‌های ایمن برای MTU بلوتوث، دریافت خارج از ترتیب، بازسازی بایت‌به‌بایت و رد قاب بزرگ‌تر از حد مجاز.',
      passed,
      durationMs: Math.max(0.2, Number((performance.now() - t0).toFixed(2))),
      details: [
        `حجم بسته رمزشده: ${wireBytes.length} بایت → ${chunks.length} قاب BLE (سقف ${BLE_MAX_CHUNK_BYTES} بایت)`,
        `بازسازی پس از دریافت معکوس: ${recoveredWire === sealed.wirePacket ? 'دقیقاً مطابق اصل' : 'خطا'}`,
        `رد قاب بزرگ‌تر از MTU: ${oversizedRejected ? 'رد شد' : 'خطا'}`,
      ],
    });
  }

  // Test 14: Route Logger Accuracy & Transport Mapping
  {
    const t0 = performance.now();
    clearRouteLog();
    const mappedOk =
      mapTransportToRoute('mesh') === 'wifi-lan' &&
      mapTransportToRoute('bluetooth') === 'bluetooth' &&
      mapTransportToRoute('worker') === 'worker' &&
      mapTransportToRoute('nostr') === 'nostr' &&
      mapTransportToRoute('ws-relay') === 'ws-relay' &&
      mapTransportToRoute('dtn') === 'dtn' &&
      mapTransportToRoute('nearby') === 'broadcast' &&
      mapTransportToRoute('manual') === 'manual' &&
      mapTransportToRoute('relay') === 'mqtt';

    recordRouteLog({
      direction: 'send',
      route: 'wifi-lan',
      outcome: 'relayed',
      envelopeId: 'env-test-wifi-001',
      chatTitle: 'آلیس',
      payloadKind: 'file',
      sizeBytes: 1024,
      cipher: 'BTP ChaCha20-Poly1305',
    });
    recordRouteLog({
      direction: 'send',
      route: 'worker',
      outcome: 'delivered',
      envelopeId: 'env-test-worker-002',
      chatTitle: 'باب',
      payloadKind: 'text',
      sizeBytes: 312,
      cipher: 'ChaCha20-Poly1305',
    });
    recordRouteLog({
      direction: 'receive',
      route: 'bluetooth',
      outcome: 'delivered',
      envelopeId: 'env-test-ble-003',
      chatTitle: 'آلیس',
      payloadKind: 'text',
      sizeBytes: 420,
      cipher: 'BLE GATT + Double Ratchet',
    });

    const entries = getRouteLog();
    const latestFirst = entries.length === 3 && entries[0].route === 'bluetooth' && entries[1].route === 'worker' && entries[2].route === 'wifi-lan';
    clearRouteLog();
    const clearedOk = getRouteLog().length === 0;

    const passed = mappedOk && latestFirst && clearedOk;
    results.push({
      id: 'route-log-accuracy',
      stage: 'مرحله ۱۲ · لاگ مسیر',
      title: 'ثبت دقیق مسیرهای ارسال و دریافت (رله، ورکر، آفلاین)',
      description: 'تطابق نگاشت مسیرها، ثبت جهت و وضعیت تحویل برای وای‌فای/ورکر/بلوتوث و ترتیب زمانی جدیدترین به قدیمی‌ترین.',
      passed,
      durationMs: Math.max(0.2, Number((performance.now() - t0).toFixed(2))),
      details: [
        `نگاشت دقیق ۹ مسیر ارتباطی: ${mappedOk ? 'موفق' : 'خطا'}`,
        `ثبت و ترتیب معکوس زمانی (۳ ورودی): ${latestFirst ? 'موفق' : 'خطا'}`,
        `پاک‌سازی کامل گزارش: ${clearedOk ? 'موفق' : 'خطا'}`,
      ],
    });
  }

  // Test 15: Real A -> B -> C Sealed Multi-Hop Relay (Intermediate Node Cannot Read Plaintext)
  {
    const t0 = performance.now();
    const { alice: nodeA, bob: nodeC, aliceRatchet: aToCRatchet, aliceAsContactForBob: aForC } = makeContactPair();
    const nodeB = generateIdentity('گره واسط B');
    const secretText = 'پیام محرمانه A به C از طریق گره واسط B بدون اینترنت';

    const sealed = sealDirectMessage({
      sender: nodeA,
      recipientX25519Pub: nodeC.x25519Public,
      ratchet: aToCRatchet,
      msgId: 't-multihop-1',
      timestamp: Date.now(),
      text: secretText,
      transport: 'mesh',
    });

    const frameAtA = createRoutedFrame({
      sourceNodeId: nodeA.id,
      targetNodeId: nodeC.id,
      senderEd25519Public: nodeA.ed25519Public,
      senderEd25519Private: nodeA.ed25519Private,
      opaquePayload: utf8ToBytes(sealed.wirePacket),
      originMedium: 'ble-gatt',
      hopLimit: 3,
    });

    // Intermediate node B verifies signature, cannot read plaintext, and forwards to C
    const seenAtB = new Set<string>();
    const hopB = evaluateRoutedHop({
      frame: frameAtA,
      myNodeId: nodeB.id,
      incomingMedium: 'ble-gatt',
      seenKeys: seenAtB,
    });

    let bCanDecrypt = false;
    let cReceivedText = '';
    let cHops = 0;
    if (hopB.action === 'forward') {
      const bTry = unsealDirectMessage({
        recipient: nodeB,
        wireOrEnvelope: sealed.wirePacket,
        contacts: [],
        seenEnvelopeIds: new Set(),
        transport: 'mesh',
      });
      bCanDecrypt = bTry.ok;

      // Node C receives forwarded frame from B
      const seenAtC = new Set<string>();
      const hopC = evaluateRoutedHop({
        frame: hopB.nextFrame,
        myNodeId: nodeC.id,
        incomingMedium: 'wifi-direct',
        seenKeys: seenAtC,
      });
      if (hopC.action === 'deliver') {
        cHops = hopC.hopsTaken;
        const wireAtC = bytesToUtf8(hopC.payload);
        const cOpen = unsealDirectMessage({
          recipient: nodeC,
          wireOrEnvelope: wireAtC,
          contacts: [aForC],
          seenEnvelopeIds: new Set(),
          transport: 'mesh',
        });
        if (cOpen.ok) cReceivedText = cOpen.data.text;
      }
    }

    const passed =
      hopB.action === 'forward' &&
      hopB.nextFrame.hopLimit === 2 &&
      !bCanDecrypt &&
      cReceivedText === secretText &&
      cHops === 2;

    results.push({
      id: 'multihop-a-b-c-sealed',
      stage: 'مرحله ۱۳ · مش چندمرحله‌ای',
      title: 'انتقال واقعی A ← B ← C با رمزنگاری سرتاسری و کوربودن واسط',
      description: 'گره واسط B امضا و TTL بسته را بررسی کرده، hopLimit را کم می‌کند و بدون توانایی خواندن متن آن را به C می‌رساند.',
      passed,
      durationMs: Math.max(0.2, Number((performance.now() - t0).toFixed(2))),
      details: [
        `تصمیم گره واسط B: ${hopB.action} (hopLimit بعدی: ${hopB.action === 'forward' ? hopB.nextFrame.hopLimit : '—'})`,
        `دسترسی گره B به متن پیام: ${bCanDecrypt ? 'نشت!' : 'صفر (کاملاً رمزنگاری‌شده)'}`,
        `دریافت و رمزگشایی در مقصد C: ${cReceivedText === secretText ? `موفق (${cHops} جهش)` : 'خطا'}`,
      ],
    });
  }

  // Test 16: Node B Crash/Restart Persistence Recovery (Store-and-Forward)
  {
    const t0 = performance.now();
    const nodeA = generateIdentity('آلیس');
    const storeBeforeRestart = new PersistentDtnManager();
    const validBundle = createSignedDtnBundle({
      identity: nodeA,
      logicalName: 'reboot-test-1',
      service: 'meshms',
      payload: utf8ToBytes('GEREH1:persisted-encrypted-payload'),
      version: 1,
      priority: 3,
      ttlMs: 3600_000,
    });
    const addRes = storeBeforeRestart.putBundle(validBundle);
    storeBeforeRestart.enqueueOutbox({
      envelopeId: 'env-persist-01',
      mailboxTag: 'mb-target-c',
      wire: 'GEREH1:queued-cipher',
      priority: 2,
      policy: 'keep-until-ack',
    });

    // Simulate closing/restarting app by serializing to JSON and loading a brand-new manager
    const serialized = JSON.stringify(storeBeforeRestart.exportSnapshot());
    const storeAfterRestart = new PersistentDtnManager();
    const restored = storeAfterRestart.importSnapshot(JSON.parse(serialized));
    const gotBundle = storeAfterRestart.getBundle(validBundle.manifest.id);
    const dueItems = storeAfterRestart.getDueOutbox();

    const passed =
      addRes.accepted &&
      restored.restoredBundles === 1 &&
      restored.restoredOutbox === 1 &&
      Boolean(gotBundle) &&
      dueItems.length === 1 &&
      dueItems[0].envelopeId === 'env-persist-01';

    results.push({
      id: 'dtn-restart-recovery',
      stage: 'مرحله ۱۴ · بازیابی ری‌استارت',
      title: 'ذخیره دائمی و بازیابی صف DTN پس از بسته‌شدن/ری‌استارت',
      description: 'ذخیره بسته امضاشده و صف ارسال، شبیه‌سازی قطع کامل برنامه، بازیابی در نمونه جدید و حفظ وضعیت تحویل‌نشده‌ها.',
      passed,
      durationMs: Math.max(0.2, Number((performance.now() - t0).toFixed(2))),
      details: [
        `بسته‌های بازیابی‌شده: ${restored.restoredBundles}`,
        `پیام‌های صف بازیابی‌شده: ${restored.restoredOutbox}`,
        `اعتبارسنجی مجدد امضا پس از بازیابی: ${gotBundle ? 'موفق' : 'خطا'}`,
      ],
    });
  }

  // Test 17: Interrupted File Transfer Resume From Last Confirmed Chunk
  {
    const t0 = performance.now();
    const manager = new PersistentDtnManager();
    const cp0 = manager.initTransfer({
      transferId: 'xf-resume-01',
      direction: 'receive',
      medium: 'wifi-lan',
      totalBytes: 5000,
      chunkSize: 1000, // 5 chunks (0..4)
      expectedSha256: 'abc123',
    });
    manager.markChunkComplete(cp0.transferId, 0);
    manager.markChunkComplete(cp0.transferId, 1);
    manager.markChunkComplete(cp0.transferId, 2);
    manager.pauseTransfer(cp0.transferId);

    // Reload after disconnect and confirm only chunks 3 and 4 remain
    const reloaded = new PersistentDtnManager();
    reloaded.importSnapshot(manager.exportSnapshot());
    const afterDrop = reloaded.getTransfer(cp0.transferId)!;
    const missing = getMissingChunkIndices(afterDrop);
    const pctMid = getTransferProgressPercent(afterDrop);

    reloaded.markChunkComplete(cp0.transferId, 3);
    const done = reloaded.markChunkComplete(cp0.transferId, 4)!;
    const passed =
      missing.length === 2 &&
      missing[0] === 3 &&
      missing[1] === 4 &&
      pctMid === 60 &&
      done.status === 'completed' &&
      getTransferProgressPercent(done) === 100;

    results.push({
      id: 'resumable-transfer-checkpoint',
      stage: 'مرحله ۱۵ · ادامه انتقال',
      title: 'ادامه انتقال فایل از آخرین تکه تأییدشده پس از قطع ارتباط',
      description: 'ذخیره وضعیت تکه‌های دریافت‌شده (۰ تا ۲ از ۵)، شبیه‌سازی قطع ارتباط و ارسال فقط تکه‌های باقی‌مانده (۳ و ۴).',
      passed,
      durationMs: Math.max(0.2, Number((performance.now() - t0).toFixed(2))),
      details: [
        `پیشرفت قبل از قطع: ${pctMid}٪ · تکه‌های باقی‌مانده: [${missing.join(', ')}]`,
        `وضعیت نهایی پس از ادامه: ${done.status} (${getTransferProgressPercent(done)}٪)`,
      ],
    });
  }

  // Test 18: Multi-Path Duplicate Delivery Suppression (Exactly-Once)
  {
    const t0 = performance.now();
    const coord = new HybridTransportCoordinator();
    const first = coord.claimIncomingEnvelope('env-multipath-99'); // via BLE
    const second = coord.claimIncomingEnvelope('env-multipath-99'); // via Wi-Fi Direct
    const third = coord.claimIncomingEnvelope('env-multipath-99'); // via WS Relay
    const passed = first && !second && !third && coord.getDuplicatesBlocked() === 2;

    results.push({
      id: 'multipath-single-delivery',
      stage: 'مرحله ۱۶ · ضدتکرار چندمسیره',
      title: 'دریافت یک‌باره پیام هنگام رسیدن از چند مسیر (BLE + Wi-Fi + Relay)',
      description: 'وقتی همان بسته از سه مسیر هم‌زمان وارد می‌شود، گیرنده فقط یک نسخه را می‌پذیرد و دو نسخه دیگر را مسدود می‌کند.',
      passed,
      durationMs: Math.max(0.2, Number((performance.now() - t0).toFixed(2))),
      details: [
        `ورود اول (BLE): ${first ? 'پذیرفته شد' : 'خطا'}`,
        `ورود دوم (Wi-Fi Direct): ${!second ? 'رد شد' : 'خطا'} · ورود سوم (Relay): ${!third ? 'رد شد' : 'خطا'}`,
        `تعداد کل تکراری‌های مسدودشده: ${coord.getDuplicatesBlocked()}`,
      ],
    });
  }

  // Test 19: Loop Prevention, Hop Exhaustion & Expired TTL Guards
  {
    const t0 = performance.now();
    const nodeA = generateIdentity('A');
    const nodeB = generateIdentity('B');
    const now = Date.now();
    const frame = createRoutedFrame({
      sourceNodeId: nodeA.id,
      targetNodeId: 'deadbeef',
      senderEd25519Public: nodeA.ed25519Public,
      senderEd25519Private: nodeA.ed25519Private,
      opaquePayload: utf8ToBytes('cipher'),
      originMedium: 'ble-gatt',
      hopLimit: 1,
      ttlMs: 1000,
      now,
    });

    // Loop back to sender A must be rejected
    const loopRes = evaluateRoutedHop({
      frame,
      myNodeId: nodeA.id,
      incomingMedium: 'ble-gatt',
      seenKeys: new Set(),
      now,
    });

    // Expired TTL must be rejected
    const expiredRes = evaluateRoutedHop({
      frame,
      myNodeId: nodeB.id,
      incomingMedium: 'wifi-direct',
      seenKeys: new Set(),
      now: now + 5000,
    });

    // HopLimit = 0 for non-target must be dropped
    const exhaustedRes = evaluateRoutedHop({
      frame: { ...frame, hopLimit: 0 },
      myNodeId: nodeB.id,
      incomingMedium: 'wifi-direct',
      seenKeys: new Set(),
      now,
    });

    const passed =
      loopRes.action === 'drop' && loopRes.reason === 'LOOP_DETECTED' &&
      expiredRes.action === 'drop' && expiredRes.reason === 'TTL_EXPIRED' &&
      exhaustedRes.action === 'drop' && exhaustedRes.reason === 'HOP_LIMIT_EXHAUSTED';

    results.push({
      id: 'mesh-loop-ttl-guards',
      stage: 'مرحله ۱۷ · ضدچرخش و TTL',
      title: 'جلوگیری از چرخش بی‌پایان، پایان Hop Limit و انقضای TTL',
      description: 'رد خودکار بسته بازگشتی به گره مبدأ (Loop)، رد بسته منقضی‌شده و توقف بازپخش در hopLimit=0.',
      passed,
      durationMs: Math.max(0.2, Number((performance.now() - t0).toFixed(2))),
      details: [
        `تشخیص چرخش (Loop): ${loopRes.action === 'drop' ? loopRes.reason : 'خطا'}`,
        `رد TTL منقضی‌شده: ${expiredRes.action === 'drop' ? expiredRes.reason : 'خطا'}`,
        `پایان Hop Limit: ${exhaustedRes.action === 'drop' ? exhaustedRes.reason : 'خطا'}`,
      ],
    });
  }

  // Test 20: Hybrid Route Priority Ranking & Next-Hop Link Quality Scoring
  {
    const t0 = performance.now();
    const allAvailable = new Set<'bluetooth' | 'wifi-direct' | 'wifi-lan' | 'broadcast' | 'ws-relay' | 'mqtt' | 'nostr' | 'worker' | 'dtn'>([
      'bluetooth', 'wifi-direct', 'wifi-lan', 'broadcast', 'ws-relay', 'mqtt', 'nostr', 'worker', 'dtn',
    ]);
    const fileOrder = rankRoutesForProfile('file', allAvailable);
    const discoveryOrder = rankRoutesForProfile('discovery', allAvailable);

    const router = new MeshFloodRouter('aabbccdd');
    router.updateNodeMetrics('11111111', 'ble-gatt', { hopDistance: 2, stabilityScore: 55 });
    router.updateNodeMetrics('22222222', 'wifi-direct', { hopDistance: 1, stabilityScore: 95 });
    const best = router.selectBestNextHop();
    const alternates = router.selectAlternateRoutes('wifi-direct');
    const noRssiLogged = !('rssiDbm' in (best || {}));

    const passed =
      fileOrder[0] === 'wifi-direct' &&
      fileOrder[1] === 'wifi-lan' &&
      fileOrder[fileOrder.length - 1] === 'bluetooth' &&
      discoveryOrder[0] === 'bluetooth' &&
      best?.nodeId === '22222222' &&
      alternates.some((n) => n.nodeId === '11111111') &&
      noRssiLogged;

    results.push({
      id: 'hybrid-route-scoring',
      stage: 'مرحله ۱۸ · انتخاب هوشمند مسیر',
      title: 'انتخاب خودکار بهترین مسیر ترکیبی بدون ثبت RSSI',
      description: 'اولویت BLE برای کشف دستگاه، Wi-Fi Direct برای فایل حجیم و امتیازدهی گره بعدی بر اساس فاصله جهش و پایداری (بدون ثبت RSSI هر دستگاه).',
      passed,
      durationMs: Math.max(0.2, Number((performance.now() - t0).toFixed(2))),
      details: [
        `اولین مسیر فایل حجیم: ${fileOrder[0]} ← سپس ${fileOrder[1]} (بلوتوث آخرین اولویت)`,
        `اولین مسیر کشف همتا: ${discoveryOrder[0]}`,
        `بهترین گره بعدی: ${best?.nodeId} (${best?.medium}) · حذف RSSI: ${noRssiLogged ? 'تأیید شد' : 'خطا'}`,
      ],
    });
  }

  // Test 21: Signed Unique Username Claims & Channel Subscription Verification
  {
    const t0 = performance.now();
    const alice = generateIdentity('آلیس');
    const bob = generateIdentity('باب');
    const claimA = signUsernameClaim(alice, '@Aydin.IR');
    const claimOk = claimA.username === 'aydin.ir' && verifyUsernameClaim(claimA);
    const spoofed = { ...claimA, ed25519Public: bob.ed25519Public };
    const spoofRejected = !verifyUsernameClaim(spoofed);

    const subOn = signChannelSubscription(alice, 'ch-pasargad-public', true, Date.now());
    const subOff = signChannelSubscription(alice, 'ch-pasargad-public', false, Date.now() + 10);
    const subOk = verifyChannelSubscription(subOn) && verifyChannelSubscription(subOff);
    const subSpoofRejected = !verifyChannelSubscription({ ...subOn, active: false });

    const passed = claimOk && spoofRejected && subOk && subSpoofRejected;
    results.push({
      id: 'username-and-chsub-crypto',
      stage: 'مرحله ۱۹ · شناسه یکتا و اشتراک',
      title: 'اعتبارسنجی رمزنگاری‌شدهٔ شناسه کاربری یکتا و اشتراک کانال',
      description: 'امضای Ed25519 روی ثبت شناسه کاربری و رویداد اشتراک کانال، رد جعل امضا و تغییر وضعیت.',
      passed,
      durationMs: Math.max(0.2, Number((performance.now() - t0).toFixed(2))),
      details: [
        `نرمال‌سازی و تأیید امضای شناسه (@Aydin.IR -> aydin.ir): ${claimOk ? 'موفق' : 'خطا'}`,
        `رد جعل شناسه توسط کلید عمومی دیگر: ${spoofRejected ? 'موفق' : 'خطا'}`,
        `تأیید امضای اشتراک/لغو اشتراک و رد دستکاری: ${subOk && subSpoofRejected ? 'موفق' : 'خطا'}`,
      ],
    });
  }

  // Test 22: Iranstagram Real Follower/Following Deduplication
  {
    const t0 = performance.now();
    const creator = generateIdentity('خالق');
    const fan1 = generateIdentity('کاربر ۱');
    const fan2 = generateIdentity('کاربر ۲');
    const now = Date.now();
    const eng = readCyrusEngagement([
      { issuer: fan1.ed25519Public, meshId: 'm1', event: { type: 'follow', targetAuthor: creator.ed25519Public, active: true, createdAt: now } },
      { issuer: fan1.ed25519Public, meshId: 'm2', event: { type: 'follow', targetAuthor: creator.ed25519Public, active: true, createdAt: now + 5 } },
      { issuer: fan2.ed25519Public, meshId: 'm3', event: { type: 'follow', targetAuthor: creator.ed25519Public, active: true, createdAt: now + 6 } },
      { issuer: fan2.ed25519Public, meshId: 'm4', event: { type: 'follow', targetAuthor: creator.ed25519Public, active: false, createdAt: now + 10 } },
    ]);
    const creatorFollowers = eng.followers.get(creator.ed25519Public)?.size || 0;
    const fan1Following = eng.following.get(fan1.ed25519Public)?.size || 0;
    const fan2Following = eng.following.get(fan2.ed25519Public)?.size || 0;
    const passed = creatorFollowers === 1 && fan1Following === 1 && fan2Following === 0;
    results.push({
      id: 'iranstagram-follow-counts',
      stage: 'مرحله ۲۰ · ایران‌ستاگرام',
      title: 'شمارش واقعی و بدون تکرار دنبال‌کننده‌ها',
      description: 'رویداد دنبال‌کردن تکراری دوبار شمرده نمی‌شود و لغو دنبال‌کردن بلافاصله تعداد را کاهش می‌دهد.',
      passed,
      durationMs: Math.max(0.2, Number((performance.now() - t0).toFixed(2))),
      details: [
        `دنبال‌کننده‌های خالق (انتظار: ۱): ${creatorFollowers}`,
        `وضعیت کاربر ۲ پس از لغو دنبال: ${fan2Following === 0 ? 'موفق' : 'خطا'}`,
      ],
    });
  }

  // Test 23: Personal Telegram Channel Isolation & Regional Relay Ranking
  {
    const t0 = performance.now();
    const baseState = {
      version: 1 as const,
      identity: null,
      contacts: [],
      chats: [],
      messages: {},
      seenEnvelopeIds: [],
      simPeers: {},
      relays: [],
      transport: { online: true, nearbyEnabled: true, meshVolunteerEnabled: true, relayEnabled: true, internetPermissionGranted: false },
      phoneBook: [],
      settings: {
        textSize: 14, wallpaper: 'pasargad' as const, readReceipts: true, typingIndicator: true,
        notifications: true, notificationPreview: true, autoLockMinutes: 0, mediaAutoDownload: true,
        nearbyDiscovery: true, relayAutoRetry: true, compactChats: false, archiveKeepMedia: true,
        subscribedConnectChannels: ['tg_news_only'],
      },
      theme: 'light' as const,
      passcodeEnabled: false,
      rejectedCount: { tampered: 0, unknownSender: 0, replayed: 0 },
    };
    const merged = mergeConnectSnapshot(baseState, [
      { id: 'tg_news_only', username: 'news_only', title: 'News', status: 'active', postCount: 0 },
      { id: 'tg_other_user', username: 'other_user', title: 'Other User Channel', status: 'active', postCount: 0 },
    ], {});
    const isolatedOk = merged.chats.length === 1 && merged.chats[0].connectChannelId === 'tg_news_only';

    const ranked = rankRelaysByRegionAndLatency([
      { url: 'wss://us.test', latencyMs: 180, region: 'us' as const, enabled: true },
      { url: 'wss://eu.test', latencyMs: 90, region: 'eu' as const, enabled: true },
      { url: 'wss://asia.test', latencyMs: 120, region: 'asia' as const, enabled: true },
    ], 'auto', {
      'wss://us.test': { url: 'wss://us.test', latencyMs: 210, reachable: true, checkedAt: 1 },
      'wss://eu.test': { url: 'wss://eu.test', latencyMs: 62, reachable: true, checkedAt: 1 },
      'wss://asia.test': { url: 'wss://asia.test', latencyMs: null, reachable: false, checkedAt: 1 },
    });
    const rankOk = ranked[0].url === 'wss://eu.test' && ranked[2].url === 'wss://asia.test';

    const passed = isolatedOk && rankOk;
    results.push({
      id: 'channel-isolation-and-relay-ranking',
      stage: 'مرحله ۲۱ · ایزوله‌سازی و رله‌ها',
      title: 'تفکیک شخصی کانال‌های تلگرام و رتبه‌بندی رله بر اساس پینگ',
      description: 'کانال‌های اضافه شده توسط کاربران دیگر وارد صفحه چت نمی‌شوند و رله‌ها بدون GPS فقط بر اساس پینگ و منطقه دستی مرتب می‌شوند.',
      passed,
      durationMs: Math.max(0.2, Number((performance.now() - t0).toFixed(2))),
      details: [
        `ایزوله‌سازی کانال شخصی تلگرام: ${isolatedOk ? 'موفق' : 'خطا'}`,
        `رتبه‌بندی بر اساس سریع‌ترین پینگ (اروپا ۶۲ms اول): ${rankOk ? 'موفق' : 'خطا'}`,
      ],
    });
  }

  // Test 24: Offline Long-Range Alert Queue & Route Labels
  {
    const t0 = performance.now();
    clearMissedAlerts();
    recordMissedAlert({
      id: 'lr-1',
      chatId: 'ch-pasargad-official',
      title: 'اعلان اضطراری',
      body: 'پیام آزمایشی دوربرد',
      route: 'dtn',
      priority: 'high',
    });
    // Duplicate must not be inserted twice
    recordMissedAlert({
      id: 'lr-1',
      chatId: 'ch-pasargad-official',
      title: 'اعلان اضطراری',
      body: 'پیام آزمایشی دوربرد',
      route: 'dtn',
      priority: 'high',
    });
    const list = readMissedAlerts();
    const afterRead = markAllMissedAlertsRead();
    const bleLabel = formatAlertRouteLabel('ble-gatt');
    const wifiLabel = formatAlertRouteLabel('wifi-direct');
    const dtnLabel = formatAlertRouteLabel('dtn');
    const passed =
      list.length === 1 &&
      list[0].priority === 'high' &&
      !list[0].read &&
      afterRead.every((a) => a.read) &&
      bleLabel.includes('BLE') &&
      wifiLabel.includes('Wi-Fi') &&
      dtnLabel.includes('DTN');
    clearMissedAlerts();
    results.push({
      id: 'offline-long-range-alert-queue',
      stage: 'مرحله ۲۲ · اعلان‌های دوربرد',
      title: 'صف اعلان‌های آفلاین، ضدتکرار و برچسب مسیر',
      description: 'اعلان‌های آفلاین با برچسب دقیق مسیر (BLE/Wi-Fi Direct/DTN) ذخیره می‌شوند و رویداد تکراری دوبار ثبت نمی‌شود.',
      passed,
      durationMs: Math.max(0.2, Number((performance.now() - t0).toFixed(2))),
      details: [
        `ثبت ضدتکرار (انتظار ۱): ${list.length}`,
        `برچسب مسیرها: ${bleLabel} | ${wifiLabel} | ${dtnLabel}`,
      ],
    });
  }

  // Test 25: Creator Studio Timeline, Filter & AI Storyboard Parser
  {
    const t0 = performance.now();
    const parsedScenes = parseStoryboardJson('```json\n{"scenes":[{"title":"ایران","subtitle":"پیام‌رسان آفلاین","durationSec":5,"template":"ocean"},{"title":"مش","subtitle":"بلوتوث و وای‌فای","durationSec":3,"template":"invalid_tpl"}]}\n```');
    const slides = parsedScenes.map((s, idx) => ({
      id: `s-${idx}`,
      kind: 'template' as const,
      template: s.template,
      title: s.title,
      subtitle: s.subtitle,
      textColor: '#ffffff',
      textPosition: 'center' as const,
      fontSize: 44,
      durationSec: s.durationSec,
    }));
    const dur = totalTimelineDuration(slides);
    const at6 = findSlideAtTime(slides, 6);
    const filterCss = buildCssFilter({ filter: 'cinematic', brightness: 110, contrast: 120, saturation: 90 });
    const passed =
      parsedScenes.length === 2 &&
      parsedScenes[1].template === 'ocean' &&
      dur === 8 &&
      at6?.index === 1 &&
      filterCss.includes('brightness(1.10)');
    results.push({
      id: 'creator-studio-timeline-and-ai-parser',
      stage: 'مرحله ۲۳ · استودیو ادیتور',
      title: 'تایم‌لاین ویدئو، فیلتر تصویر و تجزیه‌گر سناریوی هوشمند',
      description: 'محاسبهٔ دقیق مدت زمان اسلایدها، مکان‌یابی پخش، ساخت فیلتر رنگ و پاک‌سازی امن خروجی JSON هوش مصنوعی.',
      passed,
      durationMs: Math.max(0.2, Number((performance.now() - t0).toFixed(2))),
      details: [
        `مدت کل تایم‌لاین: ${dur} ثانیه (اسلاید در ثانیه ۶: شماره ${at6 ? at6.index + 1 : '—'})`,
        `فیلتر سینمایی: ${filterCss}`,
      ],
    });
  }

  // Test 26: 3-Phone Airplane-Mode Multi-Hop Relay + Store-and-Forward + Signed Delivery Receipt (A -> B -> C -> ACK -> B -> A)
  {
    const t0 = performance.now();
    const phoneA = generateIdentity('Phone-A');
    const phoneB = generateIdentity('Phone-B');
    const phoneC = generateIdentity('Phone-C');
    const nodeA = deriveNodeIdHex(phoneA.ed25519Public);
    const nodeB = deriveNodeIdHex(phoneB.ed25519Public);
    const nodeC = deriveNodeIdHex(phoneC.ed25519Public);

    // 1. A seals E2EE message for C (B cannot decrypt)
    const ratchetAtoC = initDoubleRatchet(phoneA, phoneC.ed25519Public, phoneC.x25519Public);
    const secretText = 'پیام محرمانه در حالت هواپیما — تست سه گوشی';
    const sealed = sealDirectMessage({
      sender: phoneA,
      recipientX25519Pub: phoneC.x25519Public,
      ratchet: ratchetAtoC,
      msgId: 'air-3p-1',
      timestamp: Date.now(),
      text: secretText,
      transport: 'mesh',
    });

    const frameA = createRoutedFrame({
      sourceNodeId: nodeA,
      targetNodeId: nodeC,
      senderEd25519Public: phoneA.ed25519Public,
      senderEd25519Private: phoneA.ed25519Private,
      opaquePayload: utf8ToBytes(sealed.wirePacket),
      originMedium: 'ble-gatt',
      hopLimit: 3,
    });

    // 2. B receives while C is offline (Store-and-Forward queue)
    const seenB = new Set<string>();
    const hopB = evaluateRoutedHop({ frame: frameA, myNodeId: nodeB, incomingMedium: 'ble-gatt', seenKeys: seenB });
    const dupB = evaluateRoutedHop({ frame: frameA, myNodeId: nodeB, incomingMedium: 'ble-gatt', seenKeys: seenB });
    const tamperedB = hopB.action === 'forward'
      ? evaluateRoutedHop({
          frame: { ...hopB.nextFrame, payloadB64: bytesToBase64Url(utf8ToBytes('TAMPERED')) },
          myNodeId: nodeC,
          incomingMedium: 'wifi-direct',
          seenKeys: new Set<string>(),
        })
      : { action: 'drop' as const, reason: 'SETUP_ERR' };

    // Confirm relay B cannot decrypt ciphertext intended for C
    const relayCannotDecrypt = !unsealDirectMessage({
      recipient: phoneB,
      wireOrEnvelope: sealed.wirePacket,
      contacts: [],
      seenEnvelopeIds: new Set<string>(),
      transport: 'mesh',
      allowUnknownSender: true,
    }).ok;

    // 3. C comes into range of B, receives forwarded frame, decrypts E2EE payload
    const seenC = new Set<string>();
    const hopC = hopB.action === 'forward'
      ? evaluateRoutedHop({ frame: hopB.nextFrame, myNodeId: nodeC, incomingMedium: 'wifi-direct', seenKeys: seenC })
      : null;

    let decryptedOk = false;
    let ackValid = false;
    let fakeAckRejected = false;

    if (hopC?.action === 'deliver') {
      const env = decodeWirePacket(bytesToUtf8(hopC.payload));
      if (env) {
        const opened = unsealDirectMessage({
          recipient: phoneC,
          wireOrEnvelope: env,
          contacts: [],
          seenEnvelopeIds: new Set<string>(),
          transport: 'mesh',
          allowUnknownSender: true,
        });
        decryptedOk = opened.ok && opened.data.text === secretText;
      }

      // 4. C signs end-to-end delivery receipt back toward A via B
      const receipt = createDeliveryReceipt({
        frame: frameA,
        recipientNodeId: nodeC,
        recipientEd25519Public: phoneC.ed25519Public,
        recipientEd25519Private: phoneC.ed25519Private,
        hopsTaken: hopC.hopsTaken,
        medium: 'wifi-direct',
      });
      ackValid = verifyDeliveryReceipt(receipt, nodeA, nodeC).ok;
      // Tampered receipt signature must be rejected
      fakeAckRejected = !verifyDeliveryReceipt({ ...receipt, hopsTaken: 99 }, nodeA, nodeC).ok;
    }

    const nodeIdsUnique = new Set([nodeA, nodeB, nodeC]).size === 3;
    const passed =
      nodeIdsUnique &&
      hopB.action === 'forward' &&
      hopB.nextFrame.hopLimit === 2 &&
      dupB.action === 'drop' &&
      dupB.reason === 'DUPLICATE' &&
      tamperedB.action === 'drop' &&
      relayCannotDecrypt &&
      hopC?.action === 'deliver' &&
      decryptedOk &&
      ackValid &&
      fakeAckRejected;

    results.push({
      id: 'three-phone-airplane-mesh-receipt',
      stage: 'مرحله ۲۴ · آزمایش سه‌گوشی آفلاین',
      title: 'مسیر A → B → C در حالت هواپیما با Store-and-Forward و رسید امضاشده',
      description: 'سه گوشی مستقل بدون اینترنت: رمزگشایی فقط در مقصد C، ضدتکرار و رد دستکاری در B، و تأیید رسید امضاشده در A.',
      passed,
      durationMs: Math.max(0.2, Number((performance.now() - t0).toFixed(2))),
      details: [
        `شناسه‌های یکتا: A=${nodeA} · B=${nodeB} · C=${nodeC}`,
        `تصمیم B: ${hopB.action} (تکرار: ${dupB.action}) · رمزگشایی C: ${decryptedOk ? 'موفق' : 'ناموفق'}`,
        `رسید تحویل C→B→A: ${ackValid ? 'تأیید شد' : 'ناموفق'} · رد رسید جعلی: ${fakeAckRejected ? 'بله' : 'خیر'}`,
      ],
    });
  }

  // Test 27: Constant-Bucket Wire Payload Padding (Metadata Length Privacy)
  {
    const t0 = performance.now();
    const shortMsg = utf8ToBytes('hi');
    const medMsg = utf8ToBytes('پیام تستی با طول متوسط برای بررسی پنهان‌سازی اندازه بسته در شبکه مش');
    const paddedShort = padMeshPayload(shortMsg);
    const paddedMed = padMeshPayload(medMsg);
    const unpaddedShort = unpadMeshPayload(paddedShort);
    const unpaddedMed = unpadMeshPayload(paddedMed);
    const corruptedLen = new Uint8Array([0x00, 0x01, 0x00, 0x00, 1, 2, 3]);
    const rejectedBad = unpadMeshPayload(corruptedLen) === null;
    const passed =
      paddedShort.length === 256 &&
      paddedMed.length === 256 &&
      paddedShort.length === paddedMed.length &&
      Boolean(unpaddedShort && bytesToUtf8(unpaddedShort) === 'hi') &&
      Boolean(unpaddedMed && bytesToUtf8(unpaddedMed) === bytesToUtf8(medMsg)) &&
      rejectedBad;
    results.push({
      id: 'mesh-constant-bucket-padding',
      stage: 'مرحله ۲۵ · حریم خصوصی متادیتا',
      title: 'هم‌اندازه‌سازی بسته‌های مش (Constant-Bucket Padding)',
      description: 'پیام‌های کوتاه و متوسط روی سیم دقیقاً هم‌اندازه (۲۵۶ بایت با پرکننده تصادفی) می‌شوند تا طول متن لو نرود.',
      passed,
      durationMs: Math.max(0.2, Number((performance.now() - t0).toFixed(2))),
      details: [
        `طول پس از پدینگ: پیام کوتاه=${paddedShort.length}B · پیام متوسط=${paddedMed.length}B`,
        `بازیابی دقیق متن و رد طول نامعتبر: ${rejectedBad ? 'موفق' : 'ناموفق'}`,
      ],
    });
  }

  // Test 28: Rotating Ephemeral IDs, Unlinkable Epoch Tags & ACK Replay Protection
  {
    const t0 = performance.now();
    const eph1 = createEphemeralNodeId();
    const eph2 = createEphemeralNodeId();
    const tagEpoch1 = deriveEphemeralRoutingTag('abcdef01', 1_700_000_000_000);
    const tagEpoch2 = deriveEphemeralRoutingTag('abcdef01', 1_700_000_000_000 + 20 * 60 * 1000);

    const a = generateIdentity('A');
    const c = generateIdentity('C');
    const nodeA = deriveNodeIdHex(a.ed25519Public);
    const nodeC = deriveNodeIdHex(c.ed25519Public);
    const now = Date.now();
    const frame = createRoutedFrame({
      sourceNodeId: nodeA,
      targetNodeId: nodeC,
      senderEd25519Public: a.ed25519Public,
      senderEd25519Private: a.ed25519Private,
      opaquePayload: utf8ToBytes('GEREH1:opaque-ciphertext-payload'),
      originMedium: 'ble-gatt',
      now,
    });
    const ack = createDeliveryReceipt({
      frame,
      recipientNodeId: nodeC,
      recipientEd25519Public: c.ed25519Public,
      recipientEd25519Private: c.ed25519Private,
      hopsTaken: 2,
      medium: 'wifi-direct',
      now,
    });
    const seenAckNonces = new Set<string>();
    const firstAck = verifyDeliveryReceipt(ack, nodeA, nodeC, { seenAckNonces, now });
    const replayedAck = verifyDeliveryReceipt(ack, nodeA, nodeC, { seenAckNonces, now });
    const staleAck = verifyDeliveryReceipt(ack, nodeA, nodeC, { now: now + 10 * 60 * 1000 });

    const passed =
      eph1 !== eph2 &&
      tagEpoch1 !== tagEpoch2 &&
      tagEpoch1 !== 'abcdef01' &&
      firstAck.ok &&
      !replayedAck.ok && replayedAck.reason === 'ACK_REPLAYED' &&
      !staleAck.ok && staleAck.reason === 'ACK_TIMESTAMP_OUT_OF_WINDOW';

    results.push({
      id: 'ephemeral-ids-and-ack-replay',
      stage: 'مرحله ۲۶ · سخت‌سازی امنیتی مش',
      title: 'شناسه‌های موقت چرخشی، برچسب غیرقابل‌ردیابی و ضد Replay در ACK',
      description: 'بررسی تولید شناسه‌های تصادفی یکتا، تغییر برچسب مسیریابی در هر بازه زمانی، رد ACK تکراری و رد ACK خارج از بازه زمانی مجاز.',
      passed,
      durationMs: Math.max(0.2, Number((performance.now() - t0).toFixed(2))),
      details: [
        `چرخش شناسه موقت: ${eph1} → ${eph2}`,
        `چرخش برچسب مسیریابی: ${tagEpoch1} → ${tagEpoch2}`,
        `ACK اول: ${firstAck.ok ? 'معتبر' : 'خطا'} · تکراری: ${!replayedAck.ok ? replayedAck.reason : 'خطا'} · منقضی: ${!staleAck.ok ? staleAck.reason : 'خطا'}`,
      ],
    });
  }

  return results;
}
