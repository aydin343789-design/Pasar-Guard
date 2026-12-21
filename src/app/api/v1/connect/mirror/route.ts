import { fetchMirrorPosts } from '@/server/connectStore';
import { jsonResponse, optionsResponse } from '@/server/http';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const url = new URL(request.url);
  const username = url.searchParams.get('username') || '';
  try {
    const data = await fetchMirrorPosts(username);
    return jsonResponse({
      ok: true,
      title: data.title,
      subscribers: data.subscribers,
      avatarUrl: data.avatarUrl,
      route: data.route,
      posts: data.posts,
    });
  } catch (err) {
    return jsonResponse({ ok: false, error: 'mirror_failed', message: String((err as Error)?.message || err).slice(0, 160) }, 502);
  }
}

export async function OPTIONS() {
  return optionsResponse();
}
