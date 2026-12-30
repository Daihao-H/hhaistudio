/**
 * The project's canvas as kept (`.film/canvas.json`, studio/server/canvas.mjs): notes, the project's files and what is
 * being made laid out on a board, in groups or not, and edges between them; what an undo goes back to, what a copy
 * makes, and what a node that makes something asks `get` for. The board itself is components/canvas.
 */
import { MUSIC_DURATION_DEFAULT, MUSIC_DURATION_MAX, MUSIC_DURATION_MIN } from './audio-node/music-duration.ts';
import { presetOf } from './canvas-presets.ts';

export interface CanvasNode {
  id: string;
  x: number;
  y: number;
  /** its card's size on the board, once sized (a file's follows its picture until resized) */
  w?: number;
  h?: number;
  /** the card's saved stacking layer */
  z?: number;
  /** a note: what it says */
  text?: string;
  /** a file of the project, project-relative */
  path?: string;
  /** a custom display title for a file or making node */
  title?: string;
  /** a group: its name (and its color, one of GROUP_COLORS) */
  group?: string;
  color?: GroupColor;
  /** the group it is in (its x, y then from the group's corner) */
  parent?: string;
  /** a cut: what is wired into it, in its order, goes onto the timeline */
  cut?: true;
  /** who put it here, when not the person: an agent, in which of its conversations */
  by?: { agent: string; session?: string };
  /**
   * a node that makes something (MAKE_KINDS) with the person's services: what it is asked (`prompt`, and the words and
   * pictures wired into it), by which service and model (none: the person's choice in Settings) and its options; what
   * it made is `versions` (files in assets/, oldest first), the one shown its `path`
   */
  make?: MakeKind;
  /**
   * a node that runs one job the AI page used to hold (a picture or a clip upscaled, a picture turned into a 3D model):
   * it is not asked in words, it takes what is wired into it and asks its own endpoint; `toolOpts` is how it is set
   */
  tool?: ToolKind;
  toolOpts?: ToolOptions;
  /** what a modelling node made or a local GLB brought in: a task plus file, or a path under assets/3d (its URL is `api.model3dAssetUrl`) */
  asset?: { taskId?: string; file?: string; path?: string; kind?: 'glb' | 'fbx' };
  prompt?: string;
  via?: string;
  model?: string;
  opts?: MakeOptions;
  /** a way to ask for a picture that came with the canvas (lib/canvas-presets), its words put before the node's */
  preset?: string;
  versions?: string[];
  /** what it was asked when it last made one (inputsKey): when that is not what it would be asked now, it is stale */
  made?: string;
}

/**
 * What a node can make, as `get` names it. `seed-audio` is Doubao's speech workbench: its own request (words, dubbing,
 * a video dubbed into another language — lib/seed-audio), drawn by the same panel the AI page opens.
 */
export const MAKE_KINDS = ['image', 'video', 'sfx', 'music', 'tts', 'seed-audio'] as const;
export type MakeKind = typeof MAKE_KINDS[number];
/** 扩图（outpaint）能往哪边长：面板给左/右/上/下/四周，另两个是给契约留的写法 */
export const EXPAND_SIDES = ['left', 'right', 'top', 'bottom', 'horizontal', 'vertical', 'all'] as const;

/**
 * What a tool node does (the two jobs the AI page had and the canvas now holds): `upscale` takes the picture or the
 * clip wired into it and makes it twice or four times as big; `model3d` takes a picture and makes a mesh of it;
 * `blood` renders one of the precompiled path-traced films (Bloodshot, studio/server/bloodshot.mjs) — a clip of its own,
 * so nothing is wired into it.
 * None is asked in words, and none goes through `openfilm get`: each asks its own endpoint.
 */
export const TOOL_KINDS = ['upscale', 'model3d', 'blood'] as const;
export type ToolKind = typeof TOOL_KINDS[number];
/** What each tool node takes from what is wired into it. */
export const TOOL_TAKES: Record<ToolKind, readonly ('image' | 'video')[]> = { upscale: ['image', 'video'], model3d: ['image'], blood: [] };
/** A tool node's card, as it is drawn until resized (as wide as a note's). */
export const TOOL_W = 350;

/** How a tool node is set: the upscaler's engine and factor, the modeller's faces, texture and rig, the film's template,
    quality and parameters. */
export interface ToolOptions {
  /** the upscaler: Kandinsky SR 2.0 or RelayVSR, and twice or four times */
  engine?: 'kandinsky' | 'relayvsr';
  scale?: 2 | 4;
  /** the modeller: face budget (one of MESH_FACES), texture map resolution (one of MESH_TEXTURES; old boards kept a boolean switch), and rig */
  faces?: number;
  texture?: number | boolean;
  rig?: 'none' | 'human';
  /** the film: which precompiled film (a `.exe` the runtime ships; `celadon` when none), how hard it is traced, and its
      own parameters by name (what `--params` says it takes, sent as `--set NAME=VALUE`) */
  film?: string;
  quality?: BloodQuality;
  params?: Record<string, number>;
}

/** How hard a film is traced: a draft to see the shape, a preview to judge it, the final for the cut. */
export const BLOOD_QUALITIES = ['draft', 'preview', 'final'] as const;
export type BloodQuality = typeof BLOOD_QUALITIES[number];
export const DEFAULT_BLOOD_FILM = 'celadon';
export const DEFAULT_BLOOD_QUALITY: BloodQuality = 'preview';

/**
 * How big each quality renders: a draft is 720p and cheap to throw away, a preview and the final are 1080p (the
 * tracing cost is what quality changes, the frame size is what the cut needs).
 */
export const BLOOD_SIZE: Record<BloodQuality, { size: string; fps: number }> = {
  draft: { size: '1280x720', fps: 24 },
  preview: { size: '1920x1080', fps: 30 },
  final: { size: '1920x1080', fps: 30 },
};

export function bloodFilmOf(opts: ToolOptions | undefined): string {
  const film = opts?.film;
  return film && /^[\w.-]{1,60}$/.test(film) ? film : DEFAULT_BLOOD_FILM;
}

export function bloodQualityOf(opts: ToolOptions | undefined): BloodQuality {
  return BLOOD_QUALITIES.includes(opts?.quality as BloodQuality) ? opts!.quality as BloodQuality : DEFAULT_BLOOD_QUALITY;
}

/** A film's parameters to send: only numbers, only names a film could have. */
export function bloodParamsOf(opts: ToolOptions | undefined): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [key, value] of Object.entries(opts?.params ?? {})) {
    if (/^[A-Za-z_]\w{0,40}$/.test(key) && num(value)) out[key] = value;
    if (Object.keys(out).length >= 32) break;
  }
  return out;
}

/* What the 3D engine's workflow accepts (server/model3d.mjs FACES and TEXTURES) */
export const MESH_FACES: readonly number[] = [100000, 300000, 700000];
export const MESH_TEXTURES: readonly number[] = [1024, 2048, 4096];
export const DEFAULT_MESH_FACES = 100000;
export const DEFAULT_MESH_TEXTURE = 1024;

export function meshFacesOf(opts: ToolOptions | undefined): number {
  const faces = opts?.faces;
  return typeof faces === 'number' && MESH_FACES.includes(faces) ? faces : DEFAULT_MESH_FACES;
}

/** Legacy boolean `texture` (both on and off) means the standard 1024 texture map; baking cannot be switched off safely. */
export function meshTextureOf(opts: ToolOptions | undefined): number {
  const texture = opts?.texture;
  return typeof texture === 'number' && MESH_TEXTURES.includes(texture) ? texture : DEFAULT_MESH_TEXTURE;
}

export function meshParamsOf(opts: ToolOptions | undefined): { faces: number; texture: number; removeBg: boolean } {
  return { faces: meshFacesOf(opts), texture: meshTextureOf(opts), removeBg: true };
}
/**
 * a picture's shape and quality, a clip's length or a sound's, and whether the pictures wired into a video are its first
 * and last frames
 */
export interface MakeOptions {
  ratio?: string; sec?: number; frames?: boolean; quality?: string; mode?: VideoMode;
  /** a picture's size (1k, 2k, 4k) or a clip's resolution (720p…); a picture with no background; how many are made at once */
  size?: string; transparent?: boolean; count?: number;
  /** a picture made as a GIF (its frames and each one's length) or an SVG; one redrawn from the first picture wired in,
      where a mask (a PNG, clear where it is redrawn) or a markup (changes drawn on a clear PNG) says */
  format?: 'gif' | 'svg'; gifFrames?: number; frameMs?: number; mask?: string; markup?: string;
  /** 图生图的改动幅度（0.05–0.95）：越低越贴近参考图（适合换背景、调细节），越高越按提示词重画整个画面 */
  strength?: number;
  /** 多图参考时「多听参考图」的强度（0.5–2）：1 为训练值，越高越贴近参考图（装了 edit LoRA 才生效） */
  refStrength?: number;
  /** 扩图（outpaint）：往哪边长、长多少（按那一边的百分比）、原图多大（`WxH`，画布按素材真实尺寸记下来）。
      只在接了一张图时成立；扩出去的部分由模型补画，服务端把它夹回 1024 上限。 */
  expand?: 'left' | 'right' | 'top' | 'bottom' | 'horizontal' | 'vertical' | 'all';
  expandPct?: number; expandBase?: string;
  /** a voice-over's voice, its id at its service (`openfilm get tts --voice`) */
  voice?: string;
  /** 本地视频的加速器档位（spec.accels 里的一个）；不选就是用模型自己的默认配方 */
  accel?: string;
  /** 加速 LoRA 的强度（0.5–1.3，1 为训练值）；只有带 LoRA 的加速器才用得上 */
  loraStrength?: number;
  /** Ideogram 的两个开关（spec.magic / spec.snapback）：Magic Prompt 改写提示词，Snapback 只贴回改动的像素 */
  magic?: boolean; snapback?: boolean;
  /** 种子（0–2147483647 的整数）：同一个种子 + 同一条提示词，本机引擎给同一份（命中缓存，几十毫秒）；
      缓存没命中时**不承诺字节一致**。留空就是每次随机。
      只有服务端那几类收它（SEED_KINDS）；配音的契约里没有这一项。 */
  seed?: number;
}

/** 服务端的契约里收「种子」的那几类（studio/server/get.mjs 的 VERBS 选项）：别的类传了会被参数检查挡下。
    出图 / 音效 / 音乐 / 视频都收（视频的 --seed 已由服务端声明并透传给引擎），配音不收。
    Seed Audio 有它自己的请求（lib/seed-audio 的 seedAudioArgs），契约里没有 --seed，也不在这里。 */
export const SEED_KINDS = ['image', 'sfx', 'music', 'video'] as const;

/** how many a node makes at once */
export const MAKE_COUNTS = [1, 2, 4] as const;
/** a GIF's frames and each frame's length, unless asked otherwise (`openfilm get image --format gif`) */
export const GIF_FRAMES = 9;
export const GIF_FRAME_MS = 200;

/**
 * How a clip is made from what is wired in: from the words alone; from everything wired in as references (pictures,
 * a clip, a voice: `omni`); from a picture as its first frame; between a first and a last frame; from pictures as
 * references.
 */
export const VIDEO_MODES = ['text', 'omni', 'first', 'firstLast', 'refs'] as const;
export type VideoMode = typeof VIDEO_MODES[number];

/**
 * What a model makes, as its provider says (studio/server/providers/contract.mjs ModelSpec): its shapes, a clip's
 * lengths (a range, or `only` some), the most pictures it is made from, whether a clip starts from a first frame, a
 * picture's qualities (the finest last), and a clip made only from a clip or a recording. Nothing said: the usual.
 */
export interface ModelSpec {
  ratios?: string[]; seconds?: [number, number]; only?: number[]; refs?: number; frames?: boolean | 'first' | 'first-required'; qualities?: string[]; needs?: 'clip' | 'audio';
  /** a clip that takes a recording of whose voice speaks in it, a clip of its own to continue or change */
  voice?: boolean; clip?: boolean;
  /** a picture's sizes (1k, 2k, 4k) or a clip's resolutions (480p…), as it makes them; a picture with no background */
  sizes?: string[]; transparent?: boolean;
  /** a picture's formats beyond PNG (gif, svg); one redrawn where a mask leaves it clear, or where changes are drawn on it */
  formats?: string[]; mask?: boolean; markup?: boolean;
  /**
   * 本地视频的加速器（LoRA 配方）：`pika-flex`（lcm + 固定 sigma 串，6 步）、`none`（不加 LoRA）。
   * 只有这一个列表里的档位才允许被选——后端按「基座 × 加速器」的兼容矩阵给出，画布不会造出不兼容的组合。
   */
  accels?: string[];
  /** 加速器各档显示的名字（后端给的中文名，缺哪个就显示 id） */
  accelNames?: Record<string, string>;
  /** 加速 LoRA 的强度范围（0.5–1.3）：只有带 LoRA 的加速器档位才有意义 */
  loraStrength?: [number, number];
  /** Ideogram 的 Magic Prompt（先改写提示词）与 Snapback（只把改动的像素贴回原图） */
  magic?: boolean; snapback?: boolean;
}

/** What each kind makes, as the board shows it. */
export const MAKE_MEDIA: Record<MakeKind, 'image' | 'video' | 'audio'> = {
  image: 'image', video: 'video', sfx: 'audio', music: 'audio', tts: 'audio', 'seed-audio': 'audio',
};
export const IMAGE_RATIOS = ['16:9', '9:16', '1:1', '4:3', '3:4', '3:2', '2:3'] as const;
export const VIDEO_RATIOS = ['16:9', '9:16', '1:1', '4:3', '3:4', '21:9'] as const;
/** how long what is made may be, in seconds, and how long it is unless asked */
export const MAKE_SECONDS: Partial<Record<MakeKind, { min: number; max: number; default: number }>> = {
  /* music shares the one range used by the panel, the SeedAudio request and get.mjs */
  video: { min: 4, max: 30, default: 5 }, sfx: { min: 0.5, max: 22, default: 3 },
  music: { min: MUSIC_DURATION_MIN, max: MUSIC_DURATION_MAX, default: MUSIC_DURATION_DEFAULT },
};

export const GROUP_COLORS = ['gray', 'red', 'orange', 'yellow', 'green', 'blue', 'purple'] as const;
export type GroupColor = typeof GROUP_COLORS[number];

/** `order`: where what it brings stands among what goes into `to` (lowest first; none: after those that have one) */
export interface CanvasEdge { id: string; from: string; to: string; order?: number }

export interface CanvasDoc { nodes: CanvasNode[]; edges: CanvasEdge[] }

/**
 * How big a card is drawn, at 100%: a picture's or a clip's is CARD_H high and as wide as its shape makes it (16:9,
 * MAKE_W); words, a sound and a cut are a box of their own. A new text is square until written in.
 */
export const CARD_H = 350;
export const NOTE_W = 350;
export const NOTE_H = 200;
export const AUDIO_W = 320;
export const CUT_W = 350;
export const MAKE_W = 622;
export const FILE_W = MAKE_W;

/** A card's width at CARD_H high for a shape ('16:9'). */
export function cardWidth(ratio: string | undefined, h = CARD_H): number {
  const [w, hh] = (ratio ?? '16:9').split(':').map(Number);
  return w && hh ? Math.round((h * w) / hh) : MAKE_W;
}

/** A making node's card, as it is drawn until resized: a sound's box, else its shape at CARD_H high. */
export function makeSize(make: MakeKind, ratio?: string): { w: number; h: number } {
  return MAKE_MEDIA[make] === 'audio' ? { w: AUDIO_W, h: CARD_H } : { w: cardWidth(ratio), h: CARD_H };
}

const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** The board as the server sent it: what is not a node or an edge is left out (it keeps the same rule). */
export function readCanvasDoc(raw: unknown): CanvasDoc {
  const doc = raw as { nodes?: unknown; edges?: unknown } | null;
  const nodes: CanvasNode[] = [];
  const ids = new Set<string>();
  for (const n of Array.isArray(doc?.nodes) ? doc.nodes as Array<Record<string, unknown>> : []) {
    if (!n || typeof n.id !== 'string' || ids.has(n.id) || !num(n.x) || !num(n.y)) continue;
    const box = { id: n.id, x: n.x, y: n.y, ...(num(n.w) ? { w: n.w } : {}), ...(num(n.h) ? { h: n.h } : {}),
      ...(num(n.z) && Number.isSafeInteger(n.z) && n.z > 0 ? { z: n.z } : {}) };
    const by = n.by as { agent?: unknown; session?: unknown } | undefined;
    const parent = {
      ...(typeof n.parent === 'string' ? { parent: n.parent } : {}),
      ...(by && typeof by.agent === 'string' && by.agent ? { by: { agent: by.agent, ...(typeof by.session === 'string' && by.session ? { session: by.session } : {}) } } : {}),
    };
    const make = MAKE_KINDS.find((k) => k === n.make);
    const tool = TOOL_KINDS.find((k) => k === n.tool);
    const title = typeof n.title === 'string' ? n.title.trim().slice(0, 120) : '';
    const named = title ? { title } : {};
    if (make) nodes.push({ ...box, ...parent, ...named, ...readMake(n), make });
    else if (tool) nodes.push({ ...box, ...parent, ...named, ...readTool(n), tool });
    else if (n.cut === true) nodes.push({ ...box, ...parent, cut: true });
    else if (typeof n.path === 'string' && n.path) nodes.push({ ...box, ...parent, ...named, path: n.path });
    else if (typeof n.text === 'string') nodes.push({ ...box, ...parent, text: n.text });
    else if (typeof n.group === 'string') {
      const color = GROUP_COLORS.find((c) => c === n.color) ?? 'gray';
      nodes.push({ ...box, ...(parent.by ? { by: parent.by } : {}), group: n.group, color });
    }
    else continue;
    ids.add(n.id);
  }
  const edges = (Array.isArray(doc?.edges) ? doc.edges as Array<Record<string, unknown>> : [])
    .filter((e): e is { id: string; from: string; to: string; order?: unknown } => Boolean(e) && typeof e.id === 'string'
      && typeof e.from === 'string' && typeof e.to === 'string' && ids.has(e.from) && ids.has(e.to));
  return { nodes, edges: edges.map((e) => ({ id: e.id, from: e.from, to: e.to, ...(num(e.order) ? { order: e.order } : {}) })) };
}

/** A making node's own fields, as sent (its kind aside). */
function readMake(n: Record<string, unknown>): Omit<CanvasNode, 'id' | 'x' | 'y' | 'make'> {
  const str = (v: unknown) => (typeof v === 'string' && v ? v : undefined);
  const o = (n.opts && typeof n.opts === 'object' ? n.opts : {}) as Record<string, unknown>;
  const opts: MakeOptions = {
    ...(str(o.ratio) ? { ratio: o.ratio as string } : {}),
    ...(num(o.sec) ? { sec: o.sec } : {}),
    ...(o.frames === true ? { frames: true } : {}),
    ...(str(o.quality) ? { quality: o.quality as string } : {}),
    ...(VIDEO_MODES.find((m) => m === o.mode) ? { mode: o.mode as VideoMode } : {}),
    ...(str(o.size) ? { size: o.size as string } : {}),
    ...(o.transparent === true ? { transparent: true } : {}),
    ...(MAKE_COUNTS.find((c) => c === o.count && c > 1) ? { count: o.count as number } : {}),
    ...(o.format === 'gif' || o.format === 'svg' ? { format: o.format } : {}),
    ...(num(o.gifFrames) ? { gifFrames: o.gifFrames } : {}),
    ...(num(o.frameMs) ? { frameMs: o.frameMs } : {}),
    ...(str(o.mask) ? { mask: o.mask as string } : {}),
    ...(str(o.markup) ? { markup: o.markup as string } : {}),
    ...(str(o.voice) ? { voice: o.voice as string } : {}),
    /* 图生图/多图参考的幅度：重开工程后还在，不然参数被悄悄打回默认 */
    ...(num(o.strength) ? { strength: o.strength } : {}),
    ...(num(o.refStrength) ? { refStrength: o.refStrength } : {}),
    /* 扩图（outpaint）：往哪边长、长多少、原图多大。只认六个方向，别的值当没设 */
    ...(EXPAND_SIDES.find((s) => s === o.expand) ? { expand: o.expand as MakeOptions['expand'] } : {}),
    ...(num(o.expandPct) ? { expandPct: o.expandPct } : {}),
    ...(str(o.expandBase) ? { expandBase: o.expandBase as string } : {}),
    /* 加速器与 LoRA 强度：本地视频那档「基座 × 加速器」的配方 */
    ...(str(o.accel) ? { accel: o.accel as string } : {}),
    ...(num(o.loraStrength) ? { loraStrength: o.loraStrength } : {}),
    /* Ideogram 的两个开关：开了就得记住，不然重开又变默认 */
    ...(o.magic === true ? { magic: true as const } : {}),
    ...(o.snapback === true ? { snapback: true as const } : {}),
    /* 种子：留着它，这一版的做法就能被复现（同一个种子给出同一张） */
    ...(num(o.seed) && o.seed >= 0 && o.seed <= 2147483647 ? { seed: o.seed } : {}),
  };
  const versions = Array.isArray(n.versions) ? n.versions.filter((v): v is string => typeof v === 'string' && v.length > 0) : [];
  const fields = {
    prompt: typeof n.prompt === 'string' ? n.prompt : '',
    via: str(n.via), model: str(n.model), preset: str(n.preset),
    opts: Object.keys(opts).length ? opts : undefined,
    versions: versions.length ? versions : undefined,
    path: str(n.path) && versions.includes(n.path as string) ? n.path as string : versions.at(-1),
    made: str(n.made),
  };
  return Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined));
}

/** A tool node's own fields, as sent (its kind aside): how it is set, and what it made. */
function readTool(n: Record<string, unknown>): Omit<CanvasNode, 'id' | 'x' | 'y' | 'tool'> {
  const str = (v: unknown) => (typeof v === 'string' && v ? v : undefined);
  const o = (n.toolOpts && typeof n.toolOpts === 'object' ? n.toolOpts : {}) as Record<string, unknown>;
  const params = (o.params && typeof o.params === 'object' ? o.params : {}) as Record<string, unknown>;
  const kept: Record<string, number> = {};
  for (const [key, value] of Object.entries(params)) {
    if (/^[A-Za-z_]\w{0,40}$/.test(key) && num(value) && Object.keys(kept).length < 32) kept[key] = value;
  }
  const toolOpts: ToolOptions = {
    ...(o.engine === 'kandinsky' || o.engine === 'relayvsr' ? { engine: o.engine } : {}),
    ...(o.scale === 2 || o.scale === 4 ? { scale: o.scale } : {}),
    ...(num(o.faces) && o.faces > 0 && o.faces <= 2_000_000 ? { faces: Math.round(o.faces) } : {}),
    ...(typeof o.texture === 'boolean' || num(o.texture) ? { texture: o.texture } : {}),
    ...(o.rig === 'none' || o.rig === 'human' ? { rig: o.rig } : {}),
    ...(typeof o.film === 'string' && /^[\w.-]{1,60}$/.test(o.film) ? { film: o.film } : {}),
    ...(BLOOD_QUALITIES.find((q) => q === o.quality) ? { quality: o.quality as BloodQuality } : {}),    ...(Object.keys(kept).length ? { params: kept } : {}),
  };
  const versions = Array.isArray(n.versions) ? n.versions.filter((v): v is string => typeof v === 'string' && v.length > 0) : [];
  const a = (n.asset && typeof n.asset === 'object' ? n.asset : null) as Record<string, unknown> | null;
  const rawAssetPath = a && typeof a.path === 'string' ? a.path : '';
  const assetPath = /^assets\/3d\/[^\s]+\.(glb|fbx)$/i.test(rawAssetPath) && !rawAssetPath.startsWith('/') && !rawAssetPath.includes('\\') && !rawAssetPath.split('/').includes('..') ? rawAssetPath : '';
  const assetKind = a && (a.kind === 'glb' || a.kind === 'fbx') ? { kind: a.kind } : {};
  const asset = a && str(a.taskId) && str(a.file)
    ? { taskId: a.taskId as string, file: a.file as string, ...assetKind, ...(assetPath ? { path: assetPath } : {}) }
    : assetPath
      ? { path: assetPath, ...assetKind }
      : undefined;
  const fields = {
    toolOpts: Object.keys(toolOpts).length ? toolOpts : undefined,
    versions: versions.length ? versions : undefined,
    path: str(n.path) && versions.includes(n.path as string) ? n.path as string : versions.at(-1),
    asset,
    made: str(n.made),
  };
  return Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined)) as Omit<CanvasNode, 'id' | 'x' | 'y' | 'tool'>;
}

export type MeshAsset = NonNullable<CanvasNode['asset']>;

/** A 3D model's project-relative file (assets/3d/...), used to show it in the file manager. */
export function meshAssetPath(asset: MeshAsset): string {
  if (asset.path) return asset.path;
  return asset.taskId && asset.file ? `assets/3d/${asset.taskId}/${asset.file}` : '';
}

/** The target api.model3dAssetUrl serves for a 3D model's asset. */
export function meshAssetTarget(asset: MeshAsset): { taskId: string; file: string } | { path: string } {
  return asset.taskId && asset.file ? { taskId: asset.taskId, file: asset.file } : { path: asset.path ?? '' };
}

/** What a tool node's run writes onto its card's data (kept on the board it started on). */
export type ToolNodePatch = Partial<Pick<CanvasNode, 'path' | 'versions' | 'asset' | 'made'>>;

/** Merge a run's result patch into one tool node of a board document; null when the node is gone or not a tool node. */
export function patchToolNodeDoc(doc: CanvasDoc, nodeId: string, patch: ToolNodePatch): CanvasDoc | null {
  if (!doc.nodes.some((n) => n.id === nodeId && n.tool)) return null;
  return { ...doc, nodes: doc.nodes.map((n) => (n.id === nodeId && n.tool ? { ...n, ...patch } : n)) };
}

export type ToolPatchRoute = 'live' | 'stored' | 'missing';

/**
 * Route a tool run's result to the board it started on: straight onto the cards on screen when that board is still
 * the one shown (and ready, which is what `currentBoard` answers), or read-patched-written back into its saved file
 * when the person has moved to another board. Concurrent calls for one board are serialized by the caller.
 */
export async function routeToolPatch(
  args: { currentBoard: () => string | undefined; startBoard: string; nodeId: string; patch: ToolNodePatch },
  io: {
    applyLive: (nodeId: string, patch: ToolNodePatch) => void;
    readBoard: (board: string) => Promise<CanvasDoc>;
    writeBoard: (board: string, doc: CanvasDoc) => Promise<void>;
  },
): Promise<ToolPatchRoute> {
  if (args.currentBoard() === args.startBoard) {
    io.applyLive(args.nodeId, args.patch);
    return 'live';
  }
  const doc = await io.readBoard(args.startBoard);
  const next = patchToolNodeDoc(doc, args.nodeId, args.patch);
  if (!next) return 'missing';
  /* the person came back to this board while it was being read: its live cards (and their autosave) own it now */
  if (args.currentBoard() === args.startBoard) {
    io.applyLive(args.nodeId, args.patch);
    return 'live';
  }
  await io.writeBoard(args.startBoard, next);
  return 'stored';
}

/** What a board says, as one string: two boards that say the same are written once. */
export function canvasKey(doc: CanvasDoc): string {
  return JSON.stringify(doc);
}

/** A new node's or edge's id. */
export function canvasId(prefix: 'n' | 'e'): string {
  return `${prefix}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
}

/** How far back an undo goes. */
export const HISTORY_MAX = 100;

/** What an undo goes back to, and what a redo goes on to. */
export interface CanvasHistory { past: CanvasDoc[]; future: CanvasDoc[] }

export const emptyHistory = (): CanvasHistory => ({ past: [], future: [] });

/** The board as it was before a change, kept to go back to; a change made after an undo leaves nothing to redo. */
export function remember(history: CanvasHistory, before: CanvasDoc): CanvasHistory {
  const last = history.past.at(-1);
  if (last && canvasKey(last) === canvasKey(before)) return { past: history.past, future: [] };
  return { past: [...history.past, before].slice(-HISTORY_MAX), future: [] };
}

/** One step back from `now`: the board to show, and the history after it; null when there is none. */
export function undo(history: CanvasHistory, now: CanvasDoc): { doc: CanvasDoc; history: CanvasHistory } | null {
  const doc = history.past.at(-1);
  if (!doc) return null;
  return { doc, history: { past: history.past.slice(0, -1), future: [now, ...history.future] } };
}

/** One step forward again from `now` (after an undo); null when there is none. */
export function redo(history: CanvasHistory, now: CanvasDoc): { doc: CanvasDoc; history: CanvasHistory } | null {
  const [doc, ...rest] = history.future;
  if (!doc) return null;
  return { doc, history: { past: [...history.past, now], future: rest } };
}

/**
 * Copies of these nodes (a group's own with it) and of the edges between them, with new ids, moved by `offset`: what a
 * paste or a duplicate adds. A copy is a new node of its own, not linked to what it was copied from.
 */
export function copyOf(doc: CanvasDoc, ids: ReadonlySet<string>, offset: { x: number; y: number }): CanvasDoc {
  const taken = new Set(ids);
  for (const n of doc.nodes) if (n.parent && taken.has(n.parent)) taken.add(n.id);
  const fresh = new Map<string, string>();
  for (const id of taken) fresh.set(id, canvasId('n'));
  const nodes = doc.nodes.filter((n) => taken.has(n.id)).map((n) => {
    const inCopiedGroup = n.parent != null && taken.has(n.parent);
    /* a copy is the person's, whoever put the first one there */
    const { parent: _parent, by: _by, ...rest } = n;
    return {
      ...rest,
      id: fresh.get(n.id)!,
      /* in a copied group: where it was in it; else moved by the offset, and out of a group not copied */
      ...(inCopiedGroup ? { parent: fresh.get(n.parent!)! } : { x: n.x + offset.x, y: n.y + offset.y, ...(n.parent ? { parent: n.parent } : {}) }),
    };
  });
  const edges = doc.edges.filter((e) => taken.has(e.from) && taken.has(e.to))
    .map((e) => ({ id: canvasId('e'), from: fresh.get(e.from)!, to: fresh.get(e.to)!, ...(e.order != null ? { order: e.order } : {}) }));
  return { nodes, edges };
}

/* ── what a making node is asked ── */

/** What is wired into a node, in its order: a note's words, a file's (or what a node made) path and what it is. */
export type MakeInput = { from: string; text: string } | { from: string; path: string; media: 'image' | 'video' | 'audio' };

/** What a file is, as the board knows it: a picture, a clip, a sound; anything else is not an input. */
export type MediaOf = (path: string) => 'image' | 'video' | 'audio' | null;

/** What is wired into `id`, in the order its edges say (then as they were drawn). */
export function inputsOf(doc: CanvasDoc, id: string, mediaOf: MediaOf): MakeInput[] {
  const byId = new Map(doc.nodes.map((n) => [n.id, n]));
  const into = doc.edges.map((e, i) => ({ e, i })).filter(({ e }) => e.to === id)
    .sort((a, b) => (a.e.order ?? Infinity) - (b.e.order ?? Infinity) || a.i - b.i);
  const inputs: MakeInput[] = [];
  for (const { e } of into) {
    const n = byId.get(e.from);
    if (!n) continue;
    if (n.make) { if (n.path) inputs.push({ from: n.id, path: n.path, media: MAKE_MEDIA[n.make] }); continue; }
    if (n.path != null) {
      const media = mediaOf(n.path);
      if (media) inputs.push({ from: n.id, path: n.path, media });
    } else if (n.text != null && n.text.trim()) inputs.push({ from: n.id, text: n.text.trim() });
  }
  return inputs;
}

const shortHash = (said: string): string => {
  let hash = 0x811c9dc5;
  for (let i = 0; i < said.length; i++) hash = Math.imul(hash ^ said.charCodeAt(i), 0x01000193);
  return (hash >>> 0).toString(36);
};
/** What is wired into a node, in a few characters. */
const fedKey = (inputs: readonly MakeInput[]): string => shortHash(JSON.stringify(inputs.map((i) => ('text' in i ? ['t', i.text] : ['f', i.path]))));

/**
 * What a node is asked, in a few characters: the same when nothing it is asked has changed. Two parts: all it is asked
 * (its own words and settings with what is wired in), then what is wired in alone.
 */
export function inputsKey(node: CanvasNode, inputs: readonly MakeInput[]): string {
  const said = JSON.stringify([node.make, node.prompt ?? '', node.via ?? '', node.model ?? '', node.opts ?? {},
    inputs.map((i) => ('text' in i ? ['t', i.text] : ['f', i.path])), ...(node.preset ? [node.preset] : [])]);
  return `${shortHash(said)}-${fedKey(inputs)}`;
}

/** Whether what a node last made was made from what it would not be asked now (it made nothing: it is not). */
export function isStale(node: CanvasNode, inputs: readonly MakeInput[]): boolean {
  return Boolean(node.make && node.path && node.made && node.made !== inputsKey(node, inputs));
}

/**
 * Whether what is wired into a node changed since it last made one: what the person changed in the node itself, they
 * know; a picture changed upstream, they may not. A node made before its key had two parts: not said.
 */
export function inputsChanged(node: CanvasNode, inputs: readonly MakeInput[]): boolean {
  const fed = node.make && node.path && node.made ? node.made.split('-')[1] : undefined;
  return Boolean(fed && fed !== fedKey(inputs));
}

/** The lengths a model makes, in seconds, as a range: its own, else the kind's. */
export function lengthRange(kind: MakeKind, spec?: ModelSpec): [number, number] | null {
  const usual = MAKE_SECONDS[kind];
  if (!usual) return null;
  if (spec?.only?.length) return [Math.min(...spec.only), Math.max(...spec.only)];
  return spec?.seconds ?? [usual.min, usual.max];
}

/** How long a node's media is asked to be: what it asks, else the usual, within what its model makes. */
export function lengthOf(kind: MakeKind, asked: number | undefined, spec?: ModelSpec): number | null {
  const usual = MAKE_SECONDS[kind];
  const range = lengthRange(kind, spec);
  if (!usual || !range) return null;
  const want = asked ?? usual.default;
  if (spec?.only?.length) return spec.only.reduce((best, n) => (Math.abs(n - want) < Math.abs(best - want) ? n : best));
  return Math.min(range[1], Math.max(range[0], want));
}

/** The shape a node's media is asked for: what it asks when its model makes it, else the nearest of the model's. */
/** A clip made from a picture is its shape unless asked otherwise: the nearest the model makes (or the usual ones) to it. */
export function frameRatio(w: number | undefined, h: number | undefined, spec?: ModelSpec): string | undefined {
  if (!w || !h) return undefined;
  return ratioOf(`${w}:${h}`, { ...spec, ratios: spec?.ratios?.length ? spec.ratios : [...VIDEO_RATIOS] });
}

export function ratioOf(asked: string | undefined, spec?: ModelSpec): string {
  const want = asked ?? '16:9';
  const ratios = spec?.ratios;
  if (!ratios?.length || ratios.includes(want)) return want;
  const [w, h] = want.split(':').map(Number);
  const r = (w ?? 16) / (h ?? 9);
  return ratios.reduce((best, x) => {
    const [a, b] = x.split(':').map(Number);
    const [c, d] = best.split(':').map(Number);
    return Math.abs(Math.log(a! / b!) - Math.log(r)) < Math.abs(Math.log(c! / d!) - Math.log(r)) ? x : best;
  });
}

/** The ways a model makes a clip (VIDEO_MODES), as it takes words, frames or references. */
export function modesFor(spec?: ModelSpec): VideoMode[] {
  if (spec?.needs) return [];
  if (spec?.frames === 'first-required') return ['first'];
  if (spec?.frames === 'first') return ['text', 'first'];
  const frames = spec?.frames !== false;
  const refs = spec?.refs !== 0;
  return VIDEO_MODES.filter((m) => m === 'text' || (m === 'first' || m === 'firstLast' ? frames : m === 'refs' ? refs : refs && Boolean(spec?.voice || spec?.clip)));
}

/**
 * How a node's clip is made: the way it names, when its model makes clips so; else (a board from before, `frames`)
 * between frames; else from the pictures wired in as its model takes them (references, or a first frame), else words.
 */
export function modeOf(opts: MakeOptions | undefined, spec: ModelSpec | undefined, pictures: number): VideoMode {
  const can = modesFor(spec);
  if (spec?.frames === 'first-required') return 'first';
  if (opts?.mode && can.includes(opts.mode)) return opts.mode;
  if (opts?.frames && can.includes('firstLast')) return pictures > 1 ? 'firstLast' : 'first';
  if (!pictures) return 'text';
  return can.includes('refs') ? 'refs' : can.includes('first') ? 'first' : 'text';
}

/**
 * What `openfilm get` is asked for a node: the words wired in, then its own; a picture made from the pictures wired in
 * (`--ref`); a clip from them (its first and last frames, or references), or from a clip or a recording wired in when
 * its model makes it so; each within what the node's model makes (`spec`). `unused`: what is wired in that it cannot
 * use.
 */
export function makeRequest(node: CanvasNode & { make: MakeKind }, inputs: readonly MakeInput[], name: string, spec?: ModelSpec):
  { verb: MakeKind; args: Record<string, string | string[]>; unused: number } {
  /* a preset's words first, then the words wired in, then the node's own */
  const words = [presetOf(node.preset)?.prompt ?? '', ...inputs.flatMap((i) => ('text' in i ? [i.text] : [])), (node.prompt ?? '').trim()].filter(Boolean).join('\n\n');
  const pictures = inputs.flatMap((i) => ('media' in i && i.media === 'image' ? [i.path] : []));
  const clips = inputs.flatMap((i) => ('media' in i && i.media === 'video' ? [i.path] : []));
  const sounds = inputs.flatMap((i) => ('media' in i && i.media === 'audio' ? [i.path] : []));
  /* as `openfilm get` is given them: words, as on its command line */
  const opts = node.opts ?? {};
  /* a voice-over: its words spoken in its voice; nothing wired in but words is used */
  if (node.make === 'tts') return { verb: 'tts', args: { out: name, text: words, voice: opts.voice ?? '' }, unused: pictures.length + clips.length + sounds.length };
  const args: Record<string, string | string[]> = { out: name, prompt: words };
  const seconds = lengthOf(node.make, opts.sec, spec);
  let used = 0;
  if (node.make === 'image') {
    args.ratio = ratioOf(opts.ratio, spec);
    if (opts.quality && spec?.qualities?.includes(opts.quality)) args.quality = opts.quality;
    if (opts.size && spec?.sizes?.includes(opts.size)) args.size = opts.size;
    if (opts.transparent && spec?.transparent) args.transparent = 'true';
    /* a GIF (its frames, each so long) or an SVG, as the model makes them */
    if (opts.format && spec?.formats?.includes(opts.format)) {
      args.format = opts.format;
      if (opts.format === 'gif') { args.frames = String(opts.gifFrames ?? GIF_FRAMES); args['frame-ms'] = String(opts.frameMs ?? GIF_FRAME_MS); }
    }
    const refs = pictures.slice(0, spec?.refs ?? pictures.length);
    if (refs.length) { args.ref = refs; used = refs.length; }
    /* 图生图的改动幅度：只在接了参考图时有意义；走局部重绘时引擎把 denoise 钉在 1，这时传了也不起作用 */
    if (refs.length && opts.strength !== undefined && !opts.mask) args.strength = String(opts.strength);
    /* 扩图（outpaint）：一张参考图 + 往哪边长 + 长多少。原图尺寸由画布按素材真实尺寸带过去（expand-base = WxH），
       服务端按 1024 上限夹回来，扩出去的部分由模型补画；选了扩图就不再传改动幅度（引擎里 denoise 钉在 1）。 */
    if (refs.length === 1 && opts.expand && opts.expandBase) {
      args.expand = opts.expand;
      args['expand-pct'] = String(opts.expandPct ?? 50);
      args['expand-base'] = opts.expandBase;
      delete args.strength;
    }
    /* 多图参考的还原强度：只在接了多张时才有意义（装了 edit LoRA 才生效，没装会被忽略） */
    if (refs.length > 1 && opts.refStrength !== undefined) args['ref-strength'] = String(opts.refStrength);
    /* the first picture wired in redrawn where the mask leaves it clear, or where the changes are drawn on it */
    if (refs.length && opts.mask && spec?.mask && args.format !== 'gif' && args.format !== 'svg') args.mask = opts.mask;
    else if (refs.length && opts.markup && spec?.markup && args.format !== 'svg') args.markup = opts.markup;
    /* Ideogram 的两个开关：模型声明过才传；Snapback 只在「一张参考图」时成立 */
    if (spec?.magic && opts.magic) args.magic = 'true';
    if (spec?.snapback && opts.snapback && refs.length === 1) args.snapback = 'true';
  }
  if (node.make === 'video') {
    const fromClip = spec?.needs === 'clip';
    if (fromClip && clips[0]) { args.video = clips[0]; used += 1; }
    else if (spec?.needs === 'audio' && sounds[0]) { args.audio = sounds[0]; used += 1; }
    /* a clip made from a clip or a recording is as long as it */
    if (seconds !== null && !used) args.duration = String(seconds);
    if (opts.ratio && !spec?.needs) args['aspect-ratio'] = ratioOf(opts.ratio, spec);
    if (opts.quality && spec?.qualities?.includes(opts.quality)) args.quality = opts.quality;
    if (opts.size && spec?.sizes?.includes(opts.size)) args.resolution = opts.size;
    /* 加速器：只传模型声明过的那一档，别的一律丢掉（画布不该造出后端不支持的配方） */
    if (opts.accel && spec?.accels?.includes(opts.accel)) args.accel = opts.accel;
    /* 加速 LoRA 的强度：只有选了带 LoRA 的加速器才传，且夹在声明的范围里 */
    if (opts.loraStrength !== undefined && spec?.loraStrength && opts.accel && opts.accel !== 'none') {
      const [lo, hi] = spec.loraStrength;
      args['lora-strength'] = String(Math.max(lo, Math.min(hi, opts.loraStrength)));
    }
    if (spec?.needs) {
      /* a person speaking a recording: from a picture of them */
      if (spec.needs === 'audio' && pictures[0]) { args['first-frame'] = pictures[0]; used += 1; }
      else if (spec.refs && pictures.length) { const refs = pictures.slice(0, spec.refs); args['input-reference'] = refs; used += refs.length; }
    } else {
      const mode = modeOf(opts, spec, pictures.length);
      const refs = pictures.slice(0, spec?.refs ?? pictures.length);
      if ((mode === 'first' || mode === 'firstLast') && pictures[0]) {
        args['first-frame'] = pictures[0];
        used += 1;
        if (mode === 'firstLast' && pictures[1]) { args['last-frame'] = pictures[1]; used += 1; }
      } else if ((mode === 'refs' || mode === 'omni') && refs.length) { args['input-reference'] = refs; used += refs.length; }
      if (mode === 'omni') {
        if (spec?.voice && sounds[0]) { args.voice = sounds[0]; used += 1; }
        if (spec?.clip && clips[0]) { args.video = clips[0]; used += 1; }
      }
    }
  } else if (seconds !== null) args.sec = String(seconds);
  /* 种子：只有服务端那几类收它（配音的契约里没有这一项，乱传会被参数检查挡下） */
  if ((SEED_KINDS as readonly string[]).includes(node.make) && num(opts.seed) && opts.seed >= 0 && opts.seed <= 2147483647) {
    args.seed = String(Math.trunc(opts.seed));
  }
  return { verb: node.make, args, unused: pictures.length + clips.length + sounds.length - used };
}

/** when the last name was given: the next is later, so nodes made in the same moment never share a file */
let lastNamed = 0;

/** A name for what a node makes next: from its words (or its preset's name), and when, so no two are the same. */
export function makeName(node: CanvasNode & { make: MakeKind }, now = Date.now()): string {
  const words = (node.prompt ?? '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter(Boolean).slice(0, 4);
  const preset = (node.preset ?? '').replace(/([a-z])([A-Z0-9])/g, '$1-$2').toLowerCase();
  lastNamed = Math.max(now, lastNamed + 1);
  return `${words.length ? words.join('-') : preset || node.make}-${lastNamed.toString(36)}`;
}

/** The edge's place among what goes into its node: after every other one there. */
export function nextOrder(doc: CanvasDoc, to: string): number {
  return doc.edges.filter((e) => e.to === to).reduce((max, e) => Math.max(max, (e.order ?? -1) + 1), 0);
}

/** The edges into `to` numbered again from 0 in their order, `first` (when given) at the front. */
export function reorder(doc: CanvasDoc, to: string, first?: string): CanvasEdge[] {
  const into = doc.edges.map((e, i) => ({ e, i })).filter(({ e }) => e.to === to)
    .sort((a, b) => Number(b.e.id === first) - Number(a.e.id === first) || (a.e.order ?? Infinity) - (b.e.order ?? Infinity) || a.i - b.i);
  const place = new Map(into.map(({ e }, i) => [e.id, i]));
  return doc.edges.map((e) => (place.has(e.id) ? { ...e, order: place.get(e.id)! } : e));
}

/** A node with what it just made: its newest version, shown, and what it was asked for it. */
export function withVersion<N extends Pick<CanvasNode, 'versions' | 'path' | 'made'>>(node: N, made: { path: string; made: string }): N {
  return { ...node, versions: [...(node.versions ?? []).filter((v) => v !== made.path), made.path], path: made.path, made: made.made };
}
