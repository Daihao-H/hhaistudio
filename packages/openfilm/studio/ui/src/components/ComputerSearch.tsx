/**
 * 本机搜索的结果（素材面板放大镜的第二半）：这台电脑上的图片、音频、视频，一条一行，点「加入」就按素材面板
 * 自己的导入搬进工程（复制一份），不另开窗口、不另建一条导入路径。
 *
 * 三类默认全开；关掉的一类不再列。没有结果时照主进程的原话说为什么（没装 Everything / 没在运行 / 这台系统不支持），
 * 不把「问不到」写成「没有找到」。
 */
import React from 'react';
import { ArrowLeft, FileAudio, FileImage, FileVideo, Loader2, Plus } from 'lucide-react';
import { useT } from '@/i18n';
import type { HostComputerSearch, HostSearchAnswer } from '@/lib/host';
import { allSearchKinds, countOf, hitLines, machineNoteKey, SEARCH_KINDS, sizeText, toggleSearchKind, visibleHits, type SearchKind } from '@/lib/computer-search';
import { Tooltip } from './Tooltip';

export interface ComputerSearchProps {
  /** 主进程的本机搜索（`studioHost.computerSearch`）；调用方只在有时才挂这个组件 */
  search: HostComputerSearch;
  /** 放大镜里的字：它变了就重新问一次（少数顿之后，免得一个字一问） */
  query: string;
  /** 要几条（默认由主进程定） */
  limit?: number;
  /** 回到工程素材（breadcrumb 一样的那一下） */
  onBack: () => void;
  /** 加入工程：调用方走素材面板自己的 `onBring`（复制），回来的是落在工程里的那一刻（成功即可） */
  onImport: (path: string) => Promise<unknown>;
  /** 一句话的失败提示（走素材面板自己的 notice 条） */
  onProblem?: (text: string) => void;
}

const ICONS: Record<SearchKind, React.ComponentType<{ size?: number; className?: string }>> = {
  image: FileImage,
  audio: FileAudio,
  video: FileVideo,
};

export function ComputerSearch({ search, query, limit, onBack, onImport, onProblem }: ComputerSearchProps) {
  const t = useT();
  const [answer, setAnswer] = React.useState<HostSearchAnswer | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [kinds, setKinds] = React.useState<SearchKind[]>(() => allSearchKinds());
  /* 每条自己的加入状态：点了在搬、搬完了打勾（同一行不再点第二次） */
  const [added, setAdded] = React.useState<Record<string, 'busy' | 'done'>>({});
  /* 一次只要最后那一问的答案：先发的慢回答不许盖掉后发的 */
  const seq = React.useRef(0);

  const run = React.useCallback(async () => {
    const text = query.trim();
    const mine = ++seq.current;
    if (!text) { setAnswer(null); setBusy(false); return; }
    setBusy(true);
    try {
      const got = await search.computer(text, limit);
      if (mine === seq.current) setAnswer(got);
    } catch (error) {
      if (mine !== seq.current) return;
      setAnswer({ ok: false, items: [], counts: { image: 0, audio: 0, video: 0 }, reason: 'failed' });
      onProblem?.(error instanceof Error && error.message ? error.message : t('media.searchMachineFailed'));
    } finally {
      if (mine === seq.current) setBusy(false);
    }
  }, [limit, onProblem, query, search, t]);

  /* 问得慢（es 一次一两百毫秒，冷的时候半秒）：等字停下来再问，不是每敲一个字问一次 */
  React.useEffect(() => {
    const timer = window.setTimeout(() => { void run(); }, 320);
    return () => window.clearTimeout(timer);
  }, [run]);

  const shown = visibleHits(answer?.items ?? [], kinds);
  /* 三类全关：结果问到了，只是一条都不列——说一句，不留一片空白 */
  const note = machineNoteKey(answer) || (!shown.length && answer?.ok && answer.items.length ? 'noKind' : '');

  /* Everything 没开：这一下把它拉起来；没装：一键下载官方安装包并启动（安装界面里的选项仍由人决定） */
  const [fixing, setFixing] = React.useState(false);
  const fix = async (which: string) => {
    if (!search.setup || fixing) return;
    setFixing(true);
    try {
      const asking = which === 'notRunning' ? 'launch' : 'install';
      const got = await search.setup(asking);
      if (got?.action === 'download') onProblem?.(t('media.searchMachineGetEverything'));
      /* Everything 起来要一会儿（建索引更久）：给两秒再问，紧接着问只会得到同一个「没在运行」 */
      window.setTimeout(() => { void run(); }, 2000);
    } catch (error) {
      onProblem?.(error instanceof Error && error.message ? error.message : t('media.searchMachineFailed'));
    } finally {
      setFixing(false);
    }
  };

  const join = async (path: string) => {
    if (added[path] === 'busy' || added[path] === 'done') return;
    setAdded((all) => ({ ...all, [path]: 'busy' }));
    try {
      await onImport(path);
      setAdded((all) => ({ ...all, [path]: 'done' }));
    } catch (error) {
      setAdded((all) => {
        const next = { ...all };
        delete next[path];
        return next;
      });
      onProblem?.(error instanceof Error && error.message ? error.message : t('media.searchMachineFailed'));
    }
  };

  return (
    <div data-computer-search="" className="flex flex-col gap-1.5 pb-3">
      {/* 这是哪：回到工程素材、以及三类各多少（默认全开） */}
      <div className="flex min-h-7 flex-wrap items-center gap-1.5 pt-1 text-[13px]">
        <button type="button" data-computer-search-back="" onClick={onBack}
          className="inline-flex h-6 items-center gap-1 rounded-[6px] px-1.5 text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)]">
          <ArrowLeft size={12} />{t('media.searchMachineBack')}
        </button>
        <span className="font-medium text-[var(--text)]">{t('media.searchMachineTitle')}</span>
        <span className="text-[var(--text-faint)]">·</span>
        <span className="text-[var(--text-muted)]">{t('media.searchMachineHint')}</span>
        <span className="ml-auto flex items-center gap-1">
          {SEARCH_KINDS.map((kind) => {
            const on = kinds.includes(kind);
            const Icon = ICONS[kind];
            return (
              <button key={kind} type="button" data-computer-kind={kind} aria-pressed={on}
                onClick={() => setKinds((was) => toggleSearchKind(was, kind))}
                className={`inline-flex h-6 items-center gap-1 rounded-[6px] px-1.5 transition ${on ? 'bg-[var(--bg-pressed)] text-[var(--text)]' : 'bg-[var(--bg-hover)] text-[var(--text-faint)] hover:text-[var(--text-muted)]'}`}>
                <Icon size={12} />{t(`media.filter_${kind}`)}
                <span className="tabular-nums text-[var(--text-faint)]">{countOf(answer, kind)}</span>
              </button>
            );
          })}
        </span>
      </div>

      {/* 问不动的时候说清楚是哪一种，而不是一句「没有找到」 */}
      {note ? (
        <div data-computer-note={note} className="flex items-start gap-2 rounded-[6px] bg-[var(--bg-hover)] px-2.5 py-2 text-[12px] leading-relaxed text-[var(--text-muted)]">
          {busy && note === 'loading' ? <Loader2 size={13} className="mt-0.5 shrink-0 animate-spin" /> : null}
          <span className="min-w-0 flex-1">
            {t(`media.searchMachine${note.charAt(0).toUpperCase()}${note.slice(1)}`).replace('{q}', query.trim())}
          </span>
          {/* 没装 / 没开时给一下：装了没开就拉起来，没装就开官方下载页——不随包 Everything 本体 */}
          {(note === 'notRunning' || note === 'noEverything') && search.setup ? (
            <button type="button" data-computer-fix={note} disabled={fixing}
              onClick={() => void fix(note)}
              className="inline-flex h-6 shrink-0 items-center gap-1 rounded-[6px] bg-[var(--bg-pressed)] px-2 text-[12px] text-[var(--text)] transition hover:bg-[var(--bg-hover)]">
              {fixing ? <Loader2 size={11} className="animate-spin" /> : null}
              {t(note === 'notRunning' ? 'media.searchMachineOpenEverything' : 'media.searchMachineInstallEverything')}
            </button>
          ) : null}
        </div>
      ) : null}

      {/* 结果：一条一行（名字 + 文件夹 + 大小 + 加入）。没有缩略图——这些文件还不在工程里，先让人认名字 */}
      {shown.length ? (
        <div className="flex flex-col">
          {shown.map((hit) => {
            const Icon = ICONS[hit.kind];
            const state = added[hit.path];
            const { name, where } = hitLines(hit);
            return (
              <div key={hit.path} data-computer-hit={hit.path}
                className="group flex items-center gap-2 rounded-[6px] px-1.5 py-1 transition hover:bg-[var(--bg-hover)]">
                <Icon size={14} className="shrink-0 text-[var(--text-muted)]" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13px] text-[var(--text)]" title={hit.path}>{name}</span>
                  <span className="block truncate text-[11px] text-[var(--text-faint)]" title={hit.path}>{where}</span>
                </span>
                <span className="shrink-0 tabular-nums text-[11px] text-[var(--text-faint)]">{sizeText(hit.size)}</span>
                <Tooltip label={t('media.searchMachineAdd')} side="bottom">
                  <button type="button" data-computer-add={hit.path} disabled={state === 'busy' || state === 'done'}
                    onClick={() => void join(hit.path)}
                    className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-[6px] transition ${state === 'done' ? 'text-[var(--accent)]' : 'text-[var(--text-muted)] hover:bg-[var(--bg-pressed)] hover:text-[var(--text)]'}`}>
                    {state === 'busy' ? <Loader2 size={12} className="animate-spin" /> : state === 'done' ? <span className="text-[11px]">✓</span> : <Plus size={13} />}
                  </button>
                </Tooltip>
              </div>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}
