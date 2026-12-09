/**
 * What the SeedAudio generation panel is showing and what it remembers (SPEC §13.2).
 *
 * Each mode keeps its own form: switching from 音频生成 to 文本朗读 and back leaves the sound prompt exactly as it
 * was (SPEC §7: 各模式参数独立缓存). The panel also remembers the last mode and model used, so opening it again
 * starts where the person left off — unless a clip was double-clicked, in which case that clip's `origin` fills the
 * form instead (SPEC §1.6).
 *
 * The iron rule of the two levels: while the panel is open the toolbar is not shown, and when the panel closes the
 * toolbar comes back for the clip that is still selected (SPEC §0).
 */
import { create } from 'zustand';
import { AUDIO_GEN_MODES, type AudioGenMode, type AudioOrigin } from './audio-node-meta.ts';
import { useAudioNodeToolbar } from './audio-toolbar-store.ts';
import type { AudioTask } from './audio-task-queue.ts';
import type { DubSegment } from './seed-audio-api.ts';

/** 声音生成: an effect, an ambience, an event. */
export interface GenerateForm {
  prompt: string;
  negativePrompt: string;
  /** Seconds, 0.5–22. */
  duration: number;
  /** 清晰度 / 降噪 preset. */
  clarity: 'standard' | 'clean' | 'raw';
  /** Whether the ends are made to join, so it can loop. */
  loop: boolean;
}

/** 文本朗读. */
export interface TtsForm {
  text: string;
  voiceId: string;
  /** 0.5–2.0 */
  speed: number;
  pitch: number;
  pauseStrength: number;
  /** Write a caption track from the sound's own timings. */
  autoCaptions: boolean;
}

/** 视频配音. */
export interface DubForm {
  /** 读取当前选中片段 or 整条轨道. */
  source: 'selection' | 'track';
  segmentation: 'subtitle' | 'punctuation' | 'manual';
  segments: DubSegment[];
  voiceId: string;
  /** 智能对齐: stretch each piece to its subtitle's length. */
  align: boolean;
  /** What happens to the video's own sound. */
  original: 'keep' | 'mute' | 'duck';
}

/** 音乐生成. */
export interface MusicForm {
  genre: string;
  mood: string;
  /** 40–200 */
  bpm: number;
  key: string;
  /** Seconds, 5–180. */
  duration: number;
  withDrums: boolean;
  withVocals: boolean;
  /** intro / verse / chorus … */
  structure: string[];
  /** 智能混音: duck under the narration when it is used as BGM. */
  autoMix: boolean;
}

/** The switches of the right-hand column, shared by the modes that have them (SPEC §9.1). */
export interface SmartForm {
  /** 提示词润色 */
  polish: boolean;
  /** 智能降噪 */
  denoise: boolean;
  /** 参考音频: a path in the project, or null. */
  referenceAudio: string | null;
  /** 保存到素材库 after it lands. */
  saveToLibrary: boolean;
}

/** Where a finished sound goes (SPEC §9.3). */
export type InsertMode = 'playhead' | 'replace' | 'newTrack';

export interface SeedAudioForms {
  generate: GenerateForm;
  tts: TtsForm;
  dub: DubForm;
  music: MusicForm;
}

export type ModeForm = SeedAudioForms[AudioGenMode];

export function emptyForms(): SeedAudioForms {
  return {
    generate: { prompt: '', negativePrompt: '', duration: 5, clarity: 'standard', loop: false },
    tts: { text: '', voiceId: '', speed: 1, pitch: 0, pauseStrength: 1, autoCaptions: false },
    dub: { source: 'selection', segmentation: 'subtitle', segments: [], voiceId: '', align: true, original: 'keep' },
    music: { genre: '', mood: '', bpm: 120, key: '', duration: 30, withDrums: true, withVocals: false, structure: [], autoMix: true },
  };
}

/** A mode's form with the panel's shared parts, which is what a request is built from. */
export interface SeedAudioPanelState {
  open: boolean;
  activeMode: AudioGenMode;
  selectedModelId: string;
  /** One form per mode; switching modes never throws a form away. */
  forms: SeedAudioForms;
  smart: SmartForm;
  insertMode: InsertMode;
  sampleRate: 44100 | 48000;
  /** 试听提示效果: a cheap check before the real run. */
  previewPrompt: boolean;
  /** 本地推理: local weights instead of the service. */
  localInference: boolean;
  /**
   * Which interface a run goes to: the app's own generation channel (`openfilm get <verb>` with a connected
   * provider), or the spec's `/v1/audio/*` contract. The second has no server in this repository, so it refuses.
   */
  channel: 'app' | 'spec';
  tasks: AudioTask[];
  /**
   * The service's reachability, for the dot at the bottom. `unknown` is what it starts as and what it stays when
   * nothing has asked yet: a dot that has not been told anything must not show a colour that means "fine".
   */
  apiStatus: 'unknown' | 'ok' | 'degraded' | 'down';
  /** Which clip the panel was opened from, so a result can replace it. */
  sourceClipId: string | null;

  openPanel(origin?: AudioOrigin | null, clipId?: string | null): void;
  closePanel(): void;
  setMode(mode: AudioGenMode): void;
  setModel(modelId: string): void;
  setForm<M extends AudioGenMode>(mode: M, patch: Partial<SeedAudioForms[M]>): void;
  setSmart(patch: Partial<SmartForm>): void;
  setInsertMode(mode: InsertMode): void;
  setSampleRate(rate: 44100 | 48000): void;
  setPreviewPrompt(on: boolean): void;
  setLocalInference(on: boolean): void;
  setChannel(channel: 'app' | 'spec'): void;
  setTasks(tasks: AudioTask[]): void;
  setApiStatus(status: 'unknown' | 'ok' | 'degraded' | 'down'): void;
  reset(): void;
}

const initial = {
  open: false,
  activeMode: 'generate' as AudioGenMode,
  selectedModelId: 'seedaudio-1.5',
  forms: emptyForms(),
  smart: { polish: false, denoise: false, referenceAudio: null, saveToLibrary: false } as SmartForm,
  insertMode: 'playhead' as InsertMode,
  sampleRate: 44100 as 44100 | 48000,
  previewPrompt: false,
  localInference: false,
  channel: 'app' as const,
  tasks: [] as AudioTask[],
  apiStatus: 'unknown' as const,
  sourceClipId: null as string | null,
};

/** A clip's own generation record, laid over the form of the mode it was made with (SPEC §15.10). */
export function applyOrigin(forms: SeedAudioForms, origin: AudioOrigin): SeedAudioForms {
  const next = { ...forms };
  const params = (origin.params ?? {}) as Record<string, unknown>;
  if (origin.mode === 'generate') {
    next.generate = {
      ...forms.generate,
      prompt: origin.prompt ?? (typeof params.prompt === 'string' ? params.prompt : forms.generate.prompt),
      negativePrompt: typeof params.negativePrompt === 'string' ? params.negativePrompt : forms.generate.negativePrompt,
      duration: typeof params.duration === 'number' ? params.duration : forms.generate.duration,
      loop: typeof params.loop === 'boolean' ? params.loop : forms.generate.loop,
      clarity: params.clarity === 'clean' || params.clarity === 'raw' || params.clarity === 'standard'
        ? params.clarity : forms.generate.clarity,
    };
  } else if (origin.mode === 'tts') {
    next.tts = {
      ...forms.tts,
      text: origin.prompt ?? (typeof params.text === 'string' ? params.text : forms.tts.text),
      voiceId: origin.voiceId ?? (typeof params.voiceId === 'string' ? params.voiceId : forms.tts.voiceId),
      speed: typeof params.speed === 'number' ? params.speed : forms.tts.speed,
      pitch: typeof params.pitch === 'number' ? params.pitch : forms.tts.pitch,
      pauseStrength: typeof params.pauseStrength === 'number' ? params.pauseStrength : forms.tts.pauseStrength,
      autoCaptions: typeof params.autoCaptions === 'boolean' ? params.autoCaptions : forms.tts.autoCaptions,
    };
  } else if (origin.mode === 'dub') {
    next.dub = {
      ...forms.dub,
      voiceId: origin.voiceId ?? (typeof params.voiceId === 'string' ? params.voiceId : forms.dub.voiceId),
      align: typeof params.align === 'boolean' ? params.align : forms.dub.align,
      segments: Array.isArray(params.segments) ? params.segments as DubSegment[] : forms.dub.segments,
      source: params.source === 'track' || params.source === 'selection' ? params.source : forms.dub.source,
      segmentation: params.segmentation === 'punctuation' || params.segmentation === 'manual' || params.segmentation === 'subtitle'
        ? params.segmentation : forms.dub.segmentation,
      original: params.original === 'mute' || params.original === 'duck' || params.original === 'keep'
        ? params.original : forms.dub.original,
    };
  } else {
    next.music = {
      ...forms.music,
      genre: typeof params.genre === 'string' ? params.genre : forms.music.genre,
      mood: typeof params.mood === 'string' ? params.mood : forms.music.mood,
      bpm: typeof params.bpm === 'number' ? params.bpm : forms.music.bpm,
      key: typeof params.key === 'string' ? params.key : forms.music.key,
      duration: typeof params.duration === 'number' ? params.duration : forms.music.duration,
      withDrums: typeof params.withDrums === 'boolean' ? params.withDrums : forms.music.withDrums,
      withVocals: typeof params.withVocals === 'boolean' ? params.withVocals : forms.music.withVocals,
      structure: Array.isArray(params.structure) ? params.structure as string[] : forms.music.structure,
      autoMix: typeof params.autoMix === 'boolean' ? params.autoMix : forms.music.autoMix,
    };
  }
  return next;
}

export const useSeedAudioPanel = create<SeedAudioPanelState>((set, get) => ({
  ...initial,

  openPanel: (origin, clipId) => {
    const state = get();
    set({
      open: true,
      sourceClipId: clipId ?? null,
      /* a clip that was made by the panel fills it back in; nothing else changes what the person last had */
      ...(origin ? { activeMode: origin.mode, selectedModelId: origin.model || state.selectedModelId, forms: applyOrigin(state.forms, origin) } : {}),
    });
    /* the two levels never show at once */
    useAudioNodeToolbar.getState().setVisible(false);
  },

  closePanel: () => {
    if (!get().open) return;
    set({ open: false });
    /* the clip that was selected is still selected: its toolbar comes back */
    const toolbar = useAudioNodeToolbar.getState();
    if (toolbar.selectedIds.length) toolbar.setVisible(true);
  },

  setMode: (mode) => {
    if (get().activeMode === mode) return;
    set({ activeMode: mode });
  },

  setModel: (modelId) => set({ selectedModelId: modelId }),

  setForm: (mode, patch) => set((state) => ({
    forms: { ...state.forms, [mode]: { ...state.forms[mode], ...patch } },
  })),

  setSmart: (patch) => set((state) => ({ smart: { ...state.smart, ...patch } })),
  setInsertMode: (mode) => set({ insertMode: mode }),
  setSampleRate: (rate) => set({ sampleRate: rate }),
  setPreviewPrompt: (on) => set({ previewPrompt: on }),
  setLocalInference: (on) => set({ localInference: on }),
  setChannel: (channel) => set({ channel }),
  setTasks: (tasks) => set({ tasks }),
  setApiStatus: (status) => set({ apiStatus: status }),

  reset: () => set({ ...initial, forms: emptyForms() }),
}));

/** The panel's state read without React. */
export const seedAudioPanel = useSeedAudioPanel;

/** Every mode has a form: a guard the panel relies on before it shows a mode's fields. */
export function hasEveryModeForm(forms: SeedAudioForms): boolean {
  return AUDIO_GEN_MODES.every((mode) => Boolean(forms[mode]));
}
