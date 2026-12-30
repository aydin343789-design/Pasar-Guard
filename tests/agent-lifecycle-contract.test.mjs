import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const source = await readFile(new URL('../src/core/pasargadAgent.ts', import.meta.url), 'utf8');

test('agent captures its lifecycle generation before starting asynchronous work', () => {
  assert.match(source, /const lifecycle = this\.lifecycle;\s*const isCurrent = \(\) => lifecycle === this\.lifecycle;/);
});

test('agent stops scheduling follow-up work after the app lifecycle is invalidated', () => {
  assert.match(source, /await this\.deps\.pruneMeshExpired\(\);\s*if \(!isCurrent\(\)\) return;/);
  assert.match(source, /await this\.deps\.checkRelayHealth\(\);\s*if \(!isCurrent\(\)\) return;/);
  assert.match(source, /await this\.deps\.drainInbox\(\);\s*if \(!isCurrent\(\)\) return;/);
  assert.match(source, /if \(await this\.deps\.retryQueuedMessage\(chatId, message\)\) sent \+= 1;\s*if \(!isCurrent\(\)\) return;/);
});

test('stop invalidates in-flight agent continuations and clears event listeners', () => {
  assert.match(source, /this\.lifecycle \+= 1;/);
  assert.match(source, /removeEventListener\('visibilitychange'/);
  assert.match(source, /removeEventListener\('online'/);
});
