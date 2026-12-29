/**
 * 检查器里的「生成 › 程序化影片」（Bloodshot）。
 *
 * 专业剪辑软件的惯例（达芬奇 Effects Library › Toolbox › Generators、Premiere 项目面板「新建项」、AE 效果和
 * 预设面板）：生成类素材在**素材/效果库的一个分类里新建**，检查器只负责调参。所以这里是画布节点的「常用侧」：
 * 模板、画质、参数 —— 渲完直接落到时间轴（走 ProjectView 的 addMedia，和素材面板拖进来同一条通道），
 * 不用先去画布摆一个节点。
 *
 * 参数与产物一起记在工程的 `assets/blood/.generators.json`（服务端 rememberGenerator）：**片段本身是普通视频
 * 片段**，film.html 的字段一个没加。选中通则出来的片段时，同一处把它的参数调回来重渲。
 *
 * 重渲的分寸（2026-12-29 定）：**「按这些参数重渲」是这一条再生成一次** —— 手上正对着一条生成器片段时，新成片
 * 换掉它的 `src`（id、位置、裁剪、淡化、效果、关键帧都不动，见 lib/clip-replace），旧 mp4 由服务端 discard 清掉；
 * 手上没有这样的片段（第一次渲、或选中的是别的素材）才作为新片段落在播放头处，且落点先避开已有片段
 * （lib/blood-drop），免得同轨重叠又自动交叉淡化。
 */
import * as React from 'react';
import { Loader2, RotateCcw, Square } from 'lucide-react';

import { useT } from '@/i18n';
import { api, type BloodFilm, type BloodFilmParam, type BloodGeneratorRecord } from '@/api';
import { BLOOD_QUALITIES, BLOOD_SIZE, DEFAULT_BLOOD_FILM, DEFAULT_BLOOD_QUALITY, type BloodQuality } from '@/lib/canvas';
import { runBloodshot } from '@/lib/canvas-tool';
import { filmName, filmParamHint } from '@/lib/blood-names';
import { FIELD, FIELD_FIXED, Section, Segmented, SelectField, SliderField } from './inspector-fields';
import { Tooltip } from './Tooltip';

export function GeneratorSection({ projectId, picked, onMade }: {
  projectId: string;
  /** 时间轴上选中的片段的 src（工程相对）：是生成器渲出来的，就把它的模板、画质、参数调回来 */
  picked?: string | null;
  /** 渲好了：`replace` 是检查器正对着的那条生成器片段的 src（工程相对）—— 有它就替换这一条的成片，
      没有才作为新素材落到播放头（ProjectView 的 addBloodMade / addMedia） */
  onMade: (path: string, replace?: string | null) => void;
}) {
  const t = useT();
  const [films, setFilms] = React.useState<BloodFilm[] | null>(null);
  const [params, setParams] = React.useState<BloodFilmParam[] | null>(null);
  const [records, setRecords] = React.useState<BloodGeneratorRecord[]>([]);
  const [film, setFilm] = React.useState(DEFAULT_BLOOD_FILM);
  const [quality, setQuality] = React.useState<BloodQuality>(DEFAULT_BLOOD_QUALITY);
  const [values, setValues] = React.useState<Record<string, number>>({});
  const [busy, setBusy] = React.useState(false);
  const [progress, setProgress] = React.useState<{ stage: string; percent: number } | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [picking, setPicking] = React.useState(false);
  const control = React.useRef<AbortController | null>(null);

  /* 引擎有哪些片、这个工程渲过什么：各问一次 */
  React.useEffect(() => {
    let live = true;
    void api.bloodshotFilms().then((found) => { if (live) setFilms(found.films); }, () => { if (live) setFilms([]); });
    void api.bloodshotGenerators(projectId).then((found) => { if (live) setRecords(found.items); }, () => undefined);
    return () => { live = false; };
  }, [projectId]);

  /* 认 path 而不是整条记录：同一条片段重渲后 ms / at 都变，那不该把手上正在调的值冲掉 */
  const mine = picked ? records.find((one) => one.path === picked) ?? null : null;
  const minePath = mine?.path ?? '';
  React.useEffect(() => {
    const record = records.find((one) => one.path === minePath);
    if (!record) return;
    setFilm(record.film);
    setQuality((BLOOD_QUALITIES as readonly string[]).includes(record.quality) ? (record.quality as BloodQuality) : DEFAULT_BLOOD_QUALITY);
    setValues({ ...(record.params ?? {}) });
  }, [minePath, records]);

  /* 只问装着的片：工程里记着的旧生成器（换机器/没装运行时）会指向一个不存在的 id，问下去只会是一条 404 */
  React.useEffect(() => {
    let live = true;
    setParams(null);
    if (!(films ?? []).some((one) => one.id === film)) {
      setParams([]);
      return () => { live = false; };
    }
    void api.bloodshotParams(film).then((found) => { if (live) setParams(found.params); }, () => { if (live) setParams([]); });
    return () => { live = false; };
  }, [film, films]);

  const valueOf = (p: BloodFilmParam) => values[p.name] ?? (Number.isFinite(p.default) ? p.default : p.value);
  const shape = BLOOD_SIZE[quality];

  /* 新机器只装了包、库根没扫过：让用户直接指一个目录，写进 prefs，再问一次引擎有哪些片 */
  const pickRuntime = async () => {
    const path = await api.pickFolder(t('canvas.tool.bloodPickTitle')).catch(() => null);
    if (!path) return;
    setPicking(true);
    try {
      await api.setPrefs({ bloodshotDir: path });
      setFilms((await api.bloodshotFilms()).films);
    } catch {
      setFilms([]);
    } finally {
      setPicking(false);
    }
  };

  const make = async () => {
    if (busy) return;
    const asked = new AbortController();
    control.current = asked;
    setBusy(true);
    setError(null);
    setProgress({ stage: '', percent: 0 });
    try {
      const made = await runBloodshot(projectId, { film, quality, params: values }, asked.signal, {
        onProgress: (p) => setProgress(p),
      });
      const fresh = await api.bloodshotGenerators(projectId).catch(() => null);
      if (fresh) setRecords(fresh.items);
      onMade(made, picked ?? null);
    } catch (e) {
      if (!asked.signal.aborted) setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
      setProgress(null);
      if (control.current === asked) control.current = null;
    }
  };
  const stop = () => {
    void api.bloodshotCancel().catch(() => undefined);
    control.current?.abort();
  };

  const list = films?.length ? films : [{ id: film, name: film, bytes: 0 }];
  const empty = films?.length === 0;

  return (
    <Section id="generator" title={t('inspector.generator.title')}>
      <p className="text-[11px] leading-snug text-[var(--text-muted)]">{t('inspector.generator.hint')}</p>
      <SelectField
        label={t('inspector.generator.film')}
        value={film}
        options={list.map((one) => ({ value: one.id, label: filmName(t, one.id) }))}
        onCommit={(next) => { setFilm(next); setValues({}); }}
      />
      <Segmented
        label={t('inspector.generator.quality')}
        value={quality}
        options={BLOOD_QUALITIES.map((q) => ({ value: q, label: t(`canvas.tool.bloodQuality.${q}`) }))}
        onChange={(next) => setQuality(next as BloodQuality)}
      />
      {params?.length ? (
        <div className="flex flex-col gap-1.5">
          {params.map((p) => (
            <div key={p.name} title={filmParamHint(t, p.name, p.help) || undefined}>
              <SliderField
                label={p.name}
                value={valueOf(p)}
                min={Number.isFinite(p.min) ? p.min : 0}
                max={Number.isFinite(p.max) ? Math.max(p.max, valueOf(p)) : 100}
                step={p.unit === 'ms' ? 1 : Math.max((p.max - p.min) / 200, 0.001)}
                neutral={Number.isFinite(p.default) ? p.default : p.value}
                onCommit={(n) => setValues((prev) => ({ ...prev, [p.name]: n }))}
              />
            </div>
          ))}
        </div>
      ) : null}
      <p className="text-[10px] leading-snug text-[var(--text-faint)]">
        {`${shape.size.replace('x', '×')} · ${shape.fps}fps · ${t('canvas.tool.bloodCost')}`}
      </p>
      {empty ? (
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-[11px] leading-snug text-[var(--text-muted)]">{t('canvas.tool.bloodNoRuntime')}</p>
          <button type="button" disabled={picking} onClick={() => { void pickRuntime(); }}
            className={`${FIELD} justify-center px-2 text-[11px] disabled:opacity-60`}>
            {t('canvas.tool.bloodPick')}
          </button>
        </div>
      ) : null}
      {/* 一行两格：主按钮吃满剩下的宽度，工具按钮固定 32。用 grid 而不是 flex —— FIELD 自带 w-full，
          在 flex 行里会和 flex-1 打架，主按钮会被压成文字最小宽度（真机量到 16 px）。 */}
      <div className="grid grid-cols-[1fr_auto] items-center gap-1.5">
        <button
          type="button"
          onClick={() => { void make(); }}
          disabled={busy || empty}
          className={`${FIELD} justify-center gap-1.5 whitespace-nowrap px-2 text-[11px] font-semibold text-[var(--accent)] disabled:opacity-50`}
        >
          {busy ? <Loader2 size={12} className="animate-spin" /> : null}
          {busy ? t('inspector.generator.making') : mine ? t('inspector.generator.remake') : t('inspector.generator.make')}
        </button>
        {busy ? (
          <button type="button" onClick={stop} aria-label={t('inspector.generator.stop')} title={t('inspector.generator.stop')}
            className={`${FIELD_FIXED} w-8 shrink-0 justify-center`}>
            <Square size={11} fill="currentColor" />
          </button>
        ) : (
          <Tooltip label={t('inspector.generator.reset')} side="bottom">
            <button type="button" onClick={() => setValues({})} aria-label={t('inspector.generator.reset')}
              className={`${FIELD_FIXED} w-8 shrink-0 justify-center`}>
              <RotateCcw size={12} />
            </button>
          </Tooltip>
        )}
      </div>
      {busy ? (
        <div className="flex flex-col gap-1">
          <div className="h-1 overflow-hidden rounded-full bg-[var(--border)]">
            <div className="h-full rounded-full bg-[var(--accent)] transition-[width] duration-500" style={{ width: `${progress?.percent ?? 0}%` }} />
          </div>
          <span className="text-[10px] text-[var(--text-muted)] tabular-nums">
            {progress?.stage ? `${progress.stage} · ${Math.round(progress.percent)}%` : t('inspector.generator.starting')}
          </span>
        </div>
      ) : null}
      {mine ? (
        <p className="text-[10px] leading-snug text-[var(--text-faint)]">
          {`${t('inspector.generator.thisIs')}${filmName(t, mine.film)} · ${t(`canvas.tool.bloodQuality.${mine.quality}`)}${mine.ms ? ` · ${Math.round(mine.ms / 1000)} s` : ''}`}
        </p>
      ) : null}
      {error ? <p className="select-text text-[11px] leading-snug text-red-500">{error}</p> : null}
    </Section>
  );
}
