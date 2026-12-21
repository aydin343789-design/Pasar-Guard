/**
 * Telegram non-VPN mirror metadata + share-link config parser/builder.
 *
 * VPN engines (Aether/MASQUE/WARP, Psiphon/Shiro, Tor, Argo) and clean-IP
 * scanner modules have been removed from Pasargad. Only public Telegram
 * mirror route metadata and Xray share-link parsing remain here.
 *
 * Receiving Telegram posts/media never uses these config links or any VPN:
 * it uses public t.me pages and Google Translate mirrors via plain HTTPS.
 */

export interface GoogleMirrorRoute {
  id: string;
  label: string;
  hostname: string;
  servername: string;
  description: string;
}

export interface GoogleMirrorRoute {
  id: string;
  label: string;
  hostname: string;
  servername: string;
  description: string;
}

export const GOOGLE_MIRROR_HOST = 't-me.translate.goog';
export const GOOGLE_MIRROR_QUERY = '?_x_tr_sl=auto&_x_tr_tl=en&_x_tr_hl=en&_x_tr_pto=wapp';

export const GOOGLE_MIRROR_ROUTES: readonly GoogleMirrorRoute[] = [
  { id: 'fronted', label: 'Google Fronted (اصلی)', hostname: 'www.google.com', servername: 'www.google.com', description: 'مسیر آینه‌ای Google Translate برای تلگرام' },
  { id: 'translate', label: 'Google Translate مستقیم', hostname: 't-me.translate.goog', servername: 't-me.translate.goog', description: 'اتصال مستقیم به پروکسی ترجمه گوگل' },
  { id: 'edge38', label: 'Google Edge 38', hostname: '216.239.38.120', servername: 'www.google.com', description: 'آی‌پی لبه گوگل بدون وابستگی به DNS محلی' },
  { id: 'edge32', label: 'Google Edge 32', hostname: '216.239.32.120', servername: 'www.google.com', description: 'لبه جایگزین گوگل (مسیر دوم)' },
  { id: 'edge34', label: 'Google Edge 34', hostname: '216.239.34.120', servername: 'www.google.com', description: 'لبه جایگزین گوگل (مسیر سوم)' },
  { id: 'edge36', label: 'Google Edge 36', hostname: '216.239.36.120', servername: 'www.google.com', description: 'لبه جایگزین گوگل (مسیر چهارم)' },
  { id: 'maps', label: 'Google Maps Front', hostname: 'maps.google.com', servername: 'maps.google.com', description: 'عبور از دامنه maps.google.com' },
  { id: 'edgeMaps', label: 'Edge + Maps SNI', hostname: '216.239.38.120', servername: 'maps.google.com', description: 'ترکیب آی‌پی لبه با SNI نقشه گوگل' },
  { id: 'mail', label: 'Google Mail Front', hostname: 'mail.google.com', servername: 'mail.google.com', description: 'عبور از دامنه mail.google.com' },
  { id: 'edgeMail', label: 'Edge + Mail SNI', hostname: '216.239.38.120', servername: 'mail.google.com', description: 'ترکیب آی‌پی لبه با SNI ایمیل گوگل' },
] as const;

export function isPublicIpv4(ip: string): boolean {
  if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(ip)) return false;
  const parts = ip.split('.').map(Number);
  if (parts.some((n) => n < 0 || n > 255)) return false;
  const [a, b] = parts;
  if (a === 0 || a === 10 || a === 127 || a >= 224) return false;
  if (a === 169 && b === 254) return false;
  if (a === 172 && b >= 16 && b <= 31) return false;
  if (a === 192 && b === 168) return false;
  if (a === 100 && b >= 64 && b <= 127) return false;
  return true;
}


export type ShareScheme = 'vless' | 'vmess' | 'trojan' | 'ss';

export interface ParsedShareConfig {
  id: string;
  scheme: ShareScheme;
  address: string;
  port: number;
  user: string;
  secret: string;
  remark: string;
  network: string;
  security: 'none' | 'tls' | 'reality';
  host: string;
  path: string;
  service: string;
  authority: string;
  mode: string;
  header: string;
  sni: string;
  fp: string;
  alpn: string;
  pbk: string;
  sid: string;
  spx: string;
  insecure: boolean;
  flow: string;
  alterId: number;
  vmessSecurity: string;
  vlessEncryption: string;
  raw: string;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SS_CIPHERS = new Set([
  'aes-128-gcm', 'aes-256-gcm', 'chacha20-poly1305', 'xchacha20-poly1305',
  '2022-blake3-aes-128-gcm', '2022-blake3-aes-256-gcm', '2022-blake3-chacha20-poly1305', 'none', 'plain',
]);

function safeDecode(value: string) {
  try { return decodeURIComponent(value); } catch { return value; }
}

function decodeBase64Utf8(input: string): string {
  const clean = input.replace(/-/g, '+').replace(/_/g, '/').trim();
  const padded = clean + '='.repeat((4 - (clean.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

function quickId(raw: string): string {
  let h1 = 0xdeadbeef ^ raw.length;
  let h2 = 0x41c6ce57 ^ raw.length;
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  return (h1 >>> 0).toString(16).padStart(8, '0') + (h2 >>> 0).toString(16).padStart(8, '0');
}

function qv(q: URLSearchParams, ...keys: string[]) {
  for (const k of keys) {
    const v = q.get(k);
    if (v !== null && v !== '') return v.trim().slice(0, 1024);
  }
  return '';
}

function safeHostBrowser(host: string): string {
  const clean = host.replace(/^\[|\]$/g, '').trim();
  if (!clean || clean.length > 253 || /[\s/\\@?#]/.test(clean)) throw new Error('آدرس سرور نامعتبر است.');
  const lower = clean.toLowerCase();
  if (lower === 'localhost' || lower.endsWith('.local') || lower.endsWith('.localhost')) {
    throw new Error('آدرس محلی مجاز نیست.');
  }
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(clean) && !isPublicIpv4(clean)) {
    throw new Error('آدرس IP خصوصی مجاز نیست.');
  }
  return clean;
}

export function parseShareLink(rawInput: string): ParsedShareConfig {
  const raw = rawInput.trim();
  if (!raw || raw.length > 8192) throw new Error('لینک بسیار طولانی یا خالی است.');
  const scheme = raw.split('://')[0]?.toLowerCase() as ShareScheme;
  if (!['vless', 'vmess', 'trojan', 'ss'].includes(scheme)) throw new Error('پروتکل پشتیبانی نمی‌شود (vless / vmess / trojan / ss).');

  let address = '';
  let port = 443;
  let user = '';
  let secret = '';
  let remark = '';
  let q = new URLSearchParams();
  let vm: Record<string, any> = {};

  if (scheme === 'vmess' && !raw.slice(8).includes('@')) {
    const body = raw.slice(8).split('#')[0];
    try { vm = JSON.parse(decodeBase64Utf8(body)); } catch { throw new Error('لینک VMess معتبر نیست.'); }
    address = safeHostBrowser(String(vm.add || ''));
    port = Number(vm.port || 443);
    user = String(vm.id || '');
    remark = String(vm.ps || safeDecode(raw.split('#')[1] || '')).slice(0, 120);
    for (const [k, v] of Object.entries(vm)) {
      if (typeof v === 'string' || typeof v === 'number') q.set(k, String(v));
    }
  } else if (scheme === 'ss') {
    let rest = raw.slice(5);
    const hashIdx = rest.indexOf('#');
    if (hashIdx >= 0) {
      remark = safeDecode(rest.slice(hashIdx + 1)).slice(0, 120);
      rest = rest.slice(0, hashIdx);
    }
    const qIdx = rest.indexOf('?');
    if (qIdx >= 0) {
      q = new URLSearchParams(rest.slice(qIdx + 1));
      rest = rest.slice(0, qIdx);
    }
    if (!rest.includes('@')) rest = decodeBase64Utf8(rest);
    const at = rest.lastIndexOf('@');
    if (at < 0) throw new Error('لینک Shadowsocks معتبر نیست.');
    let creds = safeDecode(rest.slice(0, at));
    if (!creds.includes(':')) creds = decodeBase64Utf8(creds);
    const cut = creds.indexOf(':');
    if (cut <= 0) throw new Error('رمز Shadowsocks معتبر نیست.');
    user = creds.slice(0, cut).toLowerCase();
    secret = creds.slice(cut + 1);
    const u = new URL(`https://x@${rest.slice(at + 1)}`);
    address = safeHostBrowser(u.hostname);
    port = Number(u.port || 443);
    if (!SS_CIPHERS.has(user) || !secret) throw new Error('رمزنگاری Shadowsocks پشتیبانی نمی‌شود.');
  } else {
    let u: URL;
    try { u = new URL(raw); } catch { throw new Error('ساختار لینک معتبر نیست.'); }
    address = safeHostBrowser(u.hostname);
    port = Number(u.port || 443);
    user = safeDecode(u.username);
    secret = safeDecode(u.password);
    remark = safeDecode(u.hash.slice(1)).slice(0, 120);
    q = u.searchParams;
    if (secret) user += `:${secret}`;
  }

  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('پورت نامعتبر است.');
  if (['vless', 'vmess'].includes(scheme) && !UUID_RE.test(user)) throw new Error('شناسهٔ UUID معتبر نیست.');

  const network = (scheme === 'vmess' && vm.net ? String(vm.net) : (qv(q, 'type', 'net') || 'tcp'))
    .toLowerCase()
    .replace('websocket', 'ws')
    .replace('splithttp', 'xhttp');
  let securityRaw = ((scheme === 'vmess' && Object.keys(vm).length ? String(vm.tls || 'none') : qv(q, 'security', 'tls')) || (scheme === 'trojan' ? 'tls' : 'none')).toLowerCase();
  if (securityRaw === '' || securityRaw === 'false' || securityRaw === '0') securityRaw = 'none';
  if (!['none', 'tls', 'reality'].includes(securityRaw)) throw new Error('نوع امنیت پشتیبانی نمی‌شود.');
  const security = securityRaw as 'none' | 'tls' | 'reality';
  if (security === 'reality' && !qv(q, 'pbk', 'publicKey')) throw new Error('کلید عمومی Reality موجود نیست.');

  return {
    id: quickId(raw),
    scheme,
    address,
    port,
    user,
    secret,
    remark,
    network,
    security,
    host: qv(q, 'host'),
    path: qv(q, 'path') || '/',
    service: qv(q, 'serviceName', 'service', 'path'),
    authority: qv(q, 'authority'),
    mode: qv(q, 'mode'),
    header: qv(q, 'headerType', 'header'),
    sni: qv(q, 'sni', 'serverName') || qv(q, 'host') || address,
    fp: qv(q, 'fp', 'fingerprint'),
    alpn: qv(q, 'alpn'),
    pbk: qv(q, 'pbk', 'publicKey'),
    sid: qv(q, 'sid', 'shortId'),
    spx: qv(q, 'spx', 'spiderX'),
    insecure: ['1', 'true'].includes(qv(q, 'allowInsecure', 'insecure').toLowerCase()),
    flow: qv(q, 'flow'),
    alterId: Number(qv(q, 'aid', 'alterId') || 0),
    vmessSecurity: qv(q, 'scy', 'encryption') || 'auto',
    vlessEncryption: qv(q, 'encryption') || 'none',
    raw,
  };
}

export function extractShareLinks(text: string): ParsedShareConfig[] {
  const matches = text.match(/(?:vless|vmess|trojan|ss):\/\/[^\s<>"'`\\]+/gi) || [];
  const seen = new Set<string>();
  const out: ParsedShareConfig[] = [];
  for (let raw of matches.slice(0, 300)) {
    raw = raw.replace(/[),;]+$/, '');
    try {
      const parsed = parseShareLink(raw);
      if (!seen.has(parsed.id)) {
        seen.add(parsed.id);
        out.push(parsed);
      }
    } catch { /* skip malformed candidates */ }
  }
  return out;
}

export function buildXrayJson(
  config: ParsedShareConfig,
  options: { httpPort?: number; socksPort?: number } = {},
) {
  const httpPort = options.httpPort || 10809;
  const socksPort = options.socksPort || 10808;
  let settings: Record<string, unknown>;
  if (config.scheme === 'vless') {
    settings = { vnext: [{ address: config.address, port: config.port, users: [{ id: config.user, encryption: config.vlessEncryption, ...(config.flow ? { flow: config.flow } : {}) }] }] };
  } else if (config.scheme === 'vmess') {
    settings = { vnext: [{ address: config.address, port: config.port, users: [{ id: config.user, alterId: config.alterId, security: config.vmessSecurity }] }] };
  } else if (config.scheme === 'trojan') {
    settings = { servers: [{ address: config.address, port: config.port, password: config.user }] };
  } else {
    settings = { servers: [{ address: config.address, port: config.port, method: config.user, password: config.secret }] };
  }

  const stream: Record<string, any> = { network: config.network, security: config.security };
  if (['tcp', 'raw'].includes(config.network) && config.header === 'http') {
    stream[config.network === 'raw' ? 'rawSettings' : 'tcpSettings'] = {
      header: { type: 'http', request: { path: [config.path], headers: config.host ? { Host: [config.host] } : {} } },
    };
  }
  if (config.network === 'ws') {
    stream.wsSettings = { path: config.path, ...(config.host ? { host: config.host, headers: { Host: config.host } } : {}) };
  }
  if (config.network === 'httpupgrade') {
    stream.httpupgradeSettings = { path: config.path, ...(config.host ? { host: config.host } : {}) };
  }
  if (config.network === 'xhttp') {
    stream.xhttpSettings = { path: config.path, mode: config.mode || 'auto', ...(config.host ? { host: config.host } : {}) };
  }
  if (config.network === 'grpc') {
    stream.grpcSettings = { serviceName: config.service, multiMode: config.mode === 'multi', ...(config.authority || config.host ? { authority: config.authority || config.host } : {}) };
  }
  if (config.security === 'tls') {
    stream.tlsSettings = {
      serverName: config.sni,
      ...(config.fp ? { fingerprint: config.fp } : {}),
      ...(config.alpn ? { alpn: config.alpn.split(',').map((s) => s.trim()).filter(Boolean) } : {}),
    };
  }
  if (config.security === 'reality') {
    stream.realitySettings = {
      serverName: config.sni,
      fingerprint: config.fp || 'chrome',
      publicKey: config.pbk,
      ...(config.sid ? { shortId: config.sid } : {}),
      ...(config.spx ? { spiderX: config.spx } : {}),
    };
  }

  const outbounds: Record<string, unknown>[] = [
    { tag: 'proxy', protocol: config.scheme === 'ss' ? 'shadowsocks' : config.scheme, settings, streamSettings: stream },
  ];
  outbounds.push({ tag: 'direct', protocol: 'freedom', settings: {} });
  outbounds.push({ tag: 'block', protocol: 'blackhole', settings: {} });

  return {
    log: { loglevel: 'warning' },
    inbounds: [
      { tag: 'pasargad-http', listen: '127.0.0.1', port: httpPort, protocol: 'http', settings: {} },
      { tag: 'pasargad-socks', listen: '127.0.0.1', port: socksPort, protocol: 'socks', settings: { auth: 'noauth', udp: true } },
    ],
    outbounds,
  };
}
