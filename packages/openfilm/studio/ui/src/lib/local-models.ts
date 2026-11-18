/**
 * The models that run on this computer, as Settings → Services → Local services shows them
 * (studio/server/local-models.mjs): each installed or not, an installed one on or off, and one coming with how much of
 * it is here.
 */
import React from 'react';

/** What a local model is for, wherever they are grouped. */
export type LocalKind = 'asr' | 'cutout' | 'music' | 'sfx' | 'tts' | 'clon';
export const LOCAL_KINDS: LocalKind[] = ['asr', 'cutout', 'music', 'sfx', 'tts', 'clon'];

export interface LocalModel {
  id: string;
  kind: LocalKind;
  name: string;
  /** who made it, and where they publish it */
  by: string;
  site: string;
  license: string;
  /** its files, and about how much memory it takes while it runs */
  bytes: number;
  memoryMb: number;
  /** ready: downloaded from the release library and checked, or its weights already found on this computer */
  installed: boolean;
  on: boolean;
  /** found on this computer rather than downloaded from the release library (nothing to install, and nothing to remove) */
  external?: boolean;
  /** part of this checkout (a source checkout's): it cannot be removed */
  builtIn: boolean;
  /** coming: how much of it is here */
  installing?: { bytes: number };
  /** its last download failed (offline, or a file that did not check): Install tries again */
  failed?: boolean;
}

async function call(path: string, method = 'GET', body?: unknown): Promise<LocalModel[]> {
  const res = await fetch(`/api/local-models${path}`, {
    method, cache: 'no-store',
    ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
  });
  const data = await res.json().catch(() => ({})) as { models?: LocalModel[]; error?: string };
  if (!res.ok || !data.models) throw new Error(data.error ?? `HTTP ${res.status}`);
  return data.models;
}

/** The models, kept current (asked again every second while one is coming), and what can be done with each. */
export function useLocalModels() {
  const [models, setModels] = React.useState<LocalModel[] | null>(null);
  const [problem, setProblem] = React.useState<string | null>(null);
  React.useEffect(() => { void call('').then(setModels, (e: Error) => setProblem(e.message)); }, []);
  const coming = models?.some((m) => m.installing) ?? false;
  React.useEffect(() => {
    if (!coming) return;
    const timer = window.setInterval(() => { void call('').then(setModels, () => {}); }, 1000);
    return () => window.clearInterval(timer);
  }, [coming]);
  const run = (job: Promise<LocalModel[]>) => job.then((next) => { setModels(next); setProblem(null); }, (e: Error) => setProblem(e.message));
  return {
    models,
    problem,
    install: (id: string) => run(call(`/${encodeURIComponent(id)}/install`, 'POST')),
    turn: (id: string, on: boolean) => run(call(`/${encodeURIComponent(id)}`, 'PUT', { on })),
    remove: (id: string) => run(call(`/${encodeURIComponent(id)}`, 'DELETE')),
  };
}

export type LocalModelsHook = ReturnType<typeof useLocalModels>;

/** A model the scan found in one of the roots (Settings → Services → Model folder): its id carries the file's
    absolute path (`scan:` + it, URL-encoded), so a generate call can name the file directly. */
export interface ScanModel {
  id: string;
  kind: 'music' | 'sfx';
  family: string;
  name: string;
  folder: string;
  rel: string;
  bytes: number;
}

/** What GET /api/local-models/folders answers: the roots and the models they hold, and which one is chosen. */
export interface ModelFolders {
  root: string;
  folders: string[];
  models: ScanModel[];
  selected: string | null;
  /** the model chosen last time is gone (its folder removed or the file moved): the server fell back to the default */
  selectedLost?: boolean;
  rootExists: boolean;
}

/** The scan roots and their models, asked once and again by `refresh`; `problem` says why an answer could not be read. */
export function useLocalModelFolders() {
  const [data, setData] = React.useState<ModelFolders | null>(null);
  const [problem, setProblem] = React.useState<string | null>(null);
  const refresh = React.useCallback(() => {
    void fetch('/api/local-models/folders', { cache: 'no-store' })
      .then(async (res) => {
        const body = await res.json().catch(() => ({})) as ModelFolders & { error?: string };
        if (!res.ok) throw new Error(body.error ?? `HTTP ${res.status}`);
        setData(body);
        setProblem(null);
      }, (e: Error) => setProblem(e.message));
  }, []);
  React.useEffect(() => { refresh(); }, [refresh]);
  return { data, problem, refresh };
}

/**
 * The model each kind falls back to while the server's list has not been read (or has none): the one this kind is
 * made with, so the panel can say which model it means before the server has answered.
 */
export const ALONE_MODEL: Partial<Record<LocalKind, { id: string; name: string }>> = {
  music: { id: 'ace-step-1.5-turbo', name: 'ACE-Step 1.5 Turbo' },
  sfx: { id: 'stable-audio-3-small-sfx', name: 'Stable Audio 3 Small' },
  cutout: { id: 'birefnet-lite', name: 'BiRefNet Lite' },
  /* the voice engines are not in the models' list: they are asked of the server on their own (useVoiceEngines) */
  tts: { id: 'indextts2', name: 'IndexTTS 2' },
  clon: { id: 'indextts2', name: 'IndexTTS 2' },
};

/** Where a kind's model stands: ready, coming, not there, or not to be used (and why). */
export type LocalStatus = 'ready' | 'installing' | 'missing' | 'unavailable' | 'unknown';

/**
 * Why a model is not to be used: a kind of reason, so it can be said in the person's language. The last two are a voice
 * engine's own (it is not a weight file that can be downloaded but an engine that has to be on this computer).
 */
export type LocalReason = 'none' | 'notListed' | 'noWeights' | 'failed' | 'off' | 'notRead' | 'engineMissing' | 'runtimeMissing';

export interface LocalStatusView {
  status: LocalStatus;
  /** the model it is about (the one the server lists, else the one this kind is made with) */
  id: string;
  name: string;
  reason?: LocalReason;
  /** how far it is coming, 0..1 */
  progress?: number;
}

/**
 * Where the model of a kind stands, as the server says of it: on (ready), coming (how far), not installed, or not to
 * be used (its weights are not on this computer, its last download failed, it is turned off, or the server has not
 * said of one). The list not read yet is its own case: nothing is claimed before the server has answered.
 */
export function localStatusOf(models: LocalModel[] | null, kind: LocalKind): LocalStatusView {
  const alone = ALONE_MODEL[kind];
  if (!models) return { status: 'unknown', id: alone?.id ?? '', name: alone?.name ?? '', reason: 'notRead' };
  const found = models.filter((m) => m.kind === kind);
  if (!found.length) {
    /* the server has no model of this kind: the one it is made with is said, and it is not there */
    return alone
      ? { status: 'missing', id: alone.id, name: alone.name, reason: 'none' }
      : { status: 'unavailable', id: '', name: '', reason: 'notListed' };
  }
  const model = found[0];
  const at = { id: model.id, name: model.name };
  if (model.installing) return { ...at, status: 'installing', progress: Math.min(1, model.installing.bytes / model.bytes) };
  if (!model.installed) {
    return model.external
      ? { ...at, status: 'unavailable', reason: 'noWeights' }
      : { ...at, status: 'missing', reason: model.failed ? 'failed' : 'none' };
  }
  if (!model.on) return { ...at, status: 'missing', reason: 'off' };
  return { ...at, status: 'ready' };
}

/** A size as people read it: 139 MB, 1.2 GB. */
export function sizeText(bytes: number) {
  return bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : `${Math.max(1, Math.round(bytes / 1e6))} MB`;
}

/**
 * One of the engines that speak and clone voices here (studio/server/local-models.mjs `GET /api/local-models/voices`,
 * from src/local-engines.mjs): what it is called, the kinds it answers to, and whether it can run now.
 */
export interface VoiceEngine {
  id: string;
  name: string;
  engine: string;
  kinds: string[];
  available: boolean;
  /** why it cannot run here, as a code: `weights-missing`, `engine-missing`, `runtime-missing` */
  code?: string;
  /** the same, in a sentence (the server's own words, in Chinese) */
  reason?: string;
}

/**
 * The voice engines, asked of the server on their own: they are not the library's models (nothing to download here),
 * so they are not in the models' list. They come and go with what is installed on this computer, so they are asked
 * again each time the workbench is opened.
 */
export function useVoiceEngines(): VoiceEngine[] | null {
  const [engines, setEngines] = React.useState<VoiceEngine[] | null>(null);
  React.useEffect(() => {
    void (async () => {
      try {
        const res = await fetch('/api/local-models/voices', { cache: 'no-store' });
        const body = await res.json().catch(() => null) as { models?: VoiceEngine[] } | null;
        setEngines(body?.models ?? []);
      } catch {
        setEngines([]);
      }
    })();
  }, []);
  return engines;
}

/** The server's code for why a voice engine cannot run, as a kind of reason the interface has words for. */
function voiceReason(code: string | undefined): LocalReason {
  if (code === 'engine-missing') return 'engineMissing';
  if (code === 'runtime-missing') return 'runtimeMissing';
  return 'noWeights';
}

/**
 * Where the engine of a voice kind stands: ready when one can run here, unavailable with the reason the server gave when
 * none can, and not known yet before the server has answered.
 */
export function voiceStatusOf(engines: VoiceEngine[] | null, kind: 'tts' | 'clon'): LocalStatusView {
  const alone = ALONE_MODEL[kind];
  if (!engines) return { status: 'unknown', id: alone?.id ?? '', name: alone?.name ?? '', reason: 'notRead' };
  const found = engines.filter((e) => e.kinds.includes(kind));
  if (!found.length) return { status: 'unavailable', id: alone?.id ?? '', name: alone?.name ?? '', reason: 'notListed' };
  const can = found.find((e) => e.available);
  if (can) return { status: 'ready', id: can.id, name: can.name };
  const first = found[0]!;
  return { status: 'unavailable', id: first.id, name: first.name, reason: voiceReason(first.code) };
}
