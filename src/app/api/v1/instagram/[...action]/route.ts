import {
  extractBearerToken,
  fetchAllowedInstagramMedia,
  fetchInstagramConversations,
  fetchInstagramMediaFeed,
  fetchInstagramProfile,
  fetchInstagramRssFeed,
  fetchInstagramStories,
  isAllowedInstagramMediaUrl,
  sendInstagramDirectMessage,
} from '@/server/instagramBridge';
import { jsonResponse, optionsResponse } from '@/server/http';

export const dynamic = 'force-dynamic';

const MAX_IG_MEDIA_BYTES = 25 * 1024 * 1024;

type RouteContext = { params: Promise<{ action?: string[] }> };

function errorResponse(result: { status: number; code: string; message: string }) {
  return jsonResponse({ ok: false, error: result.code, message: result.message }, result.status);
}

export async function OPTIONS() {
  return optionsResponse();
}

export async function GET(request: Request, context: RouteContext) {
  const action = (await context.params).action || [];
  const name = action.join('/');
  const url = new URL(request.url);

  if (name === 'media') {
    const target = String(url.searchParams.get('url') || '');
    if (!isAllowedInstagramMediaUrl(target)) {
      return jsonResponse({ ok: false, error: 'media_origin_not_allowed' }, 403);
    }
    try {
      const upstream = await fetchAllowedInstagramMedia(target, request.headers.get('range') || undefined);
      if (!upstream || (!upstream.ok && upstream.status !== 206)) {
        return new Response(null, { status: upstream?.status || 502 });
      }
      const declaredLength = Number(upstream.headers.get('content-length') || 0);
      if (declaredLength > MAX_IG_MEDIA_BYTES) {
        return jsonResponse({ ok: false, error: 'media_too_large' }, 413);
      }
      const body = new Uint8Array(await upstream.arrayBuffer());
      if (body.byteLength > MAX_IG_MEDIA_BYTES) return new Response(null, { status: 413 });
      const headers = new Headers();
      for (const key of ['content-type', 'content-length', 'content-range', 'accept-ranges', 'etag']) {
        const value = upstream.headers.get(key);
        if (value) headers.set(key, value);
      }
      headers.set('Cache-Control', 'private, max-age=600');
      headers.set('Access-Control-Allow-Origin', '*');
      return new Response(body, { status: upstream.status, headers });
    } catch {
      return new Response(null, { status: 502 });
    }
  }

  if (name === 'rss-feed') {
    const feedUrl = String(url.searchParams.get('url') || '').trim();
    if (!feedUrl || feedUrl.length > 1024) {
      return jsonResponse({ ok: false, error: 'missing_url', message: 'آدرس فید RSS یا JSON وارد نشده است.' }, 400);
    }
    const result = await fetchInstagramRssFeed(feedUrl);
    if (!result.ok) return errorResponse(result);
    return jsonResponse({ ok: true, feedTitle: result.feedTitle, items: result.items }, 200, { 'Cache-Control': 'private, max-age=120' });
  }

  const token = extractBearerToken(request.headers.get('authorization') || undefined);
  if (!token) {
    return jsonResponse({ ok: false, error: 'missing_token', message: 'توکن معتبر Instagram Graph API ارسال نشده است.' }, 401);
  }

  if (name === 'profile') {
    const result = await fetchInstagramProfile(token);
    return result.ok ? jsonResponse({ ok: true, profile: result.data }) : errorResponse(result);
  }
  if (name === 'media-feed') {
    const rawLimit = Number(url.searchParams.get('limit') || 20);
    const result = await fetchInstagramMediaFeed(token, Number.isFinite(rawLimit) ? rawLimit : 20);
    return result.ok ? jsonResponse({ ok: true, items: Array.isArray(result.data.data) ? result.data.data : [] }) : errorResponse(result);
  }
  if (name === 'stories') {
    const result = await fetchInstagramStories(token, String(url.searchParams.get('userId') || ''));
    return result.ok ? jsonResponse({ ok: true, items: Array.isArray(result.data.data) ? result.data.data : [] }) : errorResponse(result);
  }
  if (name === 'conversations') {
    const result = await fetchInstagramConversations(token, 15);
    return result.ok ? jsonResponse({ ok: true, conversations: Array.isArray(result.data.data) ? result.data.data : [] }) : errorResponse(result);
  }

  return jsonResponse({ ok: false, error: 'not_found' }, 404);
}

export async function POST(request: Request, context: RouteContext) {
  const action = (await context.params).action || [];
  if (action.join('/') !== 'messages/send') return jsonResponse({ ok: false, error: 'not_found' }, 404);
  const token = extractBearerToken(request.headers.get('authorization') || undefined);
  if (!token) return jsonResponse({ ok: false, error: 'missing_token', message: 'توکن معتبر Instagram Graph API ارسال نشده است.' }, 401);
  const body = await request.json().catch(() => null) as { recipientId?: string; text?: string } | null;
  const result = await sendInstagramDirectMessage(token, String(body?.recipientId || ''), String(body?.text || ''));
  return result.ok ? jsonResponse({ ok: true }) : errorResponse(result);
}
