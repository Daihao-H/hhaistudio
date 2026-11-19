/**
 * 品牌自己的外链：官网、账户 / 充值入口、文档、社区、创作者渠道、更新日志、如何添加服务商。
 *
 * 一切都来自产品配置（packages/openfilm/product.json 的 `links` 段，编译期由 vite 注入），
 * **默认没有**：没有自有域名就没有这个链接，界面上也不画它 —— 不是空 href，也不是点了没反应的按钮。
 * 自有域名到位后只改 product.json 一处，再重建一次 UI 产物即可，不动任何业务组件。
 *
 * 写坏了的值当没有（回退到「无值」，而不是打断设置界面）。
 *
 * 配置里若填了**上游的地址**（上游域名 / 上游仓库 / 上游的社区邀请），一律当没有 —— 口径 v7「上游外链全线移除」。
 * 判定在 `upstream-links.ts`（唯一允许出现上游主机名的文件），出口统一过 `safeBrandUrl`。
 */

import { safeBrandUrl } from './upstream-links.ts';

/* 编译期注入（vite 的 define）：产品配置里的 links 段；node --test 跑测试时没有这个常量。 */
declare const __HHAI_BRAND_LINKS__: string | undefined;

/** 配置里的一段：每个地址都可以没有。 */
export interface BrandLinksConfig {
  /** 官网主机名（不带 https://） */
  site?: string;
  /** 账户 / 充值入口的完整地址（不写就按官网主机名拼 /account） */
  account?: string;
  /** 文档 */
  docs?: string;
  /** 更新日志 / 发版页 */
  changelog?: string;
  /** 如何添加一个内置服务商 */
  contributing?: string;
  /** 社区 */
  community?: { discordZh?: string; discordEn?: string; discussions?: string };
  /** 创作者：账号名与各平台主页 */
  creator?: { handle?: string; rednote?: string; bilibili?: string; douyin?: string; instagram?: string; youtube?: string };
}

/** 品牌外链：界面里所有指向品牌自己的地方都从这里取。没有就是 null（= 界面上不画）。 */
export interface BrandLinks {
  /** 官网主机名 */
  site: string | null;
  /** 官网地址 */
  siteUrl: string | null;
  /** 账户 / 充值入口 */
  accountUrl: string | null;
  /** 文档 */
  docsUrl: string | null;
  /** 更新日志 / 发版页 */
  changelogUrl: string | null;
  /** 如何添加一个内置服务商 */
  contributingUrl: string | null;
  /** 社区 */
  community: { discordZh: string | null; discordEn: string | null; discussions: string | null };
  /** 创作者：账号名与各平台主页（没有主页的平台不出现） */
  creator: { handle: string | null; channels: { id: string; href: string }[] };
}

/** 一个主机名：像主机名才算数，否则当没有。 */
const host = (value: unknown): string | null => {
  const text = typeof value === 'string' ? value.trim() : '';
  return /^[a-z0-9][a-z0-9.-]*(:\d+)?$/i.test(text) ? text : null;
};

/** 一个账号名：不为空、不带空格。 */
const handle = (value: unknown): string | null => {
  const text = typeof value === 'string' ? value.trim() : '';
  return text && !/\s/.test(text) ? text : null;
};

/** 创作者渠道的名字与顺序（固定的）；每个平台的主页从配置里来。 */
const CREATOR_IDS = ['rednote', 'bilibili', 'douyin', 'instagram', 'youtube'] as const;

/**
 * 配置里的一份品牌外链。没有就是没有：官网、账户、文档、更新日志、社区、创作者渠道各自独立，
 * 写坏了的那一个当没有（不影响别的）。
 *
 * 自有域名（`site`）是全部品牌外链的前提：没有它、或它本身指向上游，就一个品牌外链都不画 —— 与文件开头的
 * 「没有自有域名就没有这个链接」同一口径。每个地址再各自过 `safeBrandUrl`（命中上游的域名 / 仓库 / 社区邀请、
 * 或非 http(s) → 作废），所以配置里误填上游地址时，派生的地址一并变 null，界面据此不渲染（不是空 href）。
 */
export function brandLinksOf(config: unknown): BrandLinks {
  const raw = (config && typeof config === 'object' ? config : {}) as BrandLinksConfig;
  const named = host(raw.site);
  /* site 只是主机名：拼成 https 地址交给同一套上游判定，命中上游就当没有自有域名 */
  const site = named !== null && safeBrandUrl(`https://${named}`) !== null ? named : null;
  /* 没有自有域名时任何品牌外链都不成立（null，界面不画）；有域名时再逐个过 safeBrandUrl */
  const link = (value: unknown): string | null => (site ? safeBrandUrl(value) : null);
  const community = (raw.community && typeof raw.community === 'object' ? raw.community : {}) as NonNullable<BrandLinksConfig['community']>;
  const creator = (raw.creator && typeof raw.creator === 'object' ? raw.creator : {}) as NonNullable<BrandLinksConfig['creator']>;
  const creatorHandle = handle(creator.handle);
  const channels = CREATOR_IDS
    .map((id): { id: string; href: string } | null => {
      /* Instagram 与 YouTube 的主页可以按账号名拼出来（写了自己的账号名就有这两个渠道） */
      const own = id === 'instagram'
        ? link(creator.instagram) ?? (site && creatorHandle ? safeBrandUrl(`https://www.instagram.com/${creatorHandle}/`) : null)
        : id === 'youtube'
          ? link(creator.youtube) ?? (site && creatorHandle ? safeBrandUrl(`https://www.youtube.com/@${creatorHandle}`) : null)
          : link(creator[id]);
      return own ? { id, href: own } : null;
    })
    .filter((one): one is { id: string; href: string } => one !== null);
  return {
    site,
    siteUrl: site ? `https://${site}` : null,
    accountUrl: link(raw.account) ?? (site ? `https://${site}/account` : null),
    docsUrl: link(raw.docs),
    changelogUrl: link(raw.changelog),
    contributingUrl: link(raw.contributing),
    community: {
      discordZh: link(community.discordZh),
      discordEn: link(community.discordEn),
      discussions: link(community.discussions),
    },
    creator: { handle: creatorHandle, channels },
  };
}

/** 产品配置里注入进来的那一份（没有就是空的）。 */
function injected(): unknown {
  if (typeof __HHAI_BRAND_LINKS__ === 'undefined') return {};
  try {
    return JSON.parse(__HHAI_BRAND_LINKS__);
  } catch {
    return {};
  }
}

/** 品牌外链：界面里所有指向品牌自己的地方都从这里取。 */
export const BRAND: BrandLinks = brandLinksOf(injected());
