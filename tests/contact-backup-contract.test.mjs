import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const root = new URL('../', import.meta.url);
const paths = [
  'src/core/contactBackup.ts',
  'src/components/ContactsModal.tsx',
  'src/components/OwnerRecoveryDialog.tsx',
  'src/App.tsx',
];
const files = Object.fromEntries(await Promise.all(paths.map(async (path) => [
  path, await readFile(new URL(path, root), 'utf8'),
])));

test('contact backup is encrypted and contains contacts plus phone-book entries only', () => {
  const source = files['src/core/contactBackup.ts'];
  assert.match(source, /pasargad-contacts-backup-v1/);
  assert.match(source, /PBKDF2-SHA256/);
  assert.match(source, /chacha20poly1305/);
  assert.match(source, /contacts: Contact\[\]/);
  assert.match(source, /phoneBook: PhoneBookEntry\[\]/);
  assert.doesNotMatch(source, /messages:/);
});

test('contacts screen exposes export and import actions and merges restored entries', () => {
  assert.match(files['src/components/ContactsModal.tsx'], /onExportBackup/);
  assert.match(files['src/components/ContactsModal.tsx'], /onImportBackup/);
  assert.match(files['src/App.tsx'], /exportEncryptedContactsBackup/);
  assert.match(files['src/App.tsx'], /importEncryptedContactsBackup/);
  assert.match(files['src/App.tsx'], /contactsById\.set/);
  assert.match(files['src/App.tsx'], /phoneBookById\.set/);
});

test('owner recovery reports successful restore without immediately closing the dialog', () => {
  const source = files['src/components/OwnerRecoveryDialog.tsx'];
  assert.match(source, /maxLength=\{32\}/);
  assert.match(source, /messageTone === 'success'/);
  assert.match(source, /بازیابی هویت مالک با موفقیت انجام شد/);
  assert.doesNotMatch(source, /onRestore\(recovered\);\s*onClose\(\)/);
});
