/** End-to-end: app pool -> relay A <-> relay B -> app pool, with recipient offline and relay restarts. */
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import WebSocket from 'ws';
import { NostrRelayPool } from '../src/core/nostrRelay';

const memory = new Map<string, string>();
Object.assign(globalThis, { WebSocket, localStorage: { getItem: (k: string) => memory.get(k) ?? null, setItem: (k: string, v: string) => memory.set(k, v) } });
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const until = async (test: () => boolean, label: string) => { for (let i = 0; i < 100; i += 1) { if (test()) { console.log('ok', label); return; } await wait(100); } throw new Error(`failed: ${label}`); };
const run = (port: number, peer: string, dir: string): ChildProcess => spawn('node', ['relay/server.mjs'], { stdio: 'inherit', env: { ...process.env, PORT: String(port), RELAY_SECRET: `s${port}`, RELAY_PEERS: peer, DATA_DIR: dir } });
const url = (port: number) => `ws://127.0.0.1:${port}/s${port}`;
const dirs = [mkdtempSync(join(tmpdir(), 'ra')), mkdtempSync(join(tmpdir(), 'rb'))];
const tag = 'ab'.repeat(12);

let a = run(7101, '', dirs[0]);
const accepted: string[] = [];
const sender = new NostrRelayPool({ onEnvelope: () => {}, onStatus: () => {}, onAccepted: (key) => accepted.push(key) });
sender.setRelays([{ url: url(7101), personal: true }]);
sender.connect();
sender.publish('early', tag, 'sent-before-relay-was-up');
await until(() => accepted.includes('early'), 'message queued offline is delivered when relay appears');
sender.publish('big', tag, 'x'.repeat(200_000));
await until(() => accepted.includes('big'), '200 KB message accepted by personal relay');
sender.publish('early', tag, 'sent-before-relay-was-up');
a.kill(); await wait(300);
a = run(7101, '', dirs[0]);
const b = run(7102, url(7101), dirs[1]);
await wait(2500);

const got: string[] = [];
const receiver = new NostrRelayPool({ onEnvelope: (_tag, payload) => got.push(payload), onStatus: () => {} });
receiver.setRelays([{ url: url(7102), personal: true }]);
receiver.subscribeTags([tag]);
receiver.connect();
await until(() => got.length === 2, 'recipient who was offline gets both through a DIFFERENT chained relay, after restart');
await until(() => accepted.length >= 2 && sender.connectedCount() === 1, 'sender reconnects by itself');
sender.publish('live', tag, 'live');
await until(() => got.includes('live'), 'live message crosses the chain');
const blocked = await fetch('http://127.0.0.1:7101/').then((r) => r.status);
if (blocked !== 404 || got.length !== 3) throw new Error('hidden path or dedup failed');
console.log('ok hidden without secret, no duplicates');
sender.close(); receiver.close(); a.kill(); b.kill(); process.exit(0);
