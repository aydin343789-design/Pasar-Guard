/**
 * Signed follow graph contract tests for the Pasargad social feed.
 * Covers latest-event wins, unique follower counts, self-follow rejection,
 * and cross-device aggregation from signed feed records.
 */
import { readCyrusEngagement, type CyrusRecord } from '../src/core/cyrus';

function assert(condition: boolean, label: string) {
  if (!condition) {
    console.error(`FAIL: ${label}`);
    process.exit(1);
  }
  console.log(`PASS: ${label}`);
}

const alice = 'A'.repeat(43);
const bob = 'B'.repeat(43);
const carol = 'C'.repeat(43);
const records: CyrusRecord[] = [
  { issuer: alice, meshId: 'a1', event: { type: 'follow', targetAuthor: bob, active: true, createdAt: 10 } },
  { issuer: carol, meshId: 'c1', event: { type: 'follow', targetAuthor: bob, active: true, createdAt: 11 } },
  { issuer: alice, meshId: 'a2', event: { type: 'follow', targetAuthor: bob, active: false, createdAt: 12 } },
  { issuer: bob, meshId: 'b1', event: { type: 'follow', targetAuthor: bob, active: true, createdAt: 13 } },
  { issuer: alice, meshId: 'a3', event: { type: 'follow', targetAuthor: carol, active: true, createdAt: 14 } },
];

const result = readCyrusEngagement(records);
assert(result.followers.get(bob)?.size === 1 && result.followers.get(bob)?.has(carol) === true,
  'Unfollow removes Alice and leaves one unique follower (Carol)');
assert(result.following.get(alice)?.has(bob) !== true, 'Latest signed unfollow overrides earlier follow');
assert(result.followState.get(`${alice}:${bob}`) === false, 'Signed unfollow state overrides legacy local follow fallback');
assert(result.following.get(alice)?.has(carol) === true, 'Signed follow appears in follower graph');
assert(result.followers.get(bob)?.has(bob) !== true, 'Self-follow is ignored');
assert(!result.followState.has(`${bob}:${bob}`), 'Self-follow does not create a signed edge');
assert(result.following.get(carol)?.has(bob) === true, 'Independent user follow is aggregated');
console.log('\\nALL SIGNED FOLLOW GRAPH CHECKS PASSED');
