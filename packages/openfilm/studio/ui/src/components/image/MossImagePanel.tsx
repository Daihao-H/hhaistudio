/**
 * MOSS-Image 的出图面板：素材库「图片」页与画布工具栏都用它。
 *
 * 出图走的是本机 provider（studio/server/providers/local.mjs 的 image）：`/api/get` 拿 receipt，
 * 进度问 `/api/local-image/runs/<taskId>`，取消就是中断这次请求（provider 会跟着停）。
 */
import * as React from 'react';
import { api, receiptOf, type MossStatus } from '@/api';
import { studioHost } from '@/lib/host';
import { clearResourceDrag, dragPicture, setResourceDragData, type ResourceDragItem } from '@/lib/resource-drag';
import { useT } from '@/i18n';

const LABEL = 'block text-[12px] font-medium text-[var(--text-muted)]';
const FIELD = 'w-full rounded-[6px] border border-[var(--border)] bg-[var(--surface)] px-2 py-1.5 text-[13px] text-[var(--text)] outline-none focus:border-[var(--primary)]';
const RATIOS = ['1:1', '4:3', '3:4', '16:9', '9:16'];
const QUALITIES = ['low', 'medium', 'high', 'xhigh', 'max'];

/** 一次出图任务：挂在模块级，面板卸载（切素材分类、切项目、关画布浮层）不取消任务，重开时按 taskId 接回 */
type ImageRun = {
  taskId: string;
  at: number;
  busy: boolean;
  pct: number | null;
  note: string;
  error: string;
  made: string[];
  controller: AbortController;
};
let imageRun: ImageRun | null = null;
const imageRunListeners = new Set<() => void>();
const putImageRun = (next: ImageRun) => {
  imageRun = next;
  for (const listener of imageRunListeners) listener();
};

/** 面板订阅任务表：任务在面板关掉后继续跑，回来后看到的是同一份进度与结果 */
function useImageRun(): ImageRun | null {
  return React.useSyncExternalStore(
    (listener) => { imageRunListeners.add(listener); return () => { imageRunListeners.delete(listener); }; },
    () => imageRun,
  );
}

/** 开一次出图：进度、结果、失败都写进模块级任务表；只有用户点“取消”才中断请求 */
function startImageRun(ask: { folder: string; prompt: string; ratio: string; quality: string; seed: string; ref: { path: string } | null; strength: number }) {
  if (imageRun?.busy) return;
  const at = Date.now();
  const taskId = `img-${at.toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  const controller = new AbortController();
  putImageRun({ taskId, at, busy: true, pct: null, note: '', error: '', made: imageRun?.made ?? [], controller });
  const seedNumber = Number(ask.seed.trim());
  const poll = window.setInterval(() => {
    void api.mossRun(taskId).then((where) => {
      if (!imageRun || imageRun.taskId !== taskId) return;
      putImageRun({
        ...imageRun,
        pct: typeof where.percent === 'number' ? where.percent : typeof where.pct === 'number' ? where.pct : null,
        note: where.message ?? '',
      });
    }).catch(() => { /* 还没登记或已经结束 */ });
  }, 1500);
  void (async () => {
    let failure = '';
    let src = '';
    try {
      const text = await api.make(ask.folder, 'image', {
        prompt: ask.prompt, ratio: ask.ratio, quality: ask.quality, taskId,
        /* image 的 out 是必填的落点名（get.mjs）：用本次运行的时间戳起名，张张不重名 */
        out: `moss-${at.toString(36)}`,
        ...(ask.seed.trim() && Number.isFinite(seedNumber) ? { seed: String(seedNumber) } : {}),
        /* 图生图：参考图绝对路径与强度（providers/local.mjs → moss.mjs → LoadImage + VAEEncode） */
        ...(ask.ref ? { ref: ask.ref.path, strength: String(ask.strength) } : {}),
      }, { via: 'local', model: 'moss_image_int8', yes: true }, controller.signal);
      const receipt = receiptOf(text) as { images?: Array<{ src?: string }> };
      src = receipt.images?.[0]?.src ?? '';
      if (!src) throw new Error(text.slice(0, 200));
    } catch (e) {
      /* 只有用户点“取消”才吞掉；其余失败要说出来 */
      if (!controller.signal.aborted) failure = e instanceof Error ? e.message : String(e);
    } finally {
      window.clearInterval(poll);
      if (imageRun?.taskId === taskId) {
        putImageRun({
          ...imageRun,
          busy: false,
          pct: null,
          note: '',
          error: failure,
          made: src ? [src, ...imageRun.made.filter((one) => one !== src)] : imageRun.made,
        });
      }
    }
  })();
}

export function MossImagePanel({ folder, projectId, onAdd, onOpenSettings, onClose }: {
  folder?: string | null;
  projectId?: string | null;
  /** a picture that was made, added to the timeline (library) or the board (canvas) */
  onAdd?: (path: string) => void;
  onOpenSettings?: () => void;
  onClose?: () => void;
}) {
  const t = useT();
  const [status, setStatus] = React.useState<MossStatus | null>(null);
  const [prompt, setPrompt] = React.useState('');
  const [ratio, setRatio] = React.useState('1:1');
  const [quality, setQuality] = React.useState('medium');
  const [seed, setSeed] = React.useState('');
  const [now, setNow] = React.useState(() => Date.now());
  /** 出图任务的状态都来自模块级任务表：卸载面板不会中断，重开时接回同一份 */
  const task = useImageRun();
  const busy = task?.busy ?? false;
  const pct = task?.pct ?? null;
  const note = task?.note ?? '';
  const error = task?.error ?? '';
  const made = task?.made ?? [];
  const startedAt = busy ? task?.at ?? null : null;
  /** 这台电脑的档位：出图尺寸与步数由它决定（src/perf-profile.mjs），面板只把结果说出来 */
  const [plan, setPlan] = React.useState<{ width: number; steps: number } | null>(null);
  /** 图生图的参考图：本机绝对路径（后端复制进 ComfyUI input）+ 预览地址；strength 越低越像参考图 */
  const [ref, setRef] = React.useState<{ path: string; url: string } | null>(null);
  const [strength, setStrength] = React.useState(0.6);
  const refInput = React.useRef<HTMLInputElement | null>(null);

  /* 换图或关面板时释放预览用的 object URL */
  React.useEffect(() => () => { if (ref) URL.revokeObjectURL(ref.url); }, [ref]);

  const pickRef = (file: File | null | undefined) => {
    if (!file) return;
    /* Electron 宿主给得出本机路径；浏览器里没有宿主就没有图生图 */
    const path = studioHost?.folders?.pathOf(file) ?? '';
    if (!path) return;
    if (ref) URL.revokeObjectURL(ref.url);
    setRef({ path, url: URL.createObjectURL(file) });
  };

  /* 状态每 3s 读一次：ComfyUI 起来了、权重下完了，这里就跟着变 */
  React.useEffect(() => {
    let stopped = false;
    const read = () => { void api.mossStatus().then((s) => { if (!stopped) setStatus(s); }).catch(() => { /* 服务刚起时读不到，下一次再读 */ }); };
    read();
    const timer = window.setInterval(read, 3000);
    return () => { stopped = true; window.clearInterval(timer); };
  }, []);

  React.useEffect(() => {
    if (startedAt === null) return undefined;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [startedAt]);

  /* 档位只在打开面板时读一次：硬件不会在出图中途变，改了设置重开面板即可看到新值 */
  React.useEffect(() => {
    let stopped = false;
    void api.performance().then((report) => {
      if (!stopped) setPlan({ width: report.profile.image.width, steps: report.profile.image.steps });
    }).catch(() => { /* 读不到就不显示，不影响出图 */ });
    return () => { stopped = true; };
  }, []);

  const weights = status?.weights;
  const ready = Boolean(status?.configured && status.runtime?.installed && weights?.dit && weights?.clip && weights?.vae);
  const why = !status || ready ? '' : !status.configured ? t('mossImage.unconfigured')
    : !status.runtime?.installed ? t('mossImage.missing')
      : (status.message || t('mossImage.loading'));
  const line = !status ? '' : status.ready ? t('mossImage.ready')
    : status.loading ? `${t('mossImage.loading')}${typeof status.progress === 'number' ? ` · ${Math.round(status.progress)}%` : ''}`
      : status.running ? t('mossImage.loading')
        : status.configured ? t('mossImage.stopped') : t('mossImage.unconfigured');

  const startEngine = () => { void api.mossStart().then(setStatus).catch(() => { /* 页面上的状态会说出来 */ }); };

  const run = () => {
    const asked = prompt.trim();
    if (!folder || !asked || busy || !ready) return;
    /* 任务记在模块级：切走或关掉面板都会继续跑，重开时按同一 taskId 接回 */
    startImageRun({ folder, prompt: asked, ratio, quality, seed, ref, strength });
  };

  const cancel = () => { imageRun?.controller.abort(); };

  const pictureUrl = (path: string) => (projectId
    ? `/api/projects/${encodeURIComponent(projectId)}/media?what=poster&path=${encodeURIComponent(path)}`
    : '');

  /* 这张图已经是项目里的文件：拖出去和素材池里的图片一样，落在时间线/画布上就是一段画面 */
  const dragItem = (path: string): ResourceDragItem => ({
    path, name: path.split('/').pop() ?? path, kind: 'image', dir: '', size: 0, mtimeMs: 0,
  });

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-center gap-2">
        <div className="min-w-0 flex-1">
          <div className="text-[13px] font-semibold text-[var(--text)]">{t('mossImage.title')}</div>
          <div className="mt-0.5 truncate text-[11px] text-[var(--text-faint)]" title={line}>{line}</div>
        </div>
        {status?.configured && !status.running && !status.loading ? (
          <button type="button" onClick={startEngine} className="shrink-0 rounded-[6px] border border-[var(--border)] px-2 py-1 text-[12px] text-[var(--text-muted)] hover:text-[var(--text)]">{t('mossImage.start')}</button>
        ) : null}
        {onOpenSettings ? (
          <button type="button" onClick={onOpenSettings} className="shrink-0 rounded-[6px] px-2 py-1 text-[12px] text-[var(--text-muted)] hover:text-[var(--text)]">{t('mossImage.settings')}</button>
        ) : null}
      </div>

      <div className="mt-3">
        <label className={LABEL} htmlFor="moss-image-prompt">{t('mossImage.prompt')}</label>
        <textarea id="moss-image-prompt" rows={3} value={prompt} onChange={(e) => setPrompt(e.target.value)}
          placeholder={t('mossImage.promptHint')} className={`${FIELD} mt-1 resize-none leading-relaxed`} />
      </div>

      <div className="mt-2.5">
        <div className="flex items-center justify-between">
          <div className={LABEL}>{t('mossImage.ref')}</div>
          <button type="button" onClick={() => refInput.current?.click()}
            className="text-[12px] text-[var(--text-muted)] hover:text-[var(--text)]">{t('mossImage.refPick')}</button>
        </div>
        <input ref={refInput} type="file" accept="image/png,image/jpeg,image/webp" className="hidden"
          onChange={(e) => { pickRef(e.target.files?.[0]); e.currentTarget.value = ''; }} />
        {ref ? (
          <div className="mt-1 flex items-start gap-2">
            <img src={ref.url} alt="" className="h-12 w-12 shrink-0 rounded-[6px] border border-[var(--border)] object-cover" />
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] tabular-nums text-[var(--text-faint)]">{t('mossImage.strength')} {strength.toFixed(2)}</span>
                <button type="button" onClick={() => setRef(null)}
                  className="shrink-0 text-[11px] text-[var(--text-muted)] hover:text-[var(--text)]">{t('mossImage.refRemove')}</button>
              </div>
              <input type="range" min={0.05} max={0.95} step={0.05} value={strength} aria-label={t('mossImage.strength')}
                onChange={(e) => setStrength(Number(e.target.value))} className="mt-1 w-full accent-[var(--primary)]" />
              <p className="mt-0.5 text-[11px] leading-snug text-[var(--text-faint)]">{t('mossImage.strengthHint')}</p>
            </div>
          </div>
        ) : null}
      </div>

      <div className="mt-2.5">
        <div className={LABEL}>{t('mossImage.ratio')}</div>
        <div className="mt-1 flex flex-wrap gap-1">
          {RATIOS.map((one) => (
            <button key={one} type="button" onClick={() => setRatio(one)}
              className={`rounded-[6px] border px-2 py-1 text-[12px] tabular-nums ${one === ratio ? 'border-[var(--primary)] bg-[var(--primary)] text-[var(--on-primary)]' : 'border-[var(--border)] text-[var(--text-muted)]'}`}>{one}</button>
          ))}
        </div>
      </div>

      <div className="mt-2.5 flex items-end gap-2">
        <div className="min-w-0 flex-1">
          <label className={LABEL} htmlFor="moss-image-quality">{t('mossImage.quality')}</label>
          <select id="moss-image-quality" value={quality} onChange={(e) => setQuality(e.target.value)} className={`${FIELD} mt-1`}>
            {QUALITIES.map((one) => <option key={one} value={one}>{one}</option>)}
          </select>
        </div>
        <div className="w-[92px] shrink-0">
          <label className={LABEL} htmlFor="moss-image-seed">{t('mossImage.seed')}</label>
          <input id="moss-image-seed" type="number" value={seed} onChange={(e) => setSeed(e.target.value)}
            className={`${FIELD} mt-1 tabular-nums`} />
        </div>
      </div>

      {plan ? (
        <p className="mt-1.5 text-[11px] text-[var(--text-faint)]">
          {t('mossImage.planned').replace('{size}', `${plan.width}px`).replace('{steps}', String(plan.steps))}
        </p>
      ) : null}

      {why && !ready ? (
        <p className="mt-2 text-[11px] leading-relaxed text-[var(--text-faint)]">
          {why}{onOpenSettings ? ` ${t('mossImage.where')}` : ''}
        </p>
      ) : null}
      {error ? <p className="mt-2 whitespace-pre-line break-words text-[12px] leading-relaxed text-[var(--err)]">{t('mossImage.failed').replace('{reason}', error)}</p> : null}

      <div className="mt-3 flex items-center gap-2">
        <button type="button" onClick={() => void run()} disabled={busy || !ready || !prompt.trim() || !folder}
          className="rounded-[6px] border border-[var(--generate-border)] bg-[var(--generate-bg)] px-3 py-1.5 text-[13px] font-medium text-[var(--generate-fg)] transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45">
          {t('mossImage.generate')}
        </button>
        {busy ? (
          <>
            <span className="text-[12px] tabular-nums text-[var(--text-muted)]">
              {startedAt === null ? '' : `${Math.max(0, Math.floor((now - startedAt) / 1000))} s`}
              {pct === null ? '' : ` · ${Math.round(pct)}%`}
            </span>
            <button type="button" onClick={cancel} className="ml-auto text-[12px] text-[var(--text-muted)] hover:text-[var(--text)]">{t('mossImage.cancel')}</button>
          </>
        ) : null}
      </div>

      {busy ? (
        <div className="mt-1.5">
          {/* 采样阶段是真实百分比；加载、解码、保存阶段是不确定进度条 */}
          <div className="h-1 overflow-hidden rounded-full bg-[var(--border)]" role="progressbar"
            aria-valuemin={0} aria-valuemax={100} aria-valuenow={typeof pct === 'number' ? Math.round(pct) : undefined}>
            {typeof pct === 'number'
              ? <div className="h-full bg-[var(--primary)] transition-[width] duration-300" style={{ width: `${Math.max(0, Math.min(100, pct))}%` }} />
              : <div className="h-full w-1/3 animate-pulse rounded-full bg-[var(--primary)]" />}
          </div>
          <p className="mt-1 truncate text-[11px] text-[var(--text-faint)]" title={note}>{note || t('mossImage.running')}</p>
        </div>
      ) : null}

      <div className="mt-3 min-h-0 flex-1 overflow-y-auto">
        {made.length === 0 ? (
          <p className="text-[11px] leading-relaxed text-[var(--text-faint)]">{t('mossImage.empty')}</p>
        ) : (
          <div className="space-y-2">
            {made.map((src) => (
              <div key={src} draggable
                onDragStart={(e) => { setResourceDragData(e.dataTransfer, dragItem(src)); dragPicture(e); e.dataTransfer.effectAllowed = 'copyMove'; }}
                onDragEnd={() => clearResourceDrag()}
                className="cursor-grab overflow-hidden rounded-[6px] border border-[var(--border)] active:cursor-grabbing">
                {projectId ? <img src={pictureUrl(src)} alt="" className="block h-auto w-full" draggable={false} /> : null}
                <div className="flex items-center gap-2 px-2 py-1.5">
                  <span className="min-w-0 flex-1 truncate text-[11px] text-[var(--text-faint)]" title={src}>{src.split('/').pop()}</span>
                  {onAdd ? (
                    <button type="button" onClick={() => onAdd(src)}
                      className="shrink-0 rounded-[6px] border border-[var(--border)] px-2 py-0.5 text-[11px] text-[var(--text-muted)] hover:text-[var(--text)]">{t('mossImage.add')}</button>
                  ) : null}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {onClose ? (
        <div className="mt-2 flex justify-end">
          <button type="button" onClick={onClose} className="rounded-[6px] px-2 py-1 text-[12px] text-[var(--text-muted)] hover:text-[var(--text)]">{t('mossImage.close')}</button>
        </div>
      ) : null}
    </div>
  );
}
