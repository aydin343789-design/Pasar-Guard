import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const root = new URL('../', import.meta.url);
const files = [
  'src/core/moderation.ts',
  'src/core/ownerRecovery.ts',
  'src/core/cloud.ts',
  'src/components/OwnerRecoveryDialog.tsx',
  'src/components/HelpContactModal.tsx',
  'src/components/PasargadWelcome.tsx',
  'cloudflare/worker/index.js',
  'cloudflare/schema.sql',
  '.github/workflows/cloudflare-ai-deploy.yml',
  'src/core/shortLinks.ts',
  'src/core/native.ts',
  'plugins/pasargad-native/android/src/main/java/ir/pasargad/nativebridge/PasargadNativePlugin.java',
  'plugins/pasargad-native/android/build.gradle',
];
const content = Object.fromEntries(await Promise.all(files.map(async (path) => [
  path, await readFile(new URL(path, root), 'utf8'),
])));

const ownerPub = '2Oi-qhUNAI9CJyHfrUSqhcG9_4UIWAw6Y298_aHnlI4';
const alphabet = '23456789abcdefghjkmnpqrstuvwxyz';
const digest = createHash('sha256').update('gereh-short-v1:u:' + ownerPub).digest();
const canonicalCode = 'u' + [...digest.subarray(0, 7)].map((byte) => alphabet[byte % alphabet.length]).join('');

test('pinned app owner key produces the canonical invite code', () => {
  assert.match(content['src/core/moderation.ts'], new RegExp(ownerPub));
  assert.match(content['src/core/ownerRecovery.ts'], new RegExp(ownerPub));
  assert.match(content['cloudflare/worker/index.js'], new RegExp(ownerPub));
  assert.equal(canonicalCode, 'uvnqhq3r');
});

test('owner backup is encrypted on-device with a random recovery code and authenticated encryption', () => {
  const source = content['src/core/ownerRecovery.ts'];
  assert.match(source, /randomBytes\(24\)/);
  assert.match(source, /pbkdf2\(sha256/);
  assert.match(source, /chacha20poly1305/);
  assert.match(source, /LOOKUP_PREFIX/);
  assert.match(source, /assertOwnerIdentity/);
});

test('Cloudflare accepts only a signed pinned-owner save and returns opaque ciphertext by lookup hash', () => {
  const worker = content['cloudflare/worker/index.js'];
  assert.match(worker, /handleOwnerRecoverySave/);
  assert.match(worker, /pub !== OWNER_PUBKEY/);
  assert.match(worker, /handleOwnerRecoveryLoad/);
  assert.match(worker, /owner_recovery/);
  assert.match(worker, /owner-recovery-rate:/);
  assert.match(content['cloudflare/schema.sql'], /CREATE TABLE IF NOT EXISTS owner_recovery/);
  assert.match(content['.github/workflows/cloudflare-ai-deploy.yml'], /d1 execute pasargad_relay --remote --file=schema.sql/);
  assert.match(worker, /api\/v1\/owner\/recovery\/save/);
  assert.match(worker, /api\/v1\/owner\/recovery\/load/);
  assert.match(content['src/core/cloud.ts'], /owner\/recovery\/save/);
  assert.match(content['src/core/cloud.ts'], /owner\/recovery\/load/);
});

test('creator contact and fresh-install screen expose the hidden three-tap recovery entry', () => {
  for (const path of ['src/components/HelpContactModal.tsx', 'src/components/PasargadWelcome.tsx']) {
    assert.match(content[path], /ownerTapRef/);
    assert.match(content[path], /count >= 3/);
    assert.match(content[path], /OwnerRecoveryDialog/);
  }
  assert.match(content['src/components/OwnerRecoveryDialog.tsx'], /onRestore\(recovered\)/);
  assert.match(content['src/components/OwnerRecoveryDialog.tsx'], /گفتگوها و اطلاعات محلی/);
});


test('owner backup creation requires native device credential authentication and native relay transport', () => {
  const dialog = content['src/components/OwnerRecoveryDialog.tsx'];
  const nativeApi = content['src/core/native.ts'];
  const java = content['plugins/pasargad-native/android/src/main/java/ir/pasargad/nativebridge/PasargadNativePlugin.java'];
  assert.match(dialog, /authenticateOwnerAction\(\)/);
  assert.match(dialog, /ساخت پشتیبان مالک فقط در نسخهٔ اندروید/);
  assert.match(nativeApi, /authenticateOwnerAction\(\): Promise/);
  assert.match(java, /BiometricPrompt/);
  assert.match(java, /DEVICE_CREDENTIAL/);
  assert.match(content['plugins/pasargad-native/android/build.gradle'], /androidx\.biometric:biometric/);
  assert.match(content['src/core/cloud.ts'], /smartFetch/);
  assert.match(content['src/core/cloud.ts'], /جدول owner_recovery/);
});
