/**
 * 声音转化：把一段声音变成另一种声音。五档位各问各的（分离人声 / 变调 / 统一响度 / 降噪 / 换音色），
 * 交给 studio/server/voice-transform.mjs 去跑；跑的时候每 800ms 问一次任务（阶段 + 0~100%），done 时把
 * 结果摆出来（可以试听），人点了「应用到时间轴」才落轨（原片段不动，结果落到新轨；统一响度例外——
 * 它改的是片段自己的音量），error / cancelled 就停下来说清楚。
 *
 * 一次可以做好几段：参数是共用的（同一套参数管所有目标），换音色那一档的台词是每条各自的
 * （各自的转写，各自能改，见 §7.3 第三句）。
 *
 * 接口还没上（404）时说「这个版本的服务端没有它」，不空白也不崩。
 */
import * as React from 'react';
import { createPortal } from 'react-dom';
import { Loader2, Play, Square } from 'lucide-react';
import {
  api, ApiError,
  type BreezeVoice, type SeparationModel, type VoiceTransformOptions, type VoiceTransformPreset, type VoiceTransformResult, type VoiceTransformTask, type VoiceTransformVoice,
} from '@/api';
import { useT } from '@/i18n';
import { Card, CardActions, CardButton } from '../Card';
import { VoicePresets } from './VoicePresets';
import { useVoicePreview } from './preview';

/** 档位（与 src/voice-transform.mjs 的 ABILITIES 一致，顺序也是面板上的顺序）。 */
export const VOICE_ABILITIES = ['isolate', 'pitch', 'loudness', 'denoise', 'voice', 'convert'] as const;
export type VoiceAbility = (typeof VOICE_ABILITIES)[number];

/** 原 clip 落在哪（结果落轨、或写回它自己的音量，都要用它的位置）。 */
export interface VoiceTransformTarget {
  /** 素材在工程内的相对路径（时间轴 clip 的 src） */
  rel: string;
  /** 这个 clip 的名字，弹窗上说给谁做 */
  title: string;
  /** 台词的原文：有就当「换音色」那栏的起点 */
  words?: string;
  /** 它在时间轴上的 clip id（统一响度要把增益写回它自己） */
  clipId: string;
  /** 它所在的 film.html 轨道（新轨道插在它下面） */
  track: number;
  startMs: number;
  endMs: number;
  /** 它在源文件里的入点（ms）；截过的 clip 新轨也从这里开始 */
  inMs?: number;
  /** 它在源文件里的那一段（秒）：换音色要正好念这一段，替换原片段时裁剪也按它 */
  segment?: { in: number; len: number };
}

type Phase = 'idle' | 'starting' | 'running' | 'placing' | 'done' | 'failed' | 'cancelled';

/** 目标音色从哪来：样本（克隆）、一句描述（设计）、Breeze 里存好的预设。 */
export type VoiceTargetKind = 'library' | 'design' | 'preset';

/** 做完了放到哪：新增一轨（老样子，原片段不动），还是替换原片段（一步撤销，原文件还在）。 */
export interface VoiceTransformPlacement {
  where: 'newTrack' | 'replace';
  /** 这一档的做法：'voice' 做出来的是片段那一段，别的档是整段源文件（换裁剪的方式不一样）。 */
  ability: VoiceAbility;
}

/** 数字写得像样：−6 而不是 -6，1 而不是 1.0 */
const num = (n: number): string => String(Math.round(n * 10) / 10).replace('-', '−');

export function VoiceTransformDialog({ project, folder, targets, onClose, onDone }: {
  /** 工程文件夹的绝对路径（POST /api/voice-transform/start 的 project） */
  project: string;
  /** 工程的 files 在影片那个 origin 上的地址（媒体面板放音也是用它）；没有它就听不了结果 */
  folder?: string;
  /** 这次要做的几段（一条也是一段） */
  targets: readonly VoiceTransformTarget[];
  onClose: () => void;
  /** 做完了：外面落轨、替换原片段或改音量；返回 null 或为什么没放成 */
  onDone: (results: readonly VoiceTransformResult[], placement: VoiceTransformPlacement) => Promise<string | null>;
}) {
  const t = useT();
  const [options, setOptions] = React.useState<VoiceTransformOptions | null>(null);
  const [voices, setVoices] = React.useState<VoiceTransformVoice[]>([]);
  const [models, setModels] = React.useState<SeparationModel[] | null>(null);
  const [ability, setAbility] = React.useState<VoiceAbility>('isolate');
  const [semitones, setSemitones] = React.useState(0);
  const [targetDb, setTargetDb] = React.useState(-16);
  const [denoiseDb, setDenoiseDb] = React.useState(12);
  const [voiceId, setVoiceId] = React.useState('');
  /* 变声有多像目标音色（0–1）：Seed-VC 的 similarity_cfg_rate */
  const [strength, setStrength] = React.useState(0.7);
  /* 目标音色的来源：我的音色（样本克隆）/ 设计音色（一句话）/ Breeze 预设 */
  const [voiceKind, setVoiceKind] = React.useState<VoiceTargetKind>('library');
  const [breeze, setBreeze] = React.useState<BreezeVoice[]>([]);
  const [designId, setDesignId] = React.useState('');
  const [instruction, setInstruction] = React.useState('');
  /* VoiceLab 里的那个预设（工程预设是另一回事，叫 presetId） */
  const [breezePresetId, setBreezePresetId] = React.useState('');
  const [emotion, setEmotion] = React.useState('');
  /* 做完了放到哪：新增一轨，还是替换原片段 */
  const [placement, setPlacement] = React.useState<'newTrack' | 'replace'>('newTrack');
  const [seed, setSeed] = React.useState('');
  /* 每条自己的台词（可以改）与服务端读到的转写（空串＝没有转写，还没读到是 undefined） */
  const [texts, setTexts] = React.useState<Record<string, string>>(() => Object.fromEntries(targets.map((one): [string, string] => [one.rel, one.words ?? ''])));
  const [transcripts, setTranscripts] = React.useState<Record<string, string>>({});
  const [presets, setPresets] = React.useState<VoiceTransformPreset[]>([]);
  const [presetId, setPresetId] = React.useState('');
  const [notice, setNotice] = React.useState<string | null>(null);
  const [phase, setPhase] = React.useState<Phase>('idle');
  const [task, setTask] = React.useState<VoiceTransformTask | null>(null);
  const [made, setMade] = React.useState<{ results: VoiceTransformResult[]; at: number } | null>(null);
  const [problem, setProblem] = React.useState<string | null>(null);
  const taskId = React.useRef<string | null>(null);
  /* 落轨只做一次：一次任务的后几次轮询都读到 done 时不要放两遍 */
  const placed = React.useRef(false);
  /* 人改过的字不再被转写覆盖 */
  const touched = React.useRef<Set<string>>(new Set());
  const onDoneRef = React.useRef(onDone);
  onDoneRef.current = onDone;
  /* 轮询的 effect 不能因为外面重画（播放头在走）就重启：关掉也走 ref */
  const onCloseRef = React.useRef(onClose);
  onCloseRef.current = onClose;
  const preview = useVoicePreview();

  const say = React.useCallback((e: unknown): string => {
    if (e instanceof ApiError) {
      if (e.status === 404) return t('voiceTransform.unavailable');
      /* 服务端给的话是一句中文 + 下一步做什么：两句都给人看 */
      const action = typeof e.body?.action === 'string' ? e.body.action : '';
      return action ? `${e.message} ${action}` : e.message;
    }
    return e instanceof Error && e.message ? e.message : String(e);
  }, [t]);

  /* 面板要的东西：五档位与它们的范围（本机音色库、分离模型各问各的） */
  React.useEffect(() => {
    let live = true;
    void api.voiceTransformOptions().then((got) => {
      if (!live) return;
      setOptions(got);
      setTargetDb(got.defaultTargetDb);
      setDenoiseDb(got.denoiseLevels[1] ?? 12);
    }, (e) => { if (live) setProblem(say(e)); });
    void api.voiceTransformVoices().then((got) => {
      if (!live) return;
      setVoices(got);
      setVoiceId((id) => (id && got.some((v) => v.id === id) ? id : got[0]?.id ?? ''));
    }, () => { /* 没有音色库不是错误：换音色那栏会自己说 */ });
    void api.separationModels().then((got) => { if (live) setModels(got); }, () => { if (live) setModels([]); });
    /* Breeze 的内置设计（17 条，每条是一句人物描述）与它自己的预设：设计式音色要用它们 */
    void api.breezeVoices().then((got) => { if (live) setBreeze(got); }, () => { if (live) setBreeze([]); });
    return () => { live = false; };
  }, [say]);

  /* 预设是工程级的：换工程换的是另一个工程的那一套 */
  React.useEffect(() => {
    let live = true;
    setPresets([]);
    setPresetId('');
    void api.voiceTransformPresets(project).then((got) => {
      if (!live) return;
      setPresets(got);
    }, () => { /* 没有预设不是错误：那一栏自己说 */ });
    return () => { live = false; };
  }, [project]);

  /* 换音色这一档：每条自己的转写台词（没有转写就是空串，可以手写） */
  const relKey = targets.map((one) => one.rel).join('\n');
  React.useEffect(() => {
    if (ability !== 'voice') return;
    let live = true;
    const rels = relKey ? relKey.split('\n') : [];
    for (const rel of rels) {
      void api.voiceTransformTranscript(project, rel).then((text) => {
        if (!live) return;
        /* 服务端说没有转写就是空串：记下来，那一栏自己告诉人 */
        setTranscripts((all) => ({ ...all, [rel]: text }));
        /* 空的转写不盖掉人写好的字（words 是这个 clip 本来就有的词） */
        if (!text || touched.current.has(rel)) return;
        setTexts((all) => ({ ...all, [rel]: text }));
      }, () => {
        /* 读不到转写：当成没有（那一栏自己说，人可以手写） */
        if (!live) return;
        setTranscripts((all) => ({ ...all, [rel]: '' }));
      });
    }
    return () => { live = false; };
  }, [ability, project, relKey]);

  /* 跑着的任务：每 800ms 问一次；done 时把结果摆出来让人试听，error / cancelled 停下 */
  React.useEffect(() => {
    if (phase !== 'running' || !taskId.current) return;
    let live = true;
    let timer = 0;
    const poll = async (): Promise<void> => {
      const id = taskId.current;
      if (!id) return;
      let next: VoiceTransformTask;
      try {
        next = await api.voiceTransformTask(id);
      } catch (e) {
        if (live) { setProblem(say(e)); setPhase('failed'); }
        return;
      }
      if (!live) return;
      setTask(next);
      if (next.state === 'done') {
        if (placed.current) return;
        placed.current = true;
        const results = next.results ?? (next.result ? [next.result] : []);
        if (!results.length) { setProblem(t('voiceTransform.noResult')); setPhase('failed'); return; }
        setMade({ results, at: Date.now() });
        setPhase('done');
        return;
      }
      if (next.state === 'error') { setProblem(next.error ?? t('voiceTransform.failed')); setPhase('failed'); return; }
      if (next.state === 'cancelled') { setPhase('cancelled'); return; }
      timer = window.setTimeout(() => void poll(), 800);
    };
    timer = window.setTimeout(() => void poll(), 800);
    return () => { live = false; window.clearTimeout(timer); };
  }, [phase, say, t]);

  /* 参数变了，做出来的结果就旧了：收起来，重新做 */
  React.useEffect(() => { setMade(null); }, [ability, semitones, targetDb, denoiseDb, voiceId, emotion, seed]);

  const busy = phase === 'running' || phase === 'placing' || phase === 'starting';

  /* Esc 关掉（跑着的、正在落轨的不关，要先取消） */
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape' || busy) return;
      e.stopPropagation();
      onClose();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [busy, onClose]);

  /* 一条预设填进来：做法与它的参数 */
  const applyPreset = (id: string): void => {
    setPresetId(id);
    const one = presets.find((p) => p.id === id);
    if (!one) return;
    const what = one.ability as VoiceAbility;
    /* 认不出来的做法不套（读回来的预设都验过，这里只是兜底） */
    if (!VOICE_ABILITIES.includes(what)) return;
    setAbility(what);
    const params = one.params ?? {};
    if (what === 'pitch' && typeof params.semitones === 'number') setSemitones(params.semitones);
    if (what === 'loudness' && typeof params.targetDb === 'number') setTargetDb(params.targetDb);
    if (what === 'denoise' && typeof params.denoiseDb === 'number') setDenoiseDb(params.denoiseDb);
    if (what === 'voice') {
      const wanted = String(params.voiceId ?? '');
      /* 音色库里没有的那个音色不硬塞：留着现在选的那个 */
      if (wanted && voices.some((v) => v.id === wanted)) { setVoiceKind('library'); setVoiceId(wanted); }
      /* 描述式：预设里存的是那一句描述 */
      const said = String(params.instruction ?? '').trim();
      if (said) { setVoiceKind('design'); setDesignId(''); setInstruction(said); }
      /* Breeze 预设 */
      const pre = String(params.presetId ?? '').trim();
      if (pre) { setVoiceKind('preset'); setBreezePresetId(pre); }
      setEmotion(typeof params.emotion === 'string' ? params.emotion : '');
    }
    if (what === 'convert') {
      /* 变声的配方：目标音色 + 有多像那个人 */
      const wanted = String(params.voiceId ?? '');
      if (wanted && voices.some((v) => v.id === wanted)) setVoiceId(wanted);
      if (typeof params.strength === 'number') setStrength(params.strength);
    }
  };

  const savePreset = async (name: string): Promise<void> => {
    setNotice(null);
    setProblem(null);
    try {
      const params: Record<string, unknown> = {};
      if (ability === 'pitch') params.semitones = semitones;
      if (ability === 'loudness') params.targetDb = targetDb;
      if (ability === 'denoise') params.denoiseDb = denoiseDb;
      if (ability === 'voice') {
        /* 配方里存的是「音色从哪来」：样本 / 一句描述 / Breeze 预设。台词不是配方。 */
        if (voiceKind === 'library' && voiceId) params.voiceId = voiceId;
        if (voiceKind === 'design' && instruction.trim()) params.instruction = instruction.trim();
        if (voiceKind === 'preset' && breezePresetId) params.presetId = breezePresetId;
        if (emotion.trim()) params.emotion = emotion.trim();
      }
      if (ability === 'convert') {
        /* 变声的配方：目标音色 + 有多像那个人 */
        if (voiceId) params.voiceId = voiceId;
        params.strength = strength;
      }
      const saved = await api.voiceTransformPresetSave({ project, name, ability, params });
      setPresets((all) => [...all.filter((one) => one.id !== saved.id), saved]);
      setPresetId(saved.id);
      setNotice(t('voiceTransform.presetSaved').replace('{name}', saved.name));
    } catch (e) {
      setProblem(say(e));
    }
  };

  const deletePreset = async (id: string): Promise<void> => {
    setNotice(null);
    setProblem(null);
    try {
      await api.voiceTransformPresetRemove(project, id);
      setPresets((all) => all.filter((one) => one.id !== id));
      setPresetId('');
      setNotice(t('voiceTransform.presetDeleted'));
    } catch (e) {
      setProblem(say(e));
    }
  };

  /* 这一批要念的台词：每条一份（框里改过的那份就是它该念的字）。空着的那些，服务端会去读它旁边的转写；
     转写也没有、人也没写下的那几条，就是真的没有台词了——那种不能开始。 */
  const missing = targets.filter((one) => (
    !(texts[one.rel] ?? '').trim()
    && transcripts[one.rel] === ''
    && !(one.words ?? '').trim()
  ));

  const start = async (): Promise<void> => {
    setProblem(null);
    setNotice(null);
    setMade(null);
    setPhase('starting');
    try {
      const body: Parameters<typeof api.voiceTransformStart>[0] = { project, rel: targets[0]?.rel ?? '', ability };
      /* 换音色：每条带自己的台词。别的做法不需要台词，带了也是白带。 */
      if (ability === 'voice') {
        /* 每条带自己的台词，还有它自己在源文件里的那一段（服务端要按这一段配时长） */
        body.targets = targets.map((one) => ({
          rel: one.rel,
          text: (texts[one.rel] ?? '').trim(),
          ...(one.segment ? { segment: one.segment } : {}),
        }));
      } else if (targets.length > 1) {
        body.targets = targets.map((one) => ({ rel: one.rel }));
      }
      if (ability === 'pitch') body.semitones = semitones;
      if (ability === 'loudness') body.targetDb = targetDb;
      if (ability === 'denoise') body.denoiseDb = denoiseDb;
      if (ability === 'convert') {
        /* 变声要一段真实的人声样本当目标；强度是「有多像那个人」 */
        if (voiceId) body.voiceId = voiceId;
        body.strength = strength;
      }
      if (ability === 'voice') {
        /* 目标音色：三种里发一种（服务端只认发过去的那一种） */
        if (voiceKind === 'library') { if (voiceId) body.voiceId = voiceId; }
        else if (voiceKind === 'design') { body.instruction = instruction.trim(); }
        else { body.presetId = breezePresetId; }
        if (emotion.trim()) body.emotion = emotion.trim();
        if (seed.trim() && Number.isFinite(Number(seed))) body.seed = Number(seed);
      }
      const started = await api.voiceTransformStart(body);
      taskId.current = started.taskId;
      placed.current = false;
      setTask(null);
      setPhase('running');
    } catch (e) {
      setProblem(say(e));
      setPhase('failed');
    }
  };

  /* 做完了：把结果交给外面落轨（成功就关掉） */
  const apply = async (): Promise<void> => {
    const results = made?.results ?? [];
    if (!results.length) return;
    setProblem(null);
    setPhase('placing');
    let why: string | null;
    try {
      why = await onDoneRef.current(results, { where: placement, ability });
    } catch (e) {
      why = say(e);
    }
    if (why) { setProblem(why); setPhase('failed'); } else { onCloseRef.current(); }
  };

  const cancel = async (): Promise<void> => {
    const id = taskId.current;
    if (!id) return;
    setProblem(null);
    try {
      await api.voiceTransformCancel(id);
      setPhase('cancelled');
    } catch (e) {
      setProblem(say(e));
    }
  };

  const pct = Math.max(0, Math.min(100, Math.round((task?.progress ?? 0) * 100)));
  const min = options?.semitoneMin ?? -12;
  const max = options?.semitoneMax ?? 12;
  const precise = options?.semitonePrecise ?? 2;
  const levels = options?.denoiseLevels ?? [6, 12, 20];
  /* 分离要用分离模型：没装就说清楚，而不是让人等一个失败 */
  const modelReady = models === null || models.some((m) => m.installed);
  /* Breeze 的内置设计与它自己的预设（它没在运行时只有设计） */
  const designs = breeze.filter((v) => v.kind === 'design');
  const breezePresets = breeze.filter((v) => v.kind === 'preset');
  /* 目标音色选好了没有：三种里各要各的东西 */
  const targetReady = voiceKind === 'library' ? Boolean(voiceId)
    : voiceKind === 'design' ? Boolean(instruction.trim())
      : Boolean(breezePresetId);
  const ready = ability === 'isolate' ? modelReady
    : ability === 'voice' ? Boolean(targetReady && !missing.length)
      : ability === 'convert' ? Boolean(voiceId && !missing.length)
        : true;

  const nameOf = (one: VoiceTransformTarget): string => one.title || one.rel.split('/').pop() || one.rel;
  const denoiseLabel = (db: number): string => {
    const at = levels.indexOf(db);
    if (at === 0) return t('voiceTransform.denoiseLight');
    if (at === 1) return t('voiceTransform.denoiseMedium');
    if (at === 2) return t('voiceTransform.denoiseStrong');
    return `${num(db)} dB`;
  };
  /* 结果文件在工程的文件夹里：它的地址是工程的文件夹地址加上它自己的相对路径 */
  const previewUrl = (rel: string, at: number): string =>
    `${folder ?? ''}${rel.split('/').map(encodeURIComponent).join('/')}?v=${at}`;

  const body = targets.length > 1
    ? t('voiceTransform.batchCount').replace('{n}', String(targets.length))
    : (() => {
      const one = targets[0];
      if (!one) return '';
      const file = one.rel.split('/').pop() ?? one.rel;
      return one.title && one.title !== file ? `${one.title} · ${file}` : file;
    })();

  return createPortal(
    <div
      className="fixed inset-0 z-[10100] flex items-center justify-center bg-black/45 p-4 backdrop-blur-[2px]"
      onClick={() => { if (!busy) onClose(); }}
    >
      <div role="dialog" aria-modal="true" aria-label={t('voiceTransform.title')} className="w-full max-w-[460px]" onClick={(e) => e.stopPropagation()}>
        <Card title={t('voiceTransform.title')} body={body} onClose={busy ? undefined : onClose} closeLabel={t('voiceTransform.closeDialog')} className="max-h-[85vh] overflow-y-auto">
          {/* 这次做哪几段 */}
          {targets.length > 1 ? (
            <ul className="mt-2 flex flex-wrap gap-1.5">
              {targets.map((one) => (
                <li key={one.rel} className="max-w-full truncate rounded-md bg-[var(--bg-pressed)] px-2 py-1 text-[11.5px] text-[var(--text-muted)]">
                  {nameOf(one)}
                </li>
              ))}
            </ul>
          ) : null}

          {/* 五档位 */}
          <div className="mt-3">
            <div className="text-[11.5px] text-[var(--text-faint)]">{t('voiceTransform.ability')}</div>
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {VOICE_ABILITIES.map((one) => (
                <button
                  key={one}
                  type="button"
                  disabled={busy}
                  onClick={() => setAbility(one)}
                  className={`h-7 rounded-lg px-2.5 text-[12px] font-medium transition disabled:opacity-50 ${
                    ability === one
                      ? 'bg-[var(--primary)] text-[var(--on-primary)]'
                      : 'text-[var(--text-muted)] ring-1 ring-inset ring-[var(--border-strong)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]'
                  }`}
                >
                  {t(`voiceTransform.${one}`)}
                </button>
              ))}
            </div>
          </div>

          {/* 结果放到哪：新增一轨，还是替换原片段 */}
          {ability !== 'loudness' ? (
            <div className="mt-3">
              <label className="block text-[11.5px] text-[var(--text-faint)]" htmlFor="voice-transform-placement">{t('voiceTransform.placement')}</label>
              <select
                id="voice-transform-placement"
                value={placement}
                disabled={busy}
                onChange={(e) => setPlacement(e.target.value === 'replace' ? 'replace' : 'newTrack')}
                className="mt-1 h-8 w-full min-w-0 rounded-md border border-[var(--border)] bg-transparent px-2 text-[12.5px] text-[var(--text)] outline-none transition focus:border-[var(--primary)] disabled:opacity-50"
              >
                <option value="newTrack">{t('voiceTransform.placementNewTrack')}</option>
                <option value="replace">{t('voiceTransform.placementReplace')}</option>
              </select>
              <p className="mt-1 text-[11px] leading-relaxed text-[var(--text-faint)]">{t('voiceTransform.placementHint')}</p>
            </div>
          ) : null}

          {/* 预设：工程级的一套做法 */}
          <VoicePresets
            presets={presets}
            selected={presetId}
            busy={busy}
            onPick={applyPreset}
            onSave={(name) => void savePreset(name)}
            onDelete={(id) => void deletePreset(id)}
          />
          {notice ? <p className="mt-1 text-[11px] leading-relaxed text-[var(--accent)]">{notice}</p> : null}

          {/* 每一档问自己的 */}
          {ability === 'isolate' ? (
            <p className="mt-3 text-[11.5px] leading-relaxed text-[var(--text-faint)]">{t('voiceTransform.isolateNote')}</p>
          ) : null}

          {ability === 'pitch' ? (
            <div className="mt-3">
              <div className="flex items-center justify-between text-[11.5px] text-[var(--text-faint)]">
                <span>{t('voiceTransform.pitchLabel')}</span>
                <span className="tabular-nums text-[var(--text-muted)]">{t('voiceTransform.pitchValue').replace('{n}', num(semitones))}</span>
              </div>
              <input type="range" min={min} max={max} step={1} value={semitones} disabled={busy}
                onChange={(e) => setSemitones(Number(e.target.value))}
                className="mt-1.5 h-1 w-full cursor-pointer accent-[var(--primary)] disabled:opacity-50" />
              <p className="mt-1 text-[11px] leading-relaxed text-[var(--text-faint)]">
                {Math.abs(semitones) <= precise
                  ? t('voiceTransform.pitchPrecise').replace('{n}', String(precise))
                  : t('voiceTransform.pitchRough').replace('{n}', String(precise))}
              </p>
              <p className="mt-1 text-[11px] leading-relaxed text-[var(--accent)]">{t('voiceTransform.overProcess')}</p>
            </div>
          ) : null}

          {ability === 'loudness' ? (
            <div className="mt-3">
              <div className="flex items-center justify-between text-[11.5px] text-[var(--text-faint)]">
                <span>{t('voiceTransform.loudnessLabel')}</span>
                <span className="tabular-nums text-[var(--text-muted)]">{t('voiceTransform.loudnessValue').replace('{n}', num(targetDb))}</span>
              </div>
              <input type="range" min={-40} max={-6} step={1} value={targetDb} disabled={busy}
                onChange={(e) => setTargetDb(Number(e.target.value))}
                className="mt-1 h-1 w-full cursor-pointer accent-[var(--primary)] disabled:opacity-50" />
              <p className="mt-1 text-[11px] leading-relaxed text-[var(--text-faint)]">{t('voiceTransform.loudnessNote')}</p>
            </div>
          ) : null}

          {ability === 'denoise' ? (
            <div className="mt-3">
              <div className="flex items-center justify-between text-[11.5px] text-[var(--text-faint)]">
                <span>{t('voiceTransform.denoiseLabel')}</span>
                <span className="tabular-nums text-[var(--text-muted)]">{t('voiceTransform.denoiseValue').replace('{name}', denoiseLabel(denoiseDb)).replace('{n}', num(denoiseDb))}</span>
              </div>
              <div className="mt-1.5 flex gap-1.5">
                {levels.map((db) => (
                  <button
                    key={db}
                    type="button"
                    disabled={busy}
                    onClick={() => setDenoiseDb(db)}
                    className={`h-7 rounded-lg px-2.5 text-[12px] font-medium transition disabled:opacity-50 ${
                      denoiseDb === db
                        ? 'bg-[var(--primary)] text-[var(--on-primary)]'
                        : 'text-[var(--text-muted)] ring-1 ring-inset ring-[var(--border-strong)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]'
                    }`}
                  >
                    {denoiseLabel(db)}
                  </button>
                ))}
              </div>
              <p className="mt-1 text-[11px] leading-relaxed text-[var(--text-faint)]">{t('voiceTransform.denoiseNote')}</p>
              <p className="mt-1 text-[11px] leading-relaxed text-[var(--accent)]">{t('voiceTransform.overProcess')}</p>
            </div>
          ) : null}

          {ability === 'convert' ? (
            <div className="mt-3">
              <label className="block text-[11.5px] text-[var(--text-faint)]" htmlFor="voice-transform-convert-pick">{t('voiceTransform.convertPick')}</label>
              <select
                id="voice-transform-convert-pick"
                value={voiceId}
                disabled={busy || !voices.length}
                onChange={(e) => setVoiceId(e.target.value)}
                className="mt-1 h-8 w-full min-w-0 rounded-md border border-[var(--border)] bg-transparent px-2 text-[12.5px] text-[var(--text)] outline-none transition focus:border-[var(--primary)] disabled:opacity-50"
              >
                {voices.length
                  ? voices.map((v) => <option key={v.id} value={v.id}>{v.name}{v.seconds ? ` · ${num(v.seconds)}s` : ''}</option>)
                  : <option value="">{t('voiceTransform.voiceNone')}</option>}
              </select>
              <p className="mt-1 text-[11px] leading-relaxed text-[var(--text-faint)]">{t('voiceTransform.convertPickHint')}</p>
              <div className="mt-3 flex items-center justify-between text-[11.5px] text-[var(--text-faint)]">
                <span>{t('voiceTransform.convertStrength')}</span>
                <span className="tabular-nums text-[var(--text-muted)]">{num(Math.round(strength * 100))}%</span>
              </div>
              <input type="range" min={0} max={100} step={5} value={Math.round(strength * 100)} disabled={busy}
                onChange={(e) => setStrength(Number(e.target.value) / 100)}
                className="mt-1.5 h-1 w-full cursor-pointer accent-[var(--primary)] disabled:opacity-50" />
              <p className="mt-1 text-[11px] leading-relaxed text-[var(--text-faint)]">{t('voiceTransform.convertStrengthHint')}</p>
              <p className="mt-1 text-[11px] leading-relaxed text-[var(--accent)]">{t('voiceTransform.convertNeedEngine')}</p>
            </div>
          ) : null}

          {ability === 'voice' ? (
            <div className="mt-3">
              {targets.map((one) => {
                const said = texts[one.rel] ?? '';
                const empty = !said.trim();
                const miss = transcripts[one.rel] === '' && !(one.words ?? '').trim();
                return (
                  <div key={one.rel} className="mt-2 first:mt-0">
                    {targets.length > 1 ? (
                      <div className="text-[11.5px] text-[var(--text-faint)]">{nameOf(one)}</div>
                    ) : null}
                    <label className="block text-[11.5px] text-[var(--text-faint)]" htmlFor={`voice-transform-text-${one.rel}`}>{t('voiceTransform.voiceText')}</label>
                    <textarea
                      id={`voice-transform-text-${one.rel}`}
                      value={said}
                      disabled={busy}
                      onChange={(e) => {
                        touched.current.add(one.rel);
                        setTexts((all) => ({ ...all, [one.rel]: e.target.value }));
                      }}
                      rows={3}
                      placeholder={t('voiceTransform.voiceTextPlaceholder')}
                      className="mt-1 w-full resize-y rounded-md border border-[var(--border)] bg-transparent px-2 py-1.5 text-[12.5px] leading-relaxed text-[var(--text)] outline-none transition focus:border-[var(--primary)] disabled:opacity-50"
                    />
                    <p className="mt-1 text-[11px] leading-relaxed text-[var(--text-faint)]">{t('voiceTransform.textEditable')}</p>
                    {empty && miss ? (
                      <p className="mt-1 text-[11px] leading-relaxed text-[var(--text-faint)]">{t('voiceTransform.noTranscript')}</p>
                    ) : null}
                  </div>
                );
              })}
              {targets.length > 1 ? (
                <p className="mt-2 text-[11px] leading-relaxed text-[var(--text-faint)]">{t('voiceTransform.voiceBatchHint')}</p>
              ) : null}
              {missing.length > 1 ? (
                <p className="mt-1 text-[11px] leading-relaxed text-[var(--err)]">{t('voiceTransform.voiceNoTextMany')}</p>
              ) : null}
              {/* 音色从哪来：样本（克隆）/ 一句描述（设计）/ Breeze 预设 */}
              <div className="mt-2">
                <div className="text-[11.5px] text-[var(--text-faint)]">{t('voiceTransform.voiceSource')}</div>
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {(['library', 'design', 'preset'] as const).map((one) => (
                    <button
                      key={one}
                      type="button"
                      disabled={busy}
                      onClick={() => setVoiceKind(one)}
                      className={`h-7 rounded-lg px-2.5 text-[12px] font-medium transition disabled:opacity-50 ${voiceKind === one ? 'bg-[var(--primary)] text-[var(--on-primary)]' : 'text-[var(--text-muted)] ring-1 ring-inset ring-[var(--border-strong)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]'}`}
                    >
                      {t(one === 'library' ? 'voiceTransform.voiceSourceLibrary' : one === 'design' ? 'voiceTransform.voiceSourceDesign' : 'voiceTransform.voiceSourcePreset')}
                    </button>
                  ))}
                </div>
              </div>
              {voiceKind === 'library' ? (
                <>
                  <label className="mt-2 block text-[11.5px] text-[var(--text-faint)]" htmlFor="voice-transform-pick">{t('voiceTransform.voicePick')}</label>
                  <select
                    id="voice-transform-pick"
                    value={voiceId}
                    disabled={busy || !voices.length}
                    onChange={(e) => setVoiceId(e.target.value)}
                    className="mt-1 h-8 w-full min-w-0 rounded-md border border-[var(--border)] bg-transparent px-2 text-[12.5px] text-[var(--text)] outline-none transition focus:border-[var(--primary)] disabled:opacity-50"
                  >
                    {voices.length
                      ? voices.map((v) => <option key={v.id} value={v.id}>{v.name}{v.seconds ? ` · ${num(v.seconds)}s` : ''}</option>)
                      : <option value="">{t('voiceTransform.voiceNone')}</option>}
                  </select>
                  <p className="mt-1 text-[11px] leading-relaxed text-[var(--text-faint)]">{t('voiceTransform.voicePickHint')}</p>
                </>
              ) : null}
              {voiceKind === 'design' ? (
                <>
                  <label className="mt-2 block text-[11.5px] text-[var(--text-faint)]" htmlFor="voice-transform-design">{t('voiceTransform.voiceDesignPick')}</label>
                  <select
                    id="voice-transform-design"
                    value={designId}
                    disabled={busy}
                    onChange={(e) => {
                      const id = e.target.value;
                      setDesignId(id);
                      const one = designs.find((d) => d.id === id);
                      /* 挑一条内置设计，就把它的描述摆进下面的框里（可以接着改） */
                      if (one) setInstruction(one.instruction ?? '');
                    }}
                    className="mt-1 h-8 w-full min-w-0 rounded-md border border-[var(--border)] bg-transparent px-2 text-[12.5px] text-[var(--text)] outline-none transition focus:border-[var(--primary)] disabled:opacity-50"
                  >
                    <option value="">{t('voiceTransform.voiceDesignOwn')}</option>
                    {designs.map((one) => <option key={one.id} value={one.id}>{one.name}</option>)}
                  </select>
                  <label className="mt-2 block text-[11.5px] text-[var(--text-faint)]" htmlFor="voice-transform-instruction">{t('voiceTransform.voiceDesignLabel')}</label>
                  <textarea
                    id="voice-transform-instruction"
                    value={instruction}
                    disabled={busy}
                    onChange={(e) => setInstruction(e.target.value)}
                    rows={3}
                    placeholder={t('voiceTransform.voiceDesignPlaceholder')}
                    className="mt-1 w-full resize-y rounded-md border border-[var(--border)] bg-transparent px-2 py-1.5 text-[12.5px] leading-relaxed text-[var(--text)] outline-none transition focus:border-[var(--primary)] disabled:opacity-50"
                  />
                  <p className="mt-1 text-[11px] leading-relaxed text-[var(--text-faint)]">{t('voiceTransform.voiceDesignHint')}</p>
                  <p className="mt-1 text-[11px] leading-relaxed text-[var(--accent)]">{t('voiceTransform.voiceNeedBreeze')}</p>
                </>
              ) : null}
              {voiceKind === 'preset' ? (
                <>
                  <label className="mt-2 block text-[11.5px] text-[var(--text-faint)]" htmlFor="voice-transform-preset">{t('voiceTransform.voicePresetPick')}</label>
                  <select
                    id="voice-transform-preset"
                    value={breezePresetId}
                    disabled={busy || !breezePresets.length}
                    onChange={(e) => setBreezePresetId(e.target.value)}
                    className="mt-1 h-8 w-full min-w-0 rounded-md border border-[var(--border)] bg-transparent px-2 text-[12.5px] text-[var(--text)] outline-none transition focus:border-[var(--primary)] disabled:opacity-50"
                  >
                    {breezePresets.length
                      ? breezePresets.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)
                      : <option value="">{t('voiceTransform.voicePresetNone')}</option>}
                  </select>
                  <p className="mt-1 text-[11px] leading-relaxed text-[var(--text-faint)]">{t('voiceTransform.voicePresetHint')}</p>
                  <p className="mt-1 text-[11px] leading-relaxed text-[var(--accent)]">{t('voiceTransform.voiceNeedBreeze')}</p>
                </>
              ) : null}
              {/* 谁来念：VoiceLab（Breeze TTS 2）在就用它，否则是本机装的那些引擎 */}
              {options?.cloneEngine ? (
                <p className="mt-1 text-[11px] leading-relaxed text-[var(--text-faint)]">
                  {t('voiceTransform.voiceEngine').replace('{name}', options.cloneEngine.name)}
                  {options.cloneEngine.license
                    ? ` · ${options.cloneEngine.licenseCode === 'non-commercial' ? t('voiceTransform.licenseNonCommercial') : options.cloneEngine.license}`
                    : ''}
                </p>
              ) : null}
              <div className="mt-2 flex gap-2">
                <div className="min-w-0 flex-1">
                  <label className="block text-[11.5px] text-[var(--text-faint)]" htmlFor="voice-transform-emotion">{t('voiceTransform.voiceEmotion')}</label>
                  <input id="voice-transform-emotion" value={emotion} disabled={busy} onChange={(e) => setEmotion(e.target.value)}
                    className="mt-1 h-8 w-full min-w-0 rounded-md border border-[var(--border)] bg-transparent px-2 text-[12.5px] text-[var(--text)] outline-none transition focus:border-[var(--primary)] disabled:opacity-50" />
                </div>
                <div className="w-[92px] shrink-0">
                  <label className="block text-[11.5px] text-[var(--text-faint)]" htmlFor="voice-transform-seed">{t('voiceTransform.voiceSeed')}</label>
                  <input id="voice-transform-seed" value={seed} inputMode="numeric" disabled={busy} onChange={(e) => setSeed(e.target.value)}
                    className="mt-1 h-8 w-full min-w-0 rounded-md border border-[var(--border)] bg-transparent px-2 text-[12.5px] text-[var(--text)] outline-none transition focus:border-[var(--primary)] disabled:opacity-50" />
                </div>
              </div>
              <p className="mt-1 text-[11px] leading-relaxed text-[var(--text-faint)]">
                {/* Breeze 同一个种子出来的是同一段长度，波形不一定一样（实测过：字节数一样、波形不同） */}
                {options?.cloneEngine?.id === 'breeze_tts_2'
                  ? t('voiceTransform.voiceSeedBreeze')
                  : t('voiceTransform.voiceSeedHint')}
              </p>
              {/* Breeze 的语气是一句自然语言的指令，不是 IndexTTS 的情感向量 */}
              {options?.cloneEngine?.id === 'breeze_tts_2' ? (
                <p className="mt-1 text-[11px] leading-relaxed text-[var(--text-faint)]">{t('voiceTransform.voiceEmotionBreeze')}</p>
              ) : null}
              {/* 换音色是重新念一遍：原来的语气不会保留 */}
              <p className="mt-1 text-[11px] leading-relaxed text-[var(--accent)]">{t('voiceTransform.voiceRerecord')}</p>
              <p className="mt-1 text-[11px] leading-relaxed text-[var(--text-faint)]">{t('voiceTransform.voiceWarn')}</p>
            </div>
          ) : null}

          {ability === 'isolate' && !modelReady ? (
            <p role="alert" className="mt-2 whitespace-pre-line break-words text-[11.5px] leading-relaxed text-[var(--err)]">
              {t('voiceTransform.modelMissing')}
            </p>
          ) : null}

          {phase === 'running' || phase === 'placing' ? (
            <div className="mt-3">
              <div className="flex items-center justify-between text-[12px] text-[var(--text-muted)]">
                <span>{phase === 'placing' ? t('voiceTransform.placing') : (task?.message ?? t('voiceTransform.running'))}</span>
                <span className="tabular-nums">{pct}%</span>
              </div>
              <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-[var(--border)]">
                <div className="h-full rounded-full bg-[var(--primary)] transition-[width] duration-300" style={{ width: `${Math.max(4, pct)}%` }} />
              </div>
            </div>
          ) : null}

          {/* 结果：原多少秒 → 新多少秒，可以试听 */}
          {made && made.results.length ? (
            <div className="mt-3">
              <div className="text-[11.5px] text-[var(--text-faint)]">{t('voiceTransform.results')}</div>
              <ul className="mt-1.5 flex flex-col gap-1.5">
                {made.results.map((one, i) => {
                  const target = targets[i];
                  const was = target ? Math.max(0, (target.endMs - target.startMs) / 1000) : 0;
                  if (one.kind === 'gain') {
                    return (
                      <li key={i} className="rounded-md border border-[var(--border)] px-2 py-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="min-w-0 truncate text-[12px] text-[var(--text)]">{target ? nameOf(target) : ''}</span>
                        </div>
                        <p className="mt-0.5 text-[11.5px] tabular-nums text-[var(--text-muted)]">
                          {t('voiceTransform.gainResult')
                            .replace('{n}', `${one.gainDb > 0 ? '+' : '−'}${Math.abs(one.gainDb).toFixed(1)}`)
                            .replace('{m}', num(one.rmsDb))
                            .replace('{k}', num(one.targetDb))}
                        </p>
                      </li>
                    );
                  }
                  const rel = one.rel;
                  const on = preview.playing === rel;
                  return (
                    <li key={i} className="rounded-md border border-[var(--border)] px-2 py-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="min-w-0 truncate text-[12px] text-[var(--text)]">{target ? nameOf(target) : rel}</span>
                        <span className="shrink-0 tabular-nums text-[11.5px] text-[var(--text-muted)]">
                          {t('voiceTransform.lengthChanged').replace('{n}', num(was)).replace('{m}', num(one.duration))}
                        </span>
                      </div>
                      <div className="mt-1 flex items-center gap-2">
                        <CardButton disabled={!folder} onClick={() => preview.toggle(rel, previewUrl(rel, made.at), one.duration * 1000)}>
                          {on ? <Square size={11} fill="currentColor" /> : <Play size={11} fill="currentColor" />}
                          {on ? t('voiceTransform.previewStop') : t('voiceTransform.preview')}
                        </CardButton>
                        {!folder ? <span className="text-[11px] leading-relaxed text-[var(--text-faint)]">{t('voiceTransform.previewNoFile')}</span> : null}
                      </div>
                      {preview.error ? <p className="mt-1 text-[11px] leading-relaxed text-[var(--err)]">{t('voiceTransform.previewFail')}</p> : null}
                    </li>
                  );
                })}
              </ul>
            </div>
          ) : null}

          {phase === 'cancelled' ? <p className="mt-2 text-[11.5px] text-[var(--text-muted)]">{t('voiceTransform.cancelled')}</p> : null}
          {problem ? <p role="alert" className="mt-1.5 whitespace-pre-line break-words text-[11.5px] leading-relaxed text-[var(--err)]">{problem}</p> : null}

          <CardActions>
            {phase === 'running' ? (
              <CardButton weight="quiet" onClick={() => void cancel()}>{t('voiceTransform.cancel')}</CardButton>
            ) : (
              <CardButton weight="quiet" onClick={onClose} disabled={busy}>{t('voiceTransform.close')}</CardButton>
            )}
            {made ? (
              <CardButton weight="primary" disabled={busy} onClick={() => void apply()}>
                {t('voiceTransform.apply')}
              </CardButton>
            ) : phase === 'running' || phase === 'placing' ? null : (
              <CardButton weight="primary" disabled={busy || !ready} onClick={() => void start()}>
                {phase === 'starting' ? <Loader2 size={13} className="animate-spin" /> : null}
                {t(phase === 'starting' ? 'voiceTransform.starting' : 'voiceTransform.start')}
              </CardButton>
            )}
          </CardActions>
        </Card>
      </div>
    </div>,
    document.body,
  );
}
