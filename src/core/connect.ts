import { ed25519 } from '@noble/curves/ed25519.js';
import { base64UrlToBytes, bytesToBase64Url, utf8ToBytes } from './encoding';
import type { LocalIdentity } from './types';

export interface ConnectChannel {
  id: string;
  username: string;
  title: string;
  description?: string;
  status: 'active' | 'paused' | 'error';
  lastSyncAt?: number;
  lastError?: string;
  postCount: number;
}
export interface ConnectMedia { kind: 'photo' | 'video' | 'file'; url?: string; name?: string; mime?: string; size?: number; }
export interface ConnectPost {
  id: string; channelId: string; externalId: string; text: string; caption?: string;
  publishedAt: number; media: ConnectMedia[];
}
export interface ConnectStatus { enabled: boolean; source: string; message?: string; }

function auth(identity: LocalIdentity) {
  const ts = Date.now();
  const sig = bytesToBase64Url(ed25519.sign(utf8ToBytes(`pasargad-cloud-auth-v1:${ts}`), base64UrlToBytes(identity.ed25519Private)));
  return { pub: identity.ed25519Public, ts, sig };
}
function base(url: string) { return url.replace(/\/+$/, ''); }
async function request<T>(url: string, path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${base(url)}${path}`, { ...init, credentials: 'omit', headers: { 'Content-Type': 'application/json', ...(init?.headers || {}) } });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(String(data?.message || data?.error || `HTTP ${response.status}`));
  return data as T;
}
export const connectStatus = (url: string) => request<{ ok: true; status: ConnectStatus }>(url, '/api/v1/connect/status');
export const connectListChannels = (url: string) => request<{ ok: true; channels: ConnectChannel[] }>(url, '/api/v1/connect/channels');
export const connectListPosts = (url: string, channelId: string, before?: number) => request<{ ok: true; posts: ConnectPost[]; nextBefore?: number }>(url, `/api/v1/connect/channels/${encodeURIComponent(channelId)}/posts${before ? `?before=${before}` : ''}`);
export const connectAddChannel = (url: string, identity: LocalIdentity, username: string) => request<{ ok: true; channel: ConnectChannel }>(url, '/api/v1/connect/channels', { method: 'POST', body: JSON.stringify({ ...auth(identity), username }) });
export const connectSyncChannel = (url: string, identity: LocalIdentity, channelId: string) => request<{ ok: true; imported: number; channel?: ConnectChannel }>(url, `/api/v1/connect/channels/${encodeURIComponent(channelId)}/sync`, { method: 'POST', body: JSON.stringify(auth(identity)) });
