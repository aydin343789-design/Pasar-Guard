#!/usr/bin/env node
/**
 * One-command provisioning for the Pasargad Cloud Relay.
 *
 *   cd cloudflare && npm install && npx wrangler login && node setup.mjs
 *
 * Creates the D1 database + KV namespace, applies schema.sql, generates VAPID
 * push keys, stores them as Worker secrets and deploys the Worker. Prints the
 * relay URL and VAPID public key to paste into پاسارگاد → تنظیمات → اعلان‌ها.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { webcrypto } from 'node:crypto';

const here = dirname(fileURLToPath(import.meta.url));
process.chdir(here);
const WRANGLER = ['-y', 'wrangler@4'];
const DB_NAME = 'pasargad_relay';
const KV_NAME = 'PUSH';

function run(args, input) {
  const result = spawnSync('npx', [...WRANGLER, ...args], { encoding: 'utf8', input, stdio: input === undefined ? ['ignore', 'pipe', 'pipe'] : ['pipe', 'pipe', 'pipe'] });
  if (result.status !== 0) {
    console.error(result.stdout || '', result.stderr || '');
    throw new Error(`wrangler ${args.join(' ')} failed`);
  }
  return `${result.stdout || ''}${result.stderr || ''}`;
}

const uuid = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

function b64url(bytes) {
  return Buffer.from(bytes).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function vapidKeys() {
  const { publicKey, privateKey } = await webcrypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const pkcs8 = new Uint8Array(await webcrypto.subtle.exportKey('pkcs8', privateKey));
  const raw = new Uint8Array(await webcrypto.subtle.exportKey('raw', publicKey));
  return { privateKey: b64url(pkcs8), publicKey: b64url(raw) };
}

async function main() {
  console.log('› checking Cloudflare login…');
  run(['whoami']);
  console.log('› installing dependencies…');
  execFileSync('npm', ['install', '--no-audit', '--no-fund'], { stdio: 'inherit', cwd: here });
  execFileSync('npm', ['install', '--no-audit', '--no-fund'], { stdio: 'inherit', cwd: join(here, 'worker') });

  console.log('› D1 database…');
  let d1 = run(['d1', 'list', '--json']);
  let d1Id = '';
  try {
    const list = JSON.parse(d1);
    d1Id = list.find((item) => item.name === DB_NAME)?.uuid || '';
  } catch {
    const match = new RegExp(`${DB_NAME}[^\\n]*?(${uuid.source})`, 'i').exec(d1);
    d1Id = match?.[1] || '';
  }
  if (!d1Id) {
    const created = run(['d1', 'create', DB_NAME]);
    d1Id = uuid.exec(created)?.[0] || '';
    console.log(created.trim());
  }
  if (!d1Id) throw new Error('could not determine D1 database id');

  console.log('› KV namespace…');
  let kvId = '';
  try {
    const list = JSON.parse(run(['kv', 'namespace', 'list']));
    kvId = list.find((item) => item.title === KV_NAME || item.title === `${KV_NAME}`)?.id || '';
  } catch { /* fall through to create */ }
  if (!kvId) {
    const created = run(['kv', 'namespace', 'create', KV_NAME]);
    kvId = uuid.exec(created)?.[0] || '';
    console.log(created.trim());
  }
  if (!kvId) throw new Error('could not determine KV namespace id');

  const configPath = join(here, 'wrangler.toml');
  let config = readFileSync(configPath, 'utf8');
  config = config.replace(/(database_name = "pasargad_relay"\s*\ndatabase_id = )"[^"]*"/, `$1"${d1Id}"`)
    .replace(/(binding = "PUSH"\s*\nid = )"[^"]*"/, `$1"${kvId}"`);
  writeFileSync(configPath, config);
  console.log(`› wrangler.toml updated (D1 ${d1Id}, KV ${kvId})`);

  console.log('› applying schema…');
  run(['d1', 'execute', DB_NAME, '--remote', '--file=schema.sql', '--yes']);

  console.log('› VAPID keys…');
  const keys = await vapidKeys();
  run(['secret', 'put', 'VAPID_PRIVATE', '--name', 'pasargad-relay'], `${keys.privateKey}\n`);
  run(['secret', 'put', 'VAPID_PUBLIC', '--name', 'pasargad-relay'], `${keys.publicKey}\n`);

  console.log('› deploying worker…');
  const deployed = run(['deploy']);
  console.log(deployed.trim());
  const url = /https:\/\/[a-z0-9.-]+\.workers\.dev/i.exec(deployed)?.[0] || 'https://pasargad-relay.<your-subdomain>.workers.dev';

  writeFileSync(join(here, 'deployed.json'), JSON.stringify({ url, vapidKey: keys.publicKey, at: new Date().toISOString() }, null, 2));
  console.log('\n✅ done. Paste these into the app: Settings → اعلان‌ها\n');
  console.log(`Relay URL : ${url}`);
  console.log(`VAPID key : ${keys.publicKey}`);
  console.log('\nThe same values are saved in cloudflare/deployed.json (keep it private).');
}

main().catch((error) => {
  console.error(`\n✖ ${error.message}`);
  process.exit(1);
});
