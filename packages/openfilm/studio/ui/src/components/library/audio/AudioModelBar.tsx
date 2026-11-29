/**
 * Which model a kind of audio work is made with, and where that model stands: on, coming, not installed, or not to be
 * used (with the reason). It is the same list Settings → Services → Local services shows (lib/local-models), read
 * here so the workbench can say it before the person starts something that would fail.
 *
 * The voice kinds (tts, clon) are not in that list: they are the engines on this computer, asked on their own
 * (`GET /api/local-models/voices`), because there is nothing to download for them — either the engine can run here or
 * it cannot, and the row says which.
 *
 * The name opens a light picker in the workbench itself (no trip to Settings): this kind's downloaded models and the
 * ones its folders' scan found, or the voice engines. It writes through the same path Settings uses — the kind's
 * per-kind `selected` first, then the shared providers state — so every workbench follows at once; refusing one
 * changes nothing and says why in place.
 *
 * A model that is not ready still says where to make it ready: one click to Settings → Services → Local services.
 */
import React from 'react';
import { Check, ChevronDown, CircleAlert, Download, Search, Settings2 } from 'lucide-react';
import { api } from '@/api';
import { useT } from '@/i18n';
import { localStatusOf, useLocalModelFolders, useLocalModels, useVoiceEngines, voiceStatusOf, type FolderKind, type LocalKind, type LocalStatusView } from '@/lib/local-models';
import { useProviders, modelChoiceHint, type ProviderVerb } from '@/lib/providers';

/** The kinds that are engines on this computer rather than models of the library. */
const isVoice = (kind: LocalKind): kind is 'tts' | 'clon' => kind === 'tts' || kind === 'clon';

/** The kinds whose folders the server configures (`FOLDER_KINDS` in lib/local-models); clon has no folder of its own. */
const hasFolders = (kind: LocalKind): kind is FolderKind => kind === 'tts' || kind === 'music' || kind === 'sfx';

/** One thing the picker offers: a downloaded model, a scanned one, or an engine; and whether it can be chosen here. */
interface Candidate {
  id: string;
  name: string;
  /** the scan families the interface has a word for (yue2: songs with vocals; ace_step: instrumental) */
  family?: string;
  ok: boolean;
  /** why it cannot be chosen, as an i18n path */
  reason?: string;
}

/** The families with a label: what the model is for, so yue2 is not used as if it were instrumental. */
const FAMILIES = ['yue2', 'ace_step'];

/** The family a model names in its id, its name or its weights' folder (`ACE-Step 1.5` counts as ace_step). */
const familyOf = (...parts: Array<string | null | undefined>) => {
  const said = parts.filter(Boolean).join(' ').toLowerCase().replace(/[-_]+/g, '_');
  return FAMILIES.find((one) => said.includes(one));
};

export function AudioModelBar({ kind, onOpenSettings }: { kind: LocalKind; onOpenSettings?: () => void }) {
  const t = useT();
  const { models } = useLocalModels();
  const engines = useVoiceEngines();
  const folderStore = useLocalModelFolders();
  const folders = folderStore.data;
  const providers = useProviders();
  /* 真源：the model chosen in Settings for this kind, from providers.state (or this kind's per-kind selected). A scan:
     model is named straight from this kind's folder data, so the bar switches the moment the choice is made, without
     reopening the drawer, and a change to one kind leaves the other two alone. */
  const perKind = folders?.[kind];
  /* providers.state is the truth; the hint it last wrote is only there for the moment before it is read again
     (GET /api/providers can take seconds), so a saved Breeze TTS 2 choice shows at once instead of another engine */
  const chosen = providers.state?.model[kind] ?? modelChoiceHint(kind) ?? perKind?.selected;
  /* 服务端状态还没到、也没有上次的选择时，先不写别的引擎名：读引擎的这几秒里名字从 IndexTTS 跳到 MOSS 再跳到
     Breeze，看起来像「选择丢了」。只显示 …，答案一到就落到真正的引擎（通常是 Breeze TTS 2）。 */
  const reading = !providers.state && !modelChoiceHint(kind);
  const scanned = chosen ? (perKind?.models ?? []).find((m) => m.id === chosen) : undefined;
  const library = chosen && !scanned ? (models ?? []).find((m) => m.id === chosen) : undefined;
  const base = isVoice(kind) ? voiceStatusOf(engines, kind) : localStatusOf(models, kind);
  /* the engine chosen for a voice kind is named here too: switching one must show in the bar at once, not only in
     the picker (voiceStatusOf alone names the first engine that can run) */
  const engine = isVoice(kind) && chosen ? (engines ?? []).find((one) => one.id === chosen) : undefined;
  const view: LocalStatusView = engine
    ? {
      status: engine.available ? 'ready' : 'unavailable', id: engine.id, name: engine.name,
      ...(engine.available ? {} : {
        reason: engine.code === 'engine-missing' ? 'engineMissing' as const
          : engine.code === 'runtime-missing' ? 'runtimeMissing' as const : 'noWeights' as const,
      }),
    }
    : scanned
      ? { status: 'ready', id: scanned.id, name: scanned.name }
      : library ? { ...base, id: library.id, name: library.name } : base;
  const ready = view.status === 'ready';
  const family = familyOf(chosen, view.name, scanned?.name);

  const [open, setOpen] = React.useState(false);
  const [query, setQuery] = React.useState('');
  const [saving, setSaving] = React.useState<string | null>(null);
  const [notice, setNotice] = React.useState<string | null>(null);
  const box = React.useRef<HTMLDivElement | null>(null);

  /* Everything this kind can be made with: its downloaded models, then what its folders' scan found; the voice kinds
     are their engines, plus any tts model the library has (a downloaded one is still a model of that kind). */
  const candidates = React.useMemo(() => {
    const list: Candidate[] = [];
    if (isVoice(kind)) {
      for (const engine of engines ?? []) {
        if (!engine.kinds.includes(kind)) continue;
        list.push({
          id: engine.id, name: engine.name, ok: engine.available,
          ...(engine.available ? {} : {
            reason: engine.code === 'engine-missing' ? 'audioWork.model.reason.engineMissing'
              : engine.code === 'runtime-missing' ? 'audioWork.model.reason.runtimeMissing'
                : 'audioWork.model.reason.noWeights',
          }),
        });
      }
    }
    for (const model of models ?? []) {
      if (model.kind !== kind) continue;
      list.push({
        id: model.id, name: model.name, family: familyOf(model.id, model.name), ok: model.installed && model.on,
        ...(model.installed && model.on ? {} : { reason: model.installed ? 'audioWork.model.turnedOff' : 'audioWork.model.notInstalled' }),
      });
    }
    for (const found of perKind?.models ?? []) {
      if (found.kind !== kind) continue;
      list.push({ id: found.id, name: found.name, family: found.family ?? familyOf(found.id, found.name), ok: true });
    }
    const seen = new Set<string>();
    return list.filter((one) => (seen.has(one.id) ? false : (seen.add(one.id), true)));
  }, [kind, engines, models, folders]);

  const label = (name?: string) => (name && FAMILIES.includes(name) ? `${name} · ${t(`audioWork.family.${name}`)}` : null);
  const needle = query.trim().toLowerCase();
  const shown = needle ? candidates.filter((one) => one.name.toLowerCase().includes(needle) || one.id.toLowerCase().includes(needle)) : candidates;

  /* Esc, or a click anywhere else, closes it; the outside click also runs for the name button itself (toggle). */
  React.useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey); };
  }, [open]);

  /* another kind's bar says its own thing */
  React.useEffect(() => { setNotice(null); }, [kind]);
  /* the providers refused the model (the second half of a switch): say it here, in its own words */
  React.useEffect(() => {
    if (providers.problemFor === kind && providers.problem) setNotice(providers.problem);
  }, [providers.problem, providers.problemFor, kind]);

  /* Settings' own path, step for step: the kind's per-kind selection, then the shared providers state. Refused at
     either step, nothing is promised and the reason is shown in place. */
  const pick = async (one: Candidate) => {
    if (!one.ok || saving) return;
    setSaving(one.id);
    setNotice(null);
    try {
      if (hasFolders(kind)) {
        const scanId = one.id.startsWith('scan:') ? one.id : null;
        const result = await folderStore.select(kind, scanId);
        if (!result.ok) {
          setNotice(result.code === 'duplicate' ? t('settings.local.rootDir.duplicate') : result.error || t('audioWork.model.switchFailed'));
          return;
        }
      }
      /* `clon` is a verb the server takes but this UI's list of them leaves out: the shared state is keyed the same
         way, and the voice kinds are chosen by engine id here */
      await providers.choose(kind as ProviderVerb, 'local', { model: one.id });
      /* 选中本机语音引擎即启动：不必再去设置页点“启动”，第一次生成前服务端也会自动启动并加载 */
      const start = one.id === 'breeze_tts_2' ? api.breezeStart
        : one.id === 'indextts2' ? api.indexttsStart
          : null;
      if (start) void start().catch(() => { /* 启动失败由状态轮询与设置页显示 */ });
      setOpen(false);
    } finally {
      setSaving(null);
    }
  };

  return (
    <div ref={box} className="relative z-30 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-[12px]">
      <span className="shrink-0 text-[var(--text-faint)]">{t('audioWork.model.label')}</span>
      <button type="button" onClick={() => { setOpen((was) => !was); setQuery(''); }}
        aria-expanded={open} aria-haspopup="dialog" aria-label={t('audioWork.model.choose')} title={t('audioWork.model.choose')}
        className="inline-flex min-w-0 max-w-full items-center gap-1 rounded-md px-1 py-0.5 text-left font-medium text-[var(--text)] transition hover:bg-[var(--bg-hover)]">
        <span className="truncate">{reading ? '…' : (view.name || t('audioWork.model.choose'))}</span>
        <ChevronDown size={12} className="shrink-0 text-[var(--text-faint)]" />
      </button>
      {label(family) ? <span className="min-w-0 truncate text-[var(--text-faint)]">{label(family)}</span> : null}
      {reading ? null : ready ? (
        <span className="inline-flex items-center gap-1 font-medium text-[var(--ok)]"><Check size={12} />{t('audioWork.model.ready')}</span>
      ) : view.status === 'installing' ? (
        <span className="inline-flex items-center gap-1.5 text-[var(--accent)]">
          <span className="h-1.5 w-16 overflow-hidden rounded-full bg-[var(--bg-pressed)]"><span className="block h-full rounded-full bg-[var(--accent)]" style={{ width: `${Math.round((view.progress ?? 0) * 100)}%` }} /></span>
          {t('audioWork.model.installing').replace('{n}', String(Math.round((view.progress ?? 0) * 100)))}
        </span>
      ) : view.status === 'unknown' ? (
        <span className="text-[var(--text-muted)]">{t('audioWork.model.unknown')}</span>
      ) : (
        <span className="inline-flex items-center gap-1 text-[var(--text-muted)]">
          {view.status === 'unavailable' ? <CircleAlert size={12} /> : <Download size={12} />}
          {view.status === 'unavailable' ? t('audioWork.model.unavailable') : t('audioWork.model.missing')}
        </span>
      )}
      {!reading && view.reason && view.reason !== 'none' && view.reason !== 'notRead' ? (
        <span className="text-[var(--text-faint)]">{t(`audioWork.model.reason.${view.reason}`)}</span>
      ) : null}
      {reading || ready || !onOpenSettings ? null : (
        <button type="button" onClick={onOpenSettings}
          className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[12px] font-medium text-[var(--accent)] transition hover:bg-[var(--bg-hover)]">
          <Settings2 size={12} />{t('audioWork.model.goSettings')}
        </button>
      )}
      {notice ? <span className="basis-full text-[11px] leading-snug text-[var(--err)]">{notice}</span> : null}
      {/* what the model makes, under its status: a yue2 song always carries vocals, so it is not mistaken for a bed */}
      {family === 'yue2' ? <span className="basis-full text-[11px] leading-snug text-[var(--text-faint)]">{t('audioWork.style.note')}</span> : null}

      {open ? (
        /* At most the bar's own width (a 220px drawer gives about 196px here), and never more than 320px: rows
           truncate instead of pushing the drawer wide. */
        <div role="dialog" aria-label={t('audioWork.model.choose')}
          className="absolute left-0 top-full z-40 mt-1 w-[320px] max-w-full overflow-hidden rounded-lg border border-[var(--border)] bg-[var(--bg-panel)] shadow-lg">
          {candidates.length > 5 ? (
            <div className="border-b border-[var(--border)] p-1.5">
              <div className="flex items-center gap-1.5 rounded-md bg-[var(--bg-field)] px-2">
                <Search size={12} className="shrink-0 text-[var(--text-faint)]" />
                <input autoFocus value={query} onChange={(e) => setQuery(e.target.value)}
                  placeholder={t('audioWork.model.search')} aria-label={t('audioWork.model.search')}
                  className="h-7 w-full min-w-0 bg-transparent text-[12px] text-[var(--text)] outline-none placeholder:text-[var(--text-faint)]" />
              </div>
            </div>
          ) : null}
          <div className="max-h-[240px] overflow-y-auto p-1">
            {shown.length ? shown.map((one) => (
              <button key={one.id} type="button" disabled={!one.ok || saving !== null} onClick={() => void pick(one)}
                className="flex w-full min-w-0 items-center gap-1.5 rounded-md px-2 py-1.5 text-left text-[12px] transition hover:bg-[var(--bg-hover)] disabled:cursor-default disabled:opacity-60">
                <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${one.ok ? 'bg-[var(--ok)]' : 'border border-[var(--text-faint)]'}`} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[var(--text)]">{one.name}</span>
                  {label(one.family) ? <span className="block truncate text-[11px] text-[var(--text-faint)]">{label(one.family)}</span> : null}
                </span>
                {saving === one.id ? <span className="shrink-0 text-[11px] text-[var(--accent)]">…</span>
                  : view.id === one.id ? <Check size={12} className="shrink-0 text-[var(--ok)]" />
                    : !one.ok && one.reason ? <span className="shrink-0 max-w-[45%] truncate text-[11px] text-[var(--text-faint)]">{t(one.reason)}</span>
                      : null}
              </button>
            )) : (
              <p className="px-2 py-2 text-[11.5px] leading-relaxed text-[var(--text-faint)]">
                {candidates.length ? t('audioWork.model.empty') : t('audioWork.model.none')}
              </p>
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}
