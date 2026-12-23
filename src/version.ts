import { isTauriRuntime } from './services/backend';

declare const __APP_VERSION__: string;

export const APP_VERSION: string =
  typeof __APP_VERSION__ === 'string' && __APP_VERSION__.trim() ? __APP_VERSION__.trim() : '2.0.0';

export const APP_GITHUB_REPO = 'alesplat/myLife';
export const APP_RELEASES_URL = `https://github.com/${APP_GITHUB_REPO}/releases/latest`;
export const APP_ALL_RELEASES_URL = `https://github.com/${APP_GITHUB_REPO}/releases`;

export function formatVersionBadge(rawVersion: string = APP_VERSION): string {
  const clean = rawVersion.replace(/^v/i, '').trim();
  const parts = clean.split('.');
  if (parts.length === 3 && parts[2] === '0') {
    return `v${parts[0]}.${parts[1]}`;
  }
  return `v${clean}`;
}

export const APP_VERSION_LABEL = formatVersionBadge(APP_VERSION);

export type AppRuntimeChannel = 'Desktop' | 'Dev' | 'Web';

export function getAppRuntimeChannel(): AppRuntimeChannel {
  if (isTauriRuntime()) return 'Desktop';
  if (typeof window !== 'undefined' && /\/dev(\/|$)/i.test(window.location.pathname)) {
    return 'Dev';
  }
  return 'Web';
}

export function compareSemver(a: string, b: string): number {
  const parse = (v: string) =>
    v
      .replace(/^v/i, '')
      .split('-')[0]
      .split('.')
      .map((n) => parseInt(n, 10) || 0);
  const pa = parse(a);
  const pb = parse(b);
  const len = Math.max(pa.length, pb.length, 3);
  for (let i = 0; i < len; i++) {
    const diff = (pa[i] || 0) - (pb[i] || 0);
    if (diff !== 0) return diff > 0 ? 1 : -1;
  }
  return 0;
}

export interface DesktopReleaseInfo {
  tagName: string;
  versionLabel: string;
  name: string;
  publishedAt: string | null;
  htmlUrl: string;
  isNewer: boolean;
  exeInstallerUrl: string | null;
  msiInstallerUrl: string | null;
  portableExeUrl: string | null;
}

interface GithubReleaseAsset {
  name?: string;
  browser_download_url?: string;
}

interface GithubReleasePayload {
  tag_name?: string;
  name?: string;
  published_at?: string;
  html_url?: string;
  assets?: GithubReleaseAsset[];
}

export async function fetchLatestDesktopRelease(): Promise<DesktopReleaseInfo> {
  const res = await fetch(`https://api.github.com/repos/${APP_GITHUB_REPO}/releases/latest`, {
    headers: { Accept: 'application/vnd.github+json' },
    cache: 'no-store',
  });
  if (!res.ok) {
    throw new Error(`Controllo aggiornamenti non riuscito (HTTP ${res.status})`);
  }
  const data = (await res.json()) as GithubReleasePayload;
  const tagName = String(data.tag_name || '').trim() || APP_VERSION_LABEL;
  const assets = Array.isArray(data.assets) ? data.assets : [];

  const msiAsset = assets.find((a) => /\.msi$/i.test(a.name || ''));
  const nsisExeAsset = assets.find(
    (a) => /\.exe$/i.test(a.name || '') && !/portable/i.test(a.name || '')
  );
  const portableExeAsset = assets.find(
    (a) => /\.exe$/i.test(a.name || '') && /portable/i.test(a.name || '')
  );

  return {
    tagName,
    versionLabel: formatVersionBadge(tagName),
    name: String(data.name || tagName),
    publishedAt: data.published_at || null,
    htmlUrl: data.html_url || APP_RELEASES_URL,
    isNewer: compareSemver(tagName, APP_VERSION) > 0,
    exeInstallerUrl: nsisExeAsset?.browser_download_url || null,
    msiInstallerUrl: msiAsset?.browser_download_url || null,
    portableExeUrl: portableExeAsset?.browser_download_url || null,
  };
}
