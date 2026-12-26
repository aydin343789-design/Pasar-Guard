import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const [app, modal, helper] = await Promise.all([
  readFile(new URL('../src/App.tsx', import.meta.url), 'utf8'),
  readFile(new URL('../src/components/AddContactModal.tsx', import.meta.url), 'utf8'),
  readFile(new URL('../src/core/contactInvite.ts', import.meta.url), 'utf8'),
]);

test('Profile and Add Contact use the same complete contact invite builder', () => {
  assert.match(app, /const myInvite = buildContactInvite\(identity\)/);
  assert.match(modal, /const myInvite = buildContactInvite\(identity\)/);
  assert.match(helper, /encodeContactCard\(identityToCard\(identity\)\)/);
  assert.match(helper, /identity\.avatarUrl\.startsWith\('data:image\/'\)/);
  assert.match(helper, /identity\.avatarUrl\.length <= 180_000/);
  assert.match(helper, /buildShortWebLink\(code\) : buildCompactWebLink\(payload\)/);
  assert.doesNotMatch(modal, /avatarUrl:\s*undefined/);
});
