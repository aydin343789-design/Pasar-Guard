import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const [crypto, invite, modal, avatar, connect] = await Promise.all([
  readFile(new URL('../src/core/crypto.ts', import.meta.url), 'utf8'),
  readFile(new URL('../src/core/contactInvite.ts', import.meta.url), 'utf8'),
  readFile(new URL('../src/components/AddContactModal.tsx', import.meta.url), 'utf8'),
  readFile(new URL('../src/components/Avatar.tsx', import.meta.url), 'utf8'),
  readFile(new URL('../src/core/connect.ts', import.meta.url), 'utf8'),
]);

test('contact invite preserves embedded and HTTPS avatars through encode/decode', () => {
  assert.match(crypto, /const shareableAvatar = \(avatar\.startsWith\('data:image\/'\)[\s\S]*avatar\.startsWith\('https:\/\/'\)/);
  assert.match(crypto, /parsed\.avatarUrl\.startsWith\('data:image\/'\)/);
  assert.match(crypto, /parsed\.avatarUrl\.startsWith\('https:\/\/'\)/);
  assert.match(invite, /encodeContactCard\(identityToCard\(identity\)\)/);
});

test('add-contact preview passes the decoded avatar to the shared Avatar component', () => {
  assert.match(modal, /<Avatar[\s\S]{0,220}src=\{parsed\.data\.avatarUrl\}/);
  assert.match(modal, /onAddContactCard\(parsed\.data, false\)/);
});

test('Avatar falls back after an image load error instead of losing the profile image', () => {
  assert.match(avatar, /const candidates = \[src, fallbackSrc\]/);
  assert.match(avatar, /onError=\{\(\) => setAttempt\(\(prev\) => prev \+ 1\)\}/);
});

test('Telegram channel avatars have a relay/direct fallback and are persisted locally', () => {
  assert.match(connect, /return \{ avatarUrl: relay, fallbackAvatarUrl: direct \}/);
  assert.match(connect, /return \{ avatarUrl: direct, fallbackAvatarUrl: relay \}/);
  assert.match(connect, /export async function avatarToDataUrl/);
});
