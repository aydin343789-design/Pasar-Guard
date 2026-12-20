/**
 * TheFeed's independent encrypted messenger API adapter.
 *
 * This module deliberately does not reuse Pasargad identity keys or contacts:
 * TheFeed has its own recovery seed/address space. A native Android host must
 * start the in-process gomobile server and provide an authenticated request
 * function. The per-launch loopback password must never enter localStorage,
 * app settings, logs, or a persisted JS object.
 */

export type TheFeedRequest = <T>(
  path: string,
  options?: { method?: 'GET' | 'POST'; body?: unknown; signal?: AbortSignal },
) => Promise<T>;

export interface TheFeedServer {
  key: string;
  name: string;
  domain: string;
  enabled: boolean;
}

export interface TheFeedChatInfo {
  exists: boolean;
  address?: string;
  backedUp?: boolean;
  serverCount?: number;
  servers?: TheFeedServer[];
  anyEnabled?: boolean;
  enabledCount?: number;
}

export interface TheFeedContact {
  addr: string;
  name: string;
}

export interface TheFeedThread {
  addr: string;
  name?: string;
  lastText?: string;
  lastTs?: number;
  lastDir?: 'in' | 'out';
  unread?: number;
  pinned?: boolean;
}

export interface TheFeedStoredMessage {
  dir: 'in' | 'out';
  seq: number;
  text: string;
  ts: number;
  server?: string;
  localAddr?: string;
}

export interface TheFeedMessages {
  peer: string;
  name?: string;
  msgs: TheFeedStoredMessage[];
  server?: string;
  accepted?: Record<string, number>;
  delivered?: Record<string, number>;
  serverSetAt?: number;
  emojis?: string[];
}

export interface TheFeedSendResult {
  ok: boolean;
  seq?: number;
  server?: string;
  remaining?: number;
  resetUnix?: number;
  error?: string;
}

export interface TheFeedRecovery {
  recovery: string;
  backedUp: boolean;
}

export class TheFeedChatError extends Error {
  constructor(
    message: string,
    readonly code: 'unavailable' | 'invalid' | 'remote' | 'not-ready',
  ) {
    super(message);
    this.name = 'TheFeedChatError';
  }
}

/**
 * Thin typed client for TheFeed's local authenticated HTTP API.
 * The request implementation belongs to the native host; this keeps the
 * generated per-launch Basic credential out of the React layer.
 */
export class TheFeedChatClient {
  constructor(private readonly request: TheFeedRequest) {}

  async info(signal?: AbortSignal): Promise<TheFeedChatInfo> {
    return this.request('/api/chat/info', { signal });
  }

  async createIdentity(): Promise<{ ok: boolean; address: string }> {
    return this.request('/api/chat/enable', {
      method: 'POST',
      body: { action: 'create' },
    });
  }

  async getRecovery(): Promise<TheFeedRecovery> {
    return this.request('/api/chat/seed');
  }

  async importRecovery(recovery: string): Promise<{ ok: boolean; address: string }> {
    if (!recovery.trim()) throw new TheFeedChatError('Recovery code is empty', 'invalid');
    return this.request('/api/chat/seed', {
      method: 'POST',
      body: { action: 'import', recovery },
    });
  }

  async markRecoveryBackedUp(): Promise<{ ok: boolean }> {
    return this.request('/api/chat/seed', {
      method: 'POST',
      body: { action: 'backedup' },
    });
  }

  async contacts(signal?: AbortSignal): Promise<TheFeedContact[]> {
    return this.request('/api/chat/contacts', { signal });
  }

  async saveContact(addr: string, name: string): Promise<{ ok: boolean }> {
    if (!addr.trim() || !name.trim()) {
      throw new TheFeedChatError('Contact address and name are required', 'invalid');
    }
    return this.request('/api/chat/contacts', {
      method: 'POST',
      body: { addr: addr.trim(), name: name.trim() },
    });
  }

  async removeContact(addr: string): Promise<{ ok: boolean }> {
    return this.request('/api/chat/contacts', {
      method: 'POST',
      body: { addr, name: '' },
    });
  }

  async threads(signal?: AbortSignal): Promise<TheFeedThread[]> {
    return this.request('/api/chat/threads', { signal });
  }

  async messages(peer: string, markRead = false, signal?: AbortSignal): Promise<TheFeedMessages> {
    if (!peer.trim()) throw new TheFeedChatError('Peer address is required', 'invalid');
    const query = new URLSearchParams({ peer, ...(markRead ? { markRead: '1' } : {}) });
    return this.request(`/api/chat/messages?${query.toString()}`, { signal });
  }

  async sendText(peer: string, text: string, server?: string): Promise<TheFeedSendResult> {
    if (!peer.trim() || !text.trim()) {
      throw new TheFeedChatError('Peer address and message are required', 'invalid');
    }
    return this.request('/api/chat/send', {
      method: 'POST',
      body: { peer: peer.trim(), text: text.trim(), ...(server ? { server } : {}) },
    });
  }

  async poll(): Promise<{ ok: boolean; got: number }> {
    return this.request('/api/chat/poll', { method: 'POST', body: {} });
  }

  async setServerEnabled(server: string, on: boolean): Promise<Record<string, unknown>> {
    if (!server.trim()) throw new TheFeedChatError('Server is required', 'invalid');
    return this.request('/api/chat/enable', {
      method: 'POST',
      body: { action: 'server', server: server.trim(), on },
    });
  }
}

/**
 * Stable namespace for linking a Pasargad contact to a separate TheFeed
 * address. Never overwrite Contact.ed25519Public or infer one identity from
 * the other. The mapping is local until an explicit, verified exchange flow
 * is implemented.
 */
export interface TheFeedContactLink {
  pasargadContactId: string;
  theFeedAddress: string;
  verifiedAt: number;
}
