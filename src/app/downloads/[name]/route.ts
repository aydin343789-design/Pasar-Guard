import { readFile } from 'node:fs/promises';
import path from 'node:path';

export const dynamic = 'force-dynamic';

const FILES: Record<string, string> = {
  'pasargad-test.apk': 'application/vnd.android.package-archive',
  'pasargad-update.zip': 'application/zip',
};

export async function GET(_request: Request, context: { params: Promise<{ name: string }> }) {
  const { name } = await context.params;
  const type = Object.hasOwn(FILES, name) ? FILES[name] : undefined;
  if (!type) return new Response('not found', { status: 404 });
  try {
    const data = await readFile(path.join(process.cwd(), 'downloads', name));
    return new Response(new Uint8Array(data), {
      headers: { 'Content-Type': type, 'Content-Length': String(data.length), 'Content-Disposition': `attachment; filename="${name}"` },
    });
  } catch {
    return new Response('not found', { status: 404 });
  }
}
