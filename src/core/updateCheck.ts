/** Show the update dialog only when a newer APK release than the installed build exists. */
import { isNativeApp, nativeBridge, smartFetch } from './native';

export const RELEASES_API = 'https://api.github.com/repos/aydin343789-design/Pasar-Guard/releases/latest';
const DISMISSED_KEY = 'pasargad_update_dismissed_v1';

export interface ReleaseInfo { tag: string; name: string; apkUrl: string; releaseUrl: string }

interface GithubRelease {
  tag_name?: string;
  name?: string;
  html_url?: string;
  assets?: Array<{ name?: string; browser_download_url?: string }>;
}

export async function installedBuildNumber(compiled: number): Promise<number> {
  const bridge = nativeBridge();
  const native = bridge ? await bridge.getInfo().then((info) => Number(info.versionCode) || 0).catch(() => 0) : 0;
  return Math.max(native, compiled || 0);
}

export async function findNewRelease(compiledBuild: number): Promise<ReleaseInfo | null> {
  // Browsers cannot install an APK, and an unknown build must never nag.
  if (!isNativeApp()) return null;
  // Releases belong to the official app only (not to side-by-side test builds).
  const info = await nativeBridge()?.getInfo().catch(() => null);
  if (info?.packageName && info.packageName !== 'ir.pasargad.messenger') return null;
  const installed = await installedBuildNumber(compiledBuild);
  if (installed <= 1) return null;
  const response = await smartFetch(RELEASES_API, { headers: { Accept: 'application/vnd.github+json' } }).catch(() => null);
  if (!response?.ok) return null;
  const release = await response.json().catch(() => null) as GithubRelease | null;
  const latest = Number(release?.tag_name?.match(/(\d+)$/)?.[1] || 0);
  const apk = release?.assets?.find((asset) => asset.name?.toLowerCase().endsWith('.apk') && asset.browser_download_url);
  if (!release?.tag_name || !apk?.browser_download_url || latest <= installed) return null;
  if (localStorage.getItem(DISMISSED_KEY) === release.tag_name) return null;
  return {
    tag: release.tag_name,
    name: release.name || release.tag_name,
    apkUrl: apk.browser_download_url,
    releaseUrl: release.html_url || 'https://github.com/aydin343789-design/Pasar-Guard/releases',
  };
}

export function dismissRelease(tag: string) {
  localStorage.setItem(DISMISSED_KEY, tag);
}
