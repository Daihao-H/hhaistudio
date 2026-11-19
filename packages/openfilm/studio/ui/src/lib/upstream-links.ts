/**
 * 上游的地址：一个都不画。
 *
 * 上游的目录、账号与服务数据里带着上游自己的地址（官网、账号页、仓库、社区邀请）。口径 v7「上游外链全线移除」：
 * 这些地址在界面上**不渲染** —— 不是空 href，也不是点了没反应的按钮，而是那个位置根本没有这个链接。
 *
 * 判定依据写死在这里，可复现、可机检：
 *  - UPSTREAM_HOSTS：上游自己的域名（连同它的子域名）。
 *  - UPSTREAM_ACCOUNTS：上游自己的账号 / 仓库（主机名 + 账号名；路径按**整段**比，`openfilm-extra` 不是 `openfilm`）。
 *  - UPSTREAM_SHARED：上游自己在**共享主机**上的地址（主机不是上游的，但那个地址是上游的）。
 *
 * 两档判定，用途不同：
 *  - `safeExternalUrl`：给**目录数据带来**的链接用 —— 判上游身份（域名 / 账号）。
 *  - `safeBrandUrl`：给**产品配置**里的品牌外链用 —— 连上游在共享主机上的地址一起作废
 *    （那份配置是我们自己的一份清单，里面出现上游的地址就是残留）。
 *
 * ⚠️ 这个文件是整个界面上**唯一**允许出现上游主机名的地方：它是被拦截的名单，不是出链。
 *    别的文件里再出现上游的地址，就是回归（门禁应当把本文件列为唯一例外）。
 */

/** 上游自己的域名（及其子域名）。 */
export const UPSTREAM_HOSTS: readonly string[] = ['openfilm.dev'];

/** 上游自己的账号 / 仓库：主机名 + 账号名。 */
export interface UpstreamAccount {
  /** 账号所在的主机名 */
  host: string;
  /** 账号名（路径的第一段，按整段比） */
  account: string;
}

/** 上游自己的账号 / 仓库。 */
export const UPSTREAM_ACCOUNTS: readonly UpstreamAccount[] = [
  { host: 'github.com', account: 'openfilm' },
];

/** 上游自己在共享主机上的地址：主机不是上游的，那个地址是上游的。 */
export interface UpstreamSharedAddress {
  /** 主机名 */
  host: string;
  /** 路径的前几段（按整段比） */
  path: string;
}

/** 上游自己在共享主机上的地址。 */
export const UPSTREAM_SHARED: readonly UpstreamSharedAddress[] = [
  { host: 'discord.gg', path: '/dgk4MtNWFZ' },
];

/** 一个地址解析出来的主机名、路径第一段与路径各段；解析不出来就是 null。 */
function parts(value: unknown): { host: string; account: string; segments: string[] } | null {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text) return null;
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  const segments = url.pathname.split('/').filter(Boolean);
  return { host: url.hostname.toLowerCase(), account: (segments[0] ?? '').toLowerCase(), segments };
}

/** 这个主机名是不是上游自己的（含子域名）。 */
export function isUpstreamHostname(hostname: string): boolean {
  const host = hostname.toLowerCase();
  return UPSTREAM_HOSTS.some((up) => host === up || host.endsWith(`.${up}`));
}

/** 这个地址是不是上游自己的身份（域名或账号）。 */
export function isUpstreamUrl(value: unknown): boolean {
  const parsed = parts(value);
  if (!parsed) return false;
  const { host, account } = parsed;
  if (isUpstreamHostname(host)) return true;
  return UPSTREAM_ACCOUNTS.some((acc) => host === acc.host.toLowerCase() && account === acc.account.toLowerCase());
}

/** 这个地址是不是上游的（上游的身份，或上游在共享主机上的那个地址）。 */
export function isUpstreamAddress(value: unknown): boolean {
  if (isUpstreamUrl(value)) return true;
  const parsed = parts(value);
  if (!parsed) return false;
  const { host, segments } = parsed;
  return UPSTREAM_SHARED.some((shared) => {
    if (host !== shared.host.toLowerCase()) return false;
    const wanted = shared.path.split('/').filter(Boolean);
    return wanted.length > 0 && wanted.every((one, i) => segments[i]?.toLowerCase() === one.toLowerCase());
  });
}

/**
 * 一个能画出来的外链地址（目录数据带来的）：http(s) 的、且不是上游的身份。
 * 不能画的时候给 null —— 界面上就不画它（不是空 href，也不是禁用的按钮）。
 */
export function safeExternalUrl(value: unknown): string | null {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text) return null;
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  return isUpstreamUrl(text) ? null : text;
}

/**
 * 一个能画出来的品牌外链地址（产品配置里的）：http(s) 的、且不是上游的地址
 * （上游的身份，连同上游在共享主机上的那个地址）。
 */
export function safeBrandUrl(value: unknown): string | null {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text) return null;
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  return isUpstreamAddress(text) ? null : text;
}
