import { registerPlugin } from '@capacitor/core';
import { TheFeedChatClient, type TheFeedRequest } from './thefeedChat';

interface NativeResponse {
  status: number;
  json: string;
}

interface NativeTheFeedPlugin {
  start(): Promise<{ ready: boolean; port: number }>;
  request(options: { path: string; method: 'GET' | 'POST'; body?: string }): Promise<NativeResponse>;
  stop(): Promise<{ stopped: boolean }>;
}

const Native = registerPlugin<NativeTheFeedPlugin>('TheFeedNative');

let clientPromise: Promise<TheFeedChatClient> | null = null;

async function createClient(): Promise<TheFeedChatClient> {
  if (!clientPromise) {
    clientPromise = Native.start().then(() => {
      const request: TheFeedRequest = async <T>(path: string, options?: { method?: 'GET' | 'POST'; body?: unknown; signal?: AbortSignal }) => {
        const response = await Native.request({
          path,
          method: options?.method ?? 'GET',
          ...(options?.body === undefined ? {} : { body: JSON.stringify(options.body) }),
        });
        let value: unknown;
        try {
          value = JSON.parse(response.json);
        } catch {
          throw new Error('TheFeed returned invalid JSON');
        }
        if (response.status < 200 || response.status >= 300) {
          const message = typeof value === 'object' && value !== null && 'error' in value
            ? String((value as { error: unknown }).error)
            : `TheFeed request failed (${response.status})`;
          throw new Error(message);
        }
        return value as T;
      };
      return new TheFeedChatClient(request);
    }).catch(error => {
      clientPromise = null;
      throw error;
    });
  }
  return clientPromise;
}

export const theFeedNative = {
  client: createClient,
  async stop(): Promise<void> {
    await Native.stop();
    clientPromise = null;
  },
};
