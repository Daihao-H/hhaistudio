import React from 'react';
import { Download, FolderOpen, Play, Plus, RefreshCw, Sparkles, Square, Trash2, Upload, Volume2 } from 'lucide-react';
import { api } from '@/api';
import { useT } from '@/i18n';
import { rememberAudioOrigin, workbenchAudioOrigin } from '@/lib/audio-node/audio-origin';
import {
  DEFAULT_DUB_GAP_SEC,
  DEFAULT_DUB_MODEL,
  DUB_TEXT_MAX,
  cuesFromLayout,
  layoutDubScript,
  mergeSpeakerRoles,
  parseDraft,
  parseScriptLines,
  parseSrt,
  rowBlockReason,
  serializeDraft,
  uniqueId,
  type DubRole,
  type DubRow,
  type DubScriptDraft,
} from '@/lib/dub-script';
import {
  cancelDubScriptRun,
  createDubScriptCaptions,
  dubAudioPlayUrl,
  dubSrtDownloadUrl,
  fetchDubScriptRun,
  retryDubScriptRun,
  startDubScriptRun,
  voiceSampleAudioUrl,
  type DubRunDto,
  type DubScriptPlaceInput,
} from '@/lib/dub-script-api';
import type { MyVoice } from './MyVoices';

interface CompletedRow {
  path: string;
  saved?: string;
  durationMs: number;
}

const FIELD = 'w-full rounded-[6px] bg-[var(--bg-field)] px-2.5 py-1.5 text-[13px] text-[var(--text)] outline-none placeholder:text-[var(--text-faint)] focus:ring-1 focus:ring-[var(--accent)]';
const BTN = 'inline-flex h-7 items-center gap-1 rounded-md bg-[var(--bg-field)] px-2.5 text-[12px] font-medium text-[var(--text)] transition hover:bg-[var(--bg-hover)] disabled:cursor-default disabled:opacity-40';
const BTN_PRIMARY = 'inline-flex h-8 items-center gap-1.5 rounded-md border border-[var(--generate-border)] bg-[var(--generate-bg)] px-3 text-[12px] font-medium text-[var(--generate-fg)] transition hover:opacity-90 disabled:cursor-default disabled:opacity-40';

function draftStorageKey(folder: string) { return `openfilm.dubscript.draft.${folder}`; }
function runStorageKey(folder: string) { return `openfilm.dubscript.run.${folder}`; }

function freshDraft(model?: string): DubScriptDraft {
  const roleId = 'role-default';
  return {
    version: 1,
    roles: [{ id: roleId, name: '', voiceId: '', voiceName: '' }],
    rows: [],
    gapSec: DEFAULT_DUB_GAP_SEC,
    timingMode: 'sequence',
    model: model && model.trim() ? model.trim() : DEFAULT_DUB_MODEL,
  };
}

export function DubScriptPanel({
  folder,
  projectId,
  model,
  ttsModels = [],
  myVoices,
  onMakeVoice,
  onOpenSettings,
  onPlaceScript,
}: {
  folder: string;
  projectId?: string | null;
  model?: string | null;
  ttsModels?: Array<{ id: string; name?: string }>;
  myVoices: MyVoice[];
  onMakeVoice?: () => void;
  onOpenSettings?: () => void;
  onPlaceScript?: (input: DubScriptPlaceInput) => Promise<string | null>;
}) {
  const t = useT();
  const initialDraft = React.useMemo(() => {
    try { return parseDraft(localStorage.getItem(draftStorageKey(folder))) ?? freshDraft(model ?? undefined); } catch { return freshDraft(model ?? undefined); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [folder]);
  const [draft, setDraft] = React.useState<DubScriptDraft>(initialDraft);
  const [defaultRoleId, setDefaultRoleId] = React.useState<string>(() => initialDraft.roles[0]?.id ?? '');
  const [pasteText, setPasteText] = React.useState('');
  const [importHint, setImportHint] = React.useState<string | null>(null);
  const [startAtSec, setStartAtSec] = React.useState(0);
  const [withCaptions, setWithCaptions] = React.useState(true);
  const [run, setRun] = React.useState<DubRunDto | null>(null);
  const [completedMap, setCompletedMap] = React.useState<Record<string, CompletedRow>>({});
  const [busyAction, setBusyAction] = React.useState<'start' | 'place' | 'retry' | null>(null);
  const [problem, setProblem] = React.useState<string | null>(null);
  const [placedInfo, setPlacedInfo] = React.useState<{ srtSrc: string; count: number } | null>(null);
  const [playingKey, setPlayingKey] = React.useState<string | null>(null);
  const audioRef = React.useRef<HTMLAudioElement | null>(null);
  const fileInputRef = React.useRef<HTMLInputElement | null>(null);

  React.useEffect(() => {
    try { localStorage.setItem(draftStorageKey(folder), serializeDraft(draft)); } catch { /* 存不下不影响当前编辑 */ }
  }, [draft, folder]);

  const syncCompletedFromRun = React.useCallback((next: DubRunDto) => {
    setCompletedMap((prev) => {
      const merged = { ...prev };
      for (const r of next.rows) {
        if (r.status === 'done' && r.path) {
          merged[r.rowId] = { path: r.path, ...(r.saved ? { saved: r.saved } : {}), durationMs: r.durationMs && r.durationMs > 0 ? r.durationMs : 2000 };
        }
      }
      return merged;
    });
  }, []);

  /* 回来接着看上次还没跑完的批次（关抽屉/切页面不中断服务端任务） */
  React.useEffect(() => {
    try {
      const savedRunId = sessionStorage.getItem(runStorageKey(folder));
      if (!savedRunId) return undefined;
      let alive = true;
      fetchDubScriptRun(savedRunId).then(({ run: restored }) => {
        if (!alive) return;
        setRun(restored);
        syncCompletedFromRun(restored);
      }).catch(() => { try { sessionStorage.removeItem(runStorageKey(folder)); } catch { /* ignore */ } });
      return () => { alive = false; };
    } catch { return undefined; }
  }, [folder, syncCompletedFromRun]);

  React.useEffect(() => {
    if (!run || run.state !== 'running') {
      if (run) { try { sessionStorage.removeItem(runStorageKey(folder)); } catch { /* ignore */ } }
      return undefined;
    }
    try { sessionStorage.setItem(runStorageKey(folder), run.id); } catch { /* ignore */ }
    let alive = true;
    let timer = 0;
    const poll = async () => {
      try {
        const { run: next } = await fetchDubScriptRun(run.id);
        if (!alive) return;
        setRun(next);
        syncCompletedFromRun(next);
      } catch { /* 网络瞬断下一拍再问 */ }
      if (alive) timer = window.setTimeout(poll, 900);
    };
    timer = window.setTimeout(poll, 300);
    return () => { alive = false; window.clearTimeout(timer); };
  }, [run?.id, run?.state, folder, syncCompletedFromRun]);

  React.useEffect(() => () => { if (audioRef.current) { audioRef.current.pause(); audioRef.current = null; } }, []);

  const toggleAudio = (key: string, url: string) => {
    if (playingKey === key) {
      audioRef.current?.pause();
      audioRef.current = null;
      setPlayingKey(null);
      return;
    }
    audioRef.current?.pause();
    const el = new Audio(url);
    audioRef.current = el;
    setPlayingKey(key);
    const stop = () => { if (audioRef.current === el) { audioRef.current = null; setPlayingKey(null); } };
    el.onended = stop;
    el.onerror = stop;
    void el.play().catch(stop);
  };

  const roleById = React.useMemo(() => new Map(draft.roles.map((r) => [r.id, r] as const)), [draft.roles]);
  const effectiveRoleId = (row: DubRow) => (row.roleId && roleById.has(row.roleId) ? row.roleId : (defaultRoleId && roleById.has(defaultRoleId) ? defaultRoleId : draft.roles[0]?.id ?? ''));
  const defaultVoice = myVoices[0] ?? null;

  const updateDraft = (patch: Partial<DubScriptDraft>) => setDraft((d) => ({ ...d, ...patch }));
  const updateRow = (id: string, patch: Partial<DubRow>) => {
    setDraft((d) => ({ ...d, rows: d.rows.map((r) => (r.id === id ? { ...r, ...patch } : r)) }));
    if (patch.text !== undefined || patch.roleId !== undefined) {
      // 文字或角色变了，旧的已生成音频不再对应该行，防止拿旧音频铺新词
      setCompletedMap((prev) => { if (!prev[id]) return prev; const next = { ...prev }; delete next[id]; return next; });
    }
  };
  const updateRole = (id: string, patch: Partial<DubRole>) => {
    setDraft((d) => ({ ...d, roles: d.roles.map((r) => (r.id === id ? { ...r, ...patch } : r)) }));
    if (patch.voiceId !== undefined) {
      // 角色换音色后，属于该角色的已生成行需要重跑
      setCompletedMap((prev) => {
        const next = { ...prev };
        for (const row of draft.rows) if (effectiveRoleId(row) === id) delete next[row.id];
        return next;
      });
    }
  };

  const addRole = () => {
    const used = new Set(draft.roles.map((r) => r.id));
    const id = uniqueId('role', used);
    setDraft((d) => ({ ...d, roles: [...d.roles, { id, name: '', voiceId: defaultVoice?.id ?? '', voiceName: defaultVoice?.name ?? '' }] }));
    if (!defaultRoleId) setDefaultRoleId(id);
  };

  const removeRole = (id: string) => {
    const nextRoles = draft.roles.filter((r) => r.id !== id);
    const fallback = nextRoles[0]?.id ?? '';
    setDraft((d) => ({ ...d, roles: nextRoles, rows: d.rows.map((r) => (r.roleId === id ? { ...r, roleId: fallback } : r)) }));
    if (defaultRoleId === id) setDefaultRoleId(fallback);
  };

  const addRow = () => {
    const used = new Set(draft.rows.map((r) => r.id));
    const id = uniqueId('row', used);
    const roleId = defaultRoleId || draft.roles[0]?.id || '';
    setDraft((d) => ({ ...d, rows: [...d.rows, { id, roleId, text: '' }] }));
  };

  const parsedLines = React.useMemo(() => {
    if (!pasteText.trim()) return [];
    if (pasteText.includes('-->')) {
      return parseSrt(pasteText).map((c) => ({ speakerName: c.speakerName ?? '', text: c.text, startSec: c.startSec, endSec: c.endSec }));
    }
    return parseScriptLines(pasteText);
  }, [pasteText]);
  const isSrtInput = pasteText.includes('-->');

  const applyParsed = (replace: boolean) => {
    setImportHint(null);
    if (!parsedLines.length) { setImportHint(t('dubScript.nothingParsed')); return; }
    const baseRoles = replace ? [] : draft.roles;
    const merged = mergeSpeakerRoles(parsedLines, baseRoles, {
      fallbackVoiceId: defaultVoice?.id ?? '',
      fallbackVoiceName: defaultVoice?.name ?? '',
      defaultRoleName: t('dubScript.defaultRoleName'),
    });
    const usedIds = new Set(replace ? [] : draft.rows.map((r) => r.id));
    const newRows: DubRow[] = parsedLines.map((line) => {
      const id = uniqueId('row', usedIds);
      usedIds.add(id);
      return {
        id,
        roleId: merged.roleIdBySpeaker[(line.speakerName ?? '').trim()] ?? fallbackRoleIdFor(merged.roles),
        text: line.text,
        ...(line.startSec != null ? { startSec: line.startSec, endSec: line.endSec } : {}),
      };
    });
    setDraft((d) => ({
      ...d,
      roles: merged.roles,
      rows: replace ? newRows : [...d.rows, ...newRows].slice(0, 300),
      timingMode: isSrtInput ? 'window' : (replace ? (newRows.some((r) => r.startSec != null) ? 'window' : d.timingMode) : d.timingMode),
    }));
    if (replace) setCompletedMap({});
    setDefaultRoleId(merged.roles[0]?.id ?? '');
    setPasteText('');
  };

  const handleFile = async (file: File | undefined) => {
    if (!file) return;
    try {
      setPasteText(await file.text());
    } catch { setImportHint(t('dubScript.nothingParsed')); }
    finally { if (fileInputRef.current) fileInputRef.current.value = ''; }
  };

  const durationMsByRow = React.useMemo(() => {
    const out: Record<string, number> = {};
    for (const [id, one] of Object.entries(completedMap)) out[id] = one.durationMs;
    return out;
  }, [completedMap]);

  const blockedRows = draft.rows.filter((row) => rowBlockReason({ ...row, roleId: effectiveRoleId(row) }, roleById));
  const batchBusy = run?.state === 'running' || busyAction === 'start' || busyAction === 'retry';

  const runStart = async (onlyRows?: DubRow[]) => {
    if (!folder || batchBusy) return;
    const targets = (onlyRows ?? draft.rows).map((row) => ({ ...row, roleId: effectiveRoleId(row) }));
    if (!targets.length) { setProblem(t('dubScript.validationNoRows')); return; }
    const blocked = targets.filter((row) => rowBlockReason(row, roleById));
    if (blocked.length) { setProblem(t('dubScript.validationBlocked').replace('{n}', String(blocked.length))); return; }
    setProblem(null);
    setBusyAction('start');
    try {
      const { run: started } = await startDubScriptRun({
        folder,
        projectId: projectId ?? undefined,
        model: draft.model || DEFAULT_DUB_MODEL,
        rows: targets.map((row) => {
          const role = roleById.get(row.roleId)!;
          return { rowId: row.id, text: row.text.trim(), voiceId: role.voiceId, ...(role.speed != null ? { speed: role.speed } : {}) };
        }),
      });
      setRun(started);
      setPlacedInfo(null);
    } catch (e) { setProblem(e instanceof Error ? e.message : String(e)); }
    finally { setBusyAction(null); }
  };

  const runCancel = async () => {
    if (!run) return;
    try { const { run: next } = await cancelDubScriptRun(run.id); setRun(next); }
    catch (e) { setProblem(e instanceof Error ? e.message : String(e)); }
  };

  const runRetry = async (rowIds?: string[]) => {
    if (!run || batchBusy) return;
    setBusyAction('retry');
    setProblem(null);
    try { const { run: next } = await retryDubScriptRun(run.id, rowIds); setRun(next); }
    catch (e) { setProblem(e instanceof Error ? e.message : String(e)); }
    finally { setBusyAction(null); }
  };

  const readyRows = draft.rows.filter((row) => Boolean(completedMap[row.id]?.path));
  const placementLayout = React.useMemo(
    () => layoutDubScript(readyRows, { timingMode: draft.timingMode, gapSec: draft.gapSec, startAtSec: draft.timingMode === 'sequence' ? startAtSec : 0, durationMsByRow }),
    [readyRows, draft.timingMode, draft.gapSec, startAtSec, durationMsByRow],
  );

  const placeToTimeline = async () => {
    if (!folder || !onPlaceScript || !readyRows.length || busyAction) return;
    setProblem(null);
    setBusyAction('place');
    try {
      const cues = cuesFromLayout(placementLayout, readyRows);
      const usedModel = run?.model || draft.model || DEFAULT_DUB_MODEL;
      const cap = await createDubScriptCaptions({
        folder,
        projectId: projectId ?? undefined,
        name: `多人配音-${new Date().toISOString().slice(11, 19).replace(/:/g, '')}`,
        cues,
      });
      const items = placementLayout.items.map((entry) => {
        const row = readyRows.find((r) => r.id === entry.rowId)!;
        const done = completedMap[row.id]!;
        const roleId = effectiveRoleId(row);
        const role = roleById.get(roleId)!;
        const voiceId = role.voiceId;
        const origin = workbenchAudioOrigin({
          verb: 'tts',
          model: usedModel,
          prompt: row.text.trim(),
          body: { folder, verb: 'tts', model: usedModel, text: row.text.trim(), voice: voiceId, voiceId },
          voiceId,
        });
        rememberAudioOrigin(done.path, origin);
        if (done.saved) rememberAudioOrigin(done.saved, origin);
        return { rowId: row.id, path: done.path, durationMs: done.durationMs, startMs: Math.round(entry.startSec * 1000), text: row.text.trim(), origin };
      });
      const label = t('dubScript.labelFormat').replace('{n}', String(items.length));
      const why = await onPlaceScript({ items, vttSrc: cap.vttSrc, srtSrc: cap.srtSrc, label, withCaptions });
      if (why) { setProblem(why); return; }
      setPlacedInfo({ srtSrc: cap.srtSrc, count: items.length });
    } catch (e) { setProblem(e instanceof Error ? e.message : String(e)); }
    finally { setBusyAction(null); }
  };

  const totalDurationSec = placementLayout.totalDurationSec;
  const modelOptions = React.useMemo(() => {
    const base = ttsModels.length ? [...ttsModels] : [];
    if (draft.model && !base.some((m) => m.id === draft.model)) base.unshift({ id: draft.model, name: draft.model });
    if (!base.length) base.push({ id: DEFAULT_DUB_MODEL, name: DEFAULT_DUB_MODEL });
    return base;
  }, [ttsModels, draft.model]);
  const statusText = (s: string) => t(`dubScript.status.${s}`);

  return (
    <div data-dub-script-panel="" className="flex h-full min-h-0 flex-col overflow-y-auto bg-[var(--bg-panel)] px-3 py-2.5 text-[12px] text-[var(--text)]">
      {/* 顶部：说明 + 本地模型 + 去克隆新音色 */}
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-[12px] font-medium">{t('dubScript.title')}</span>
        <div className="ms-auto flex flex-wrap items-center gap-1.5">
          <select aria-label={t('dubScript.modelLabel')} value={draft.model} onChange={(e) => updateDraft({ model: e.target.value })}
            className="h-7 rounded-[6px] bg-[var(--bg-field)] px-2 text-[12px] text-[var(--text)] outline-none">
            {modelOptions.map((m) => <option key={m.id} value={m.id}>{m.name || m.id}</option>)}
          </select>
          {onOpenSettings ? <button type="button" onClick={onOpenSettings} className={BTN}>{t('dubScript.openSettings')}</button> : null}
          {onMakeVoice ? <button type="button" onClick={onMakeVoice} className={BTN}><Plus size={12} />{t('dubScript.makeVoice')}</button> : null}
        </div>
      </div>
      <p className="mt-1 text-[12px] leading-relaxed text-[var(--text-faint)]">{t('dubScript.hint')}</p>
      {myVoices.length === 0 ? <p className="mt-1.5 rounded-[6px] bg-[var(--bg-field)] px-2.5 py-1.5 text-[12px] text-[var(--err)]">{t('dubScript.noVoices')}</p> : null}

      {/* 角色音色表 */}
      <div className="mt-2.5 border-t border-[var(--border)] pt-2">
        <div className="mb-1.5 flex items-center gap-2">
          <span className="text-[12px] font-medium text-[var(--text-faint)]">{t('dubScript.rolesTitle')}</span>
          <button type="button" onClick={addRole} className={`${BTN} ms-auto`} data-dub-add-role=""><Plus size={11} />{t('dubScript.addRole')}</button>
        </div>
        <div className="grid grid-cols-1 gap-1.5 @[560px]:grid-cols-2">
          {draft.roles.map((role) => (
            <div key={role.id} data-dub-role-card={role.id} className={`rounded-[8px] border px-2.5 py-2 ${role.voiceId ? 'border-[var(--border)] bg-[var(--bg-field)]' : 'border-[var(--err)] bg-[var(--bg-field)]'}`}>
              <div className="flex items-center gap-1.5">
                <input aria-label={t('dubScript.roleNamePlaceholder')} value={role.name} placeholder={t('dubScript.roleNamePlaceholder')}
                  onChange={(e) => updateRole(role.id, { name: e.target.value })} className={`${FIELD} h-7 py-0 font-medium`} />
                <button type="button" onClick={() => removeRole(role.id)} disabled={draft.roles.length <= 1} aria-label={t('dubScript.removeRole')}
                  className="grid h-7 w-7 shrink-0 place-items-center rounded-[6px] text-[var(--text-faint)] hover:bg-[var(--bg-hover)] hover:text-[var(--err)] disabled:opacity-30">
                  <Trash2 size={13} />
                </button>
              </div>
              <div className="mt-1.5 flex items-center gap-1.5">
                <select aria-label={t('dubScript.pickVoice')} value={role.voiceId}
                  onChange={(e) => { const v = myVoices.find((one) => one.id === e.target.value); updateRole(role.id, { voiceId: e.target.value, voiceName: v?.name ?? '' }); }}
                  className="h-7 min-w-0 flex-1 rounded-[6px] bg-[var(--bg-panel)] px-1.5 text-[12px] text-[var(--text)] outline-none">
                  <option value="">{t('dubScript.pickVoice')}</option>
                  {myVoices.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
                </select>
                <button type="button" disabled={!role.voiceId} onClick={() => toggleAudio(`voice:${role.id}`, voiceSampleAudioUrl(role.voiceId))}
                  title={t('dubScript.playSample')} aria-label={t('dubScript.playSample')}
                  className="grid h-7 w-7 shrink-0 place-items-center rounded-[6px] bg-[var(--bg-panel)] text-[var(--text)] hover:bg-[var(--bg-hover)] disabled:opacity-30">
                  {playingKey === `voice:${role.id}` ? <Square size={10} fill="currentColor" /> : <Volume2 size={13} />}
                </button>
                <input type="number" step="0.05" min="0.5" max="2" value={role.speed ?? ''} placeholder={t('dubScript.speedLabel')} title={t('dubScript.speedLabel')}
                  onChange={(e) => { const n = Number(e.target.value); updateRole(role.id, { speed: e.target.value.trim() && Number.isFinite(n) ? Math.min(2, Math.max(0.5, n)) : undefined }); }}
                  className="h-7 w-14 shrink-0 rounded-[6px] bg-[var(--bg-panel)] px-1.5 text-[12px] text-[var(--text)] outline-none" />
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* 粘贴解析 / SRT 导入 */}
      <div className="mt-2.5 border-t border-[var(--border)] pt-2">
        <div className="mb-1 flex items-center gap-2 text-[12px] font-medium text-[var(--text-faint)]">
          <span>{t('dubScript.importTitle')}</span>
          <input ref={fileInputRef} type="file" accept=".srt,.txt,text/plain" className="hidden" onChange={(e) => void handleFile(e.target.files?.[0])} />
          <button type="button" onClick={() => fileInputRef.current?.click()} className={`${BTN} ms-auto`}><Upload size={11} />{t('dubScript.importFile')}</button>
        </div>
        <textarea rows={3} value={pasteText} onChange={(e) => setPasteText(e.target.value)} placeholder={t('dubScript.pastePlaceholder')}
          className={`${FIELD} resize-y leading-relaxed`} data-dub-paste-input="" />
        <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
          <button type="button" onClick={() => applyParsed(false)} disabled={!parsedLines.length} className={BTN} data-dub-append-parsed="">{t('dubScript.appendParsed')}{parsedLines.length ? ` (${parsedLines.length})` : ''}</button>
          <button type="button" onClick={() => applyParsed(true)} disabled={!parsedLines.length} className={BTN} data-dub-replace-parsed="">{t('dubScript.replaceParsed')}</button>
          {importHint ? <span className="text-[12px] text-[var(--err)]">{importHint}</span> : null}
        </div>
      </div>

      {/* 时间方式设置 */}
      <div className="mt-2.5 flex flex-wrap items-center gap-2 border-t border-[var(--border)] pt-2">
        <span className="text-[12px] text-[var(--text-faint)]">{t('dubScript.timingMode')}</span>
        <div className="flex rounded-[8px] bg-[var(--bg-field)] p-0.5">
          {(['sequence', 'window'] as const).map((m) => (
            <button key={m} type="button" role="tab" aria-selected={draft.timingMode === m} onClick={() => updateDraft({ timingMode: m })}
              className={`h-6 rounded-[6px] px-2 text-[12px] transition ${draft.timingMode === m ? 'bg-[var(--bg-panel)] shadow-sm' : 'text-[var(--text-muted)]'}`}>
              {t(m === 'sequence' ? 'dubScript.modeSequence' : 'dubScript.modeWindow')}
            </button>
          ))}
        </div>
        {draft.timingMode === 'sequence' ? (
          <label className="flex items-center gap-1 text-[12px] text-[var(--text-faint)]">{t('dubScript.gapSec')}
            <input type="number" step="0.05" min="0" max="60" value={draft.gapSec} onChange={(e) => updateDraft({ gapSec: Math.max(0, Number(e.target.value) || 0) })} className="h-7 w-14 rounded-[6px] bg-[var(--bg-field)] px-1.5 text-[var(--text)] outline-none" />
          </label>
        ) : null}
        <label className="flex items-center gap-1 text-[12px] text-[var(--text-faint)]">{t('dubScript.startAtSec')}
          <input type="number" step="0.5" min="0" value={startAtSec} onChange={(e) => setStartAtSec(Math.max(0, Number(e.target.value) || 0))} className="h-7 w-14 rounded-[6px] bg-[var(--bg-field)] px-1.5 text-[var(--text)] outline-none" />
        </label>
        <label className="flex items-center gap-1 text-[12px] text-[var(--text-faint)]">{t('dubScript.defaultRole')}
          <select value={defaultRoleId} onChange={(e) => setDefaultRoleId(e.target.value)} className="h-7 rounded-[6px] bg-[var(--bg-field)] px-1.5 text-[12px] text-[var(--text)] outline-none">
            {draft.roles.map((r, i) => <option key={r.id} value={r.id}>{r.name || `${t('dubScript.defaultRoleName')}${i + 1}`}</option>)}
          </select>
        </label>
      </div>

      {/* 台词表头与批量动作 */}
      <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
        <span className="text-[12px] font-medium text-[var(--text-faint)]">{t('dubScript.rowsCount').replace('{n}', String(draft.rows.length))}</span>
        <div className="ms-auto flex flex-wrap items-center gap-1.5">
          <button type="button" onClick={addRow} className={BTN}><Plus size={11} />{t('dubScript.addRow')}</button>
          {draft.rows.length ? <button type="button" onClick={() => { setDraft((d) => ({ ...d, rows: [] })); setCompletedMap({}); }} className={BTN}>{t('dubScript.clearRows')}</button> : null}
        </div>
      </div>

      {run ? (
        <div className="mt-1.5 rounded-[8px] bg-[var(--bg-field)] px-2.5 py-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[12px] font-medium">{t('dubScript.progressText').replace('{done}', String(run.summary.done)).replace('{total}', String(run.summary.total))}</span>
            {run.summary.failed ? <span className="text-[12px] text-[var(--err)]">{statusText('failed')} {run.summary.failed}</span> : null}
            <div className="ms-auto flex items-center gap-1.5">
              {run.state === 'running' ? (
                <button type="button" onClick={() => void runCancel()} className={BTN} data-dub-cancel=""><Square size={10} fill="currentColor" />{t('dubScript.cancel')}</button>
              ) : (run.summary.failed > 0 || run.summary.cancelled > 0) ? (
                <button type="button" onClick={() => void runRetry()} disabled={batchBusy} className={BTN} data-dub-retry-failed=""><RefreshCw size={11} />{t('dubScript.retryFailed')}</button>
              ) : null}
            </div>
          </div>
          <div className="mt-1 h-1 overflow-hidden rounded-full bg-[var(--bg-pressed)]">
            <div className="h-full bg-[var(--accent)] transition-all" style={{ width: `${run.summary.total ? Math.round((run.summary.done + run.summary.failed) / run.summary.total * 100) : 0}%` }} />
          </div>
        </div>
      ) : null}

      {problem ? <p role="alert" className="mt-1.5 rounded-[6px] bg-[var(--bg-field)] px-2.5 py-1.5 text-[12px] text-[var(--err)]">{problem}</p> : null}

      {/* 台词表格 */}
      <div className="mt-2 space-y-1.5 pb-2">
        {draft.rows.map((row, index) => {
          const roleId = effectiveRoleId(row);
          const done = completedMap[row.id];
          const dto = run?.rows.find((r) => r.rowId === row.id);
          const rowStatus = dto?.status ?? (done ? 'done' : null);
          const errText = dto?.status === 'failed' ? dto.error : undefined;
          return (
            <div key={row.id} data-dub-row={row.id} className="rounded-[8px] border border-[var(--border)] bg-[var(--bg-field)] px-2.5 py-1.5">
              <div className="flex items-start gap-1.5">
                <span className="mt-1.5 w-5 shrink-0 text-center text-[11px] text-[var(--text-faint)]">{index + 1}</span>
                <select aria-label={t('dubScript.colRole')} value={roleId} onChange={(e) => updateRow(row.id, { roleId: e.target.value })}
                  className="h-8 w-24 shrink-0 rounded-[6px] bg-[var(--bg-panel)] px-1.5 text-[12px] text-[var(--text)] outline-none">
                  {draft.roles.map((r, i) => <option key={r.id} value={r.id}>{r.name || `${t('dubScript.defaultRoleName')}${i + 1}`}</option>)}
                </select>
                <div className="min-w-0 flex-1">
                  <textarea rows={2} value={row.text} maxLength={DUB_TEXT_MAX} aria-label={t('dubScript.colText')}
                    onChange={(e) => updateRow(row.id, { text: e.target.value })}
                    className="w-full resize-y rounded-[6px] bg-[var(--bg-panel)] px-2 py-1 text-[13px] leading-relaxed text-[var(--text)] outline-none focus:ring-1 focus:ring-[var(--accent)]" />
                  {draft.timingMode === 'window' ? (
                    <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-[var(--text-faint)]">
                      <span>{t('dubScript.colTime')}</span>
                      <input type="number" step="0.1" min="0" placeholder="start" value={row.startSec ?? ''}
                        onChange={(e) => updateRow(row.id, { startSec: e.target.value.trim() === '' ? undefined : Math.max(0, Number(e.target.value)) })}
                        className="h-6 w-20 rounded-[6px] bg-[var(--bg-panel)] px-1.5 text-[var(--text)] outline-none" />
                      <span>–</span>
                      <input type="number" step="0.1" min="0" placeholder="end" value={row.endSec ?? ''}
                        onChange={(e) => updateRow(row.id, { endSec: e.target.value.trim() === '' ? undefined : Math.max(0, Number(e.target.value)) })}
                        className="h-6 w-20 rounded-[6px] bg-[var(--bg-panel)] px-1.5 text-[var(--text)] outline-none" />
                    </div>
                  ) : null}
                </div>
                <button type="button" onClick={() => setDraft((d) => ({ ...d, rows: d.rows.filter((one) => one.id !== row.id) }))}
                  aria-label={t('dubScript.removeRow')} title={t('dubScript.removeRow')}
                  className="mt-1 grid h-6 w-6 shrink-0 place-items-center rounded-[6px] text-[var(--text-faint)] hover:bg-[var(--bg-hover)] hover:text-[var(--err)]">
                  <Trash2 size={12} />
                </button>
              </div>
              <div className="mt-1 flex flex-wrap items-center gap-1.5 ps-6">
                {rowStatus ? <span className={`text-[11px] ${rowStatus === 'failed' ? 'text-[var(--err)]' : rowStatus === 'done' ? 'text-[var(--ok)]' : 'text-[var(--text-faint)]'}`}>{statusText(rowStatus)}</span> : null}
                {done ? <span className="text-[11px] text-[var(--text-faint)]">{(done.durationMs / 1000).toFixed(2)}s</span> : null}
                {errText ? <span className="max-w-full truncate text-[11px] text-[var(--err)]" title={errText}>{errText}</span> : null}
                <div className="ms-auto flex items-center gap-1">
                  {done ? (
                    <button type="button" onClick={() => toggleAudio(`row:${row.id}`, dubAudioPlayUrl(done.saved ?? done.path))} className={BTN}>
                      {playingKey === `row:${row.id}` ? <Square size={10} fill="currentColor" /> : <Play size={10} />}{playingKey === `row:${row.id}` ? t('dubScript.stop') : t('dubScript.play')}
                    </button>
                  ) : null}
                  {rowStatus !== 'running' && rowStatus !== 'queued' ? (
                    <button type="button" disabled={batchBusy} onClick={() => void runStart([{ ...row, roleId }])} className={BTN} title={t('dubScript.rerunRow')}>
                      <RefreshCw size={10} />{rowStatus ? t('dubScript.rerunRow') : t('dubScript.speakOne')}
                    </button>
                  ) : null}
                </div>
              </div>
            </div>
          );
        })}
        {!draft.rows.length ? <p className="rounded-[8px] border border-dashed border-[var(--border)] px-3 py-4 text-center text-[12px] text-[var(--text-faint)]">{t('dubScript.emptyRows')}</p> : null}
      </div>

      {/* 铺轨与 SRT 导出 */}
      <div className="sticky bottom-0 z-10 mt-auto -mx-3 border-t border-[var(--border)] bg-[var(--bg-panel)] px-3 pb-2.5 pt-2">
        <div className="mb-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-[var(--text-faint)]">
          <span>{t('dubScript.readySummary').replace('{done}', String(readyRows.length)).replace('{total}', String(draft.rows.length))}</span>
          {readyRows.length ? <span>{totalDurationSec.toFixed(1)}s</span> : null}
        </div>
        <label className="mb-1.5 flex items-center gap-1.5 text-[12px] text-[var(--text)]">
          <input type="checkbox" checked={withCaptions} onChange={(e) => setWithCaptions(e.target.checked)} />
          {t('dubScript.withCaptions')}
        </label>
        {placementLayout.hasOverflow ? <p className="mb-1 text-[11px] text-[var(--accent)]">{t('dubScript.warnOverflow')}</p> : null}
        {placementLayout.hasOverlap ? <p className="mb-1 text-[11px] text-[var(--accent)]">{t('dubScript.warnOverlap')}</p> : null}

        <div className="flex flex-wrap items-center gap-1.5">
          {run?.state === 'running' ? (
            <button type="button" onClick={() => void runCancel()} className="inline-flex h-8 items-center gap-1.5 rounded-[6px] border border-[var(--border)] px-3 text-[12px] font-medium"><Square size={11} fill="currentColor" />{t('dubScript.cancel')}</button>
          ) : (
            <button type="button" onClick={() => void runStart()} disabled={batchBusy || !draft.rows.length || blockedRows.length > 0 || !folder}
              data-dub-start-run="" className={BTN_PRIMARY}>
              <Sparkles size={13} />{t('dubScript.startGenerate')}
            </button>
          )}
          {draft.rows.length && blockedRows.length ? <span className="text-[11px] text-[var(--err)]">{t('dubScript.validationBlocked').replace('{n}', String(blockedRows.length))}</span> : null}
          <button type="button" onClick={() => void placeToTimeline()} disabled={!readyRows.length || !onPlaceScript || Boolean(busyAction)} data-dub-place=""
            className="ms-auto inline-flex h-8 items-center gap-1.5 rounded-[6px] border border-[var(--border)] bg-[var(--bg-field)] px-3 text-[12px] font-medium text-[var(--text)] transition hover:bg-[var(--bg-hover)] disabled:cursor-default disabled:opacity-40">
            {busyAction === 'place' ? t('dubScript.placing') : t('dubScript.placeBtn')}
          </button>
        </div>

        {placedInfo ? (
          <div className="mt-2 rounded-[6px] bg-[var(--bg-field)] px-2.5 py-2 text-[12px] leading-relaxed text-[var(--ok)]" data-dub-place-ok="">
            <div>{t('dubScript.placeOk')}<span className="font-mono text-[var(--text)]">{placedInfo.srtSrc}</span></div>
            <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
              <a href={dubSrtDownloadUrl(folder, placedInfo.srtSrc)} download className={BTN} data-dub-download-srt=""><Download size={11} />{t('dubScript.downloadSrt')}</a>
              {projectId ? (
                <button type="button" onClick={() => void api.revealProject(projectId).catch(() => {})} className={BTN}><FolderOpen size={11} />{t('dubScript.revealProject')}</button>
              ) : null}
            </div>
          </div>
        ) : null}
        {!folder ? <p className="mt-1 text-[11px] text-[var(--err)]">{t('dubScript.needFolder')}</p> : null}
      </div>
    </div>
  );
}

function fallbackRoleIdFor(roles: readonly DubRole[]): string { return roles[0]?.id ?? ''; }
