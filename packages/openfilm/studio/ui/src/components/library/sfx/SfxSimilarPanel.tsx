/**
 * 「相似音效」面板：给一条素材看 5 条音色相近的。
 *
 * 数据来自 `lib/similarity.ts` 的 `findSimilarAssets`（余弦相似度）：
 *  - 有音频指纹时按指纹比；
 *  - **没有指纹时退化成「标签 + 时长」的近似**（既有行为，这里原样沿用），
 *    界面上会明说这是估算，免得用户以为这是精确结论。
 *
 * 本组件**不自己取数**：素材、分析结果、标签都由 props 进
 * （面板已经在取这些了，组件不该再发一遍请求）。
 */
import React from 'react';
import { Play } from 'lucide-react';
import { useT } from '@/i18n';
import type { SfxAsset } from './lib/api';
import { findSimilarAssets } from './lib/similarity';
import type { Asset, AssetAnalysis } from './lib/types';

export interface SfxSimilarPanelProps {
  /** 作为参照的素材；null = 没有参照（面板空着） */
  asset: Asset | null;
  /** 候选素材（面板当前这一页或全库都行） */
  assets: readonly Asset[];
  /** 素材 id -> 分析结果（没有就是没有指纹） */
  analyses?: Record<string, AssetAnalysis>;
  /** 素材 id -> 标签 */
  tags?: Record<string, string[]>;
  /** 给几条（默认 5） */
  limit?: number;
  /** 点一条：打开 / 选中它 */
  onPick?: (asset: Asset) => void;
  /** 点播放 */
  onPlay?: (asset: Asset) => void;
  /** 标题（不给就用默认） */
  title?: string;
}

/**
 * 服务端的素材（`SfxAsset`）→ 模型层的素材（`Asset`）。
 *
 * 面板手上是服务端的形状，而 `findSimilarAssets` 吃的是模型层的形状；
 * 这里做一次窄化：**不猜**服务端没给的字段（`meta` 里的目录 / 标签由
 * `tags` 参数单独提供，`createdAt` 拿不到就空着 —— 它只用于「刚导入的排前面」，
 * 相似度不靠它）。
 */
export function toAsset(sfx: SfxAsset): Asset {
  /* 服务端这次带了 meta（`meta=1`）就沿用；没带 / 没写多归属时，
     用单值的 `folder` 补一份 `folders` —— 与索引侧的 `indexedFolders` 同口径，
     否则多归属素材在「未分类 / 目录」判断上会和服务端漂移。 */
  const meta: Record<string, unknown> = { ...(sfx.meta ?? {}) };
  if (sfx.folder) {
    meta.folder = sfx.folder;
    const many = Array.isArray(meta.folders) ? meta.folders : [];
    if (!many.length) meta.folders = [sfx.folder];
  }
  return {
    id: sfx.id,
    name: sfx.name,
    path: sfx.path,
    kind: 'audio',
    duration: sfx.duration,
    meta: Object.keys(meta).length ? meta : null,
    createdAt: sfx.createdAt ?? '',
    ...(sfx.ucsCatId ? { ucsCatId: sfx.ucsCatId } : {}),
    ...(typeof sfx.size === 'number' ? { size: sfx.size } : {}),
  };
}

/** 秒 → `m:ss` / `x.x s` */
function durationText(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '';
  if (seconds < 60) return `${seconds.toFixed(1)} s`;
  const m = Math.floor(seconds / 60);
  const s = Math.round(seconds % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function SfxSimilarPanel(props: SfxSimilarPanelProps) {
  const t = useT();
  const limit = props.limit ?? 5;
  const asset = props.asset;

  const items = React.useMemo(() => {
    if (!asset) return [];
    return findSimilarAssets({
      assetId: asset.id,
      assets: [...props.assets],
      analyses: props.analyses ?? {},
      tags: props.tags ?? {},
      limit,
    });
  }, [asset, props.assets, props.analyses, props.tags, limit]);

  /* 没有指纹 → 这份「相似」是按标签与时长估的，界面上说明 */
  const estimated = !!asset && !(props.analyses?.[asset.id]?.embedding?.length);

  return (
    <section aria-label={props.title ?? t('audioWork.sfxLib.similar.title')} className="flex min-h-0 flex-col gap-1">
      <header className="flex items-center gap-2">
        <h3 className="text-[12px] font-medium text-[var(--text)]">
          {props.title ?? t('audioWork.sfxLib.similar.title')}
        </h3>
        {asset ? <span className="min-w-0 flex-1 truncate text-[11.5px] text-[var(--text-faint)]">{asset.name}</span> : null}
      </header>

      {!asset ? null : items.length === 0 ? (
        <p className="px-1 py-2 text-[11.5px] text-[var(--text-faint)]">{t('audioWork.sfxLib.similar.empty')}</p>
      ) : (
        <ul className="flex min-h-0 flex-col gap-0.5 overflow-y-auto">
          {items.map((item) => (
            <li key={item.asset.id}>
              <div
                role="button"
                tabIndex={0}
                onClick={() => props.onPick?.(item.asset)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    props.onPick?.(item.asset);
                  }
                }}
                className="flex cursor-default items-center gap-2 rounded-md px-1 py-1 hover:bg-[var(--bg-hover)]"
              >
                {props.onPlay ? (
                  <button
                    type="button"
                    aria-label={t('audioWork.sfxLib.play')}
                    onClick={(e) => {
                      e.stopPropagation();
                      props.onPlay?.(item.asset);
                    }}
                    className="grid h-5 w-5 shrink-0 place-items-center rounded-full text-[var(--text-muted)] hover:bg-[var(--bg-pressed)] hover:text-[var(--text)]"
                  >
                    <Play size={10} fill="currentColor" />
                  </button>
                ) : null}
                <span className="min-w-0 flex-1 truncate text-[12px] text-[var(--text)]">{item.asset.name}</span>
                <span className="shrink-0 text-[11px] text-[var(--text-faint)]">{durationText(item.asset.duration)}</span>
                <span className="shrink-0 text-[11px] text-[var(--text-muted)]">
                  {t('audioWork.sfxLib.similar.percent').replace('{n}', String(item.percent))}
                </span>
              </div>
            </li>
          ))}
        </ul>
      )}

      {estimated ? (
        <p className="px-1 text-[11px] text-[var(--text-faint)]">{t('audioWork.sfxLib.similar.estimated')}</p>
      ) : null}
    </section>
  );
}

export default SfxSimilarPanel;
