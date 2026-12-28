import { fetchAllowedInstagramMedia, isAllowedInstagramMediaUrl } from '@/server/instagramBridge';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_MEDIA_BYTES = 25 * 1024 * 1024;

export async function GET(request: Request) {
  const url = new URL(request.url).searchParams.get('url') || '';
  if (!isAllowedInstagramMediaUrl(url)) return Response.json({ ok: false, error: 'media_origin_not_allowed' }, { status: 403 });
  try {
    const upstream = await fetchAllowedInstagramMedia(url, request.headers.get('range') || undefined);
    if (!upstream || (!upstream.ok && upstream.status !== 206)) return new Response(null, { status: upstream?.status || 502 });
    const declared = Number(upstream.headers.get('content-length') || 0);
    if (declared > MAX_MEDIA_BYTES) return Response.json({ ok: false, error: 'media_too_large' }, { status: 413 });
    const bytes = await upstream.arrayBuffer();
    if (bytes.byteLength > MAX_MEDIA_BYTES) return new Response(null, { status: 413 });
    const headers = new Headers();
    for (const name of ['content-type', 'content-length', 'content-range', 'accept-ranges', 'etag']) {
      const value = upstream.headers.get(name);
      if (value) headers.set(name, value);
    }
    headers.set('Cache-Control', 'private, max-age=600');
    return new Response(bytes, { status: upstream.status, headers });
  } catch {
    return new Response(null, { status: 502 });
  }
}