// @ts-check
/**
 * The weights on this computer: the GGUF files an audio engine runs (scanWeights), and every kind of model file
 * (scanLibrary), found where the person keeps them, outside the project. A folder of weights is scanned, not fetched:
 * nothing here is downloaded, moved or changed. It is what Local services' sound effects and music run (src/local-audio.mjs).
 *
 * The rules are the audio engine's own, rewritten here so Studio and the `openfilm` command see the same files: `.gguf` in
 * any case, 8 folders deep at most (the root is 0), no hidden folder, no link (a Windows junction included), and a
 * folder that cannot be read is one with nothing in it rather than an error. Paths come back relative to the root,
 * with `/`.
 */
import { lstatSync, readdirSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { detectService } from './service-manifests.mjs';

/** How deep it looks, the root being 0. */
const MAX_DEPTH = 8;
/** The extensions of the files an engine runs. */
const WEIGHTS = new Set(['gguf']);
/** The extensions of model files of every kind (what a family's own Python code takes). */
const LIBRARY = new Set(['gguf', 'pth', 'ckpt', 'pt', 'safetensors', 'onnx']);
/** Folders never worth looking in: other packages, Python's droppings, what a Mac leaves, a trash, an environment. */
/* 不值得进去的目录：Python 运行时的家当（一个 ComfyUI 的 python_embeded 里就有五万多个文件，
   进一次要多花两分钟，而里面不会有可用的权重）。2026-12-23 实测：MX 里放了 ComfyUI 运行时之后，
   没有这几项时每次列模型都要 125 s 的 lstat。 */
const SKIP = new Set(['node_modules', '__pycache__', 'site-packages', 'dist-packages', 'venv', '.venv',
  'python_embeded', 'python', 'dlls', 'libs', 'include', 'scripts', 'tcl', 'tcl8', 'tk', 'doc', 'fonts']);
/**
 * Which family a weight belongs to, by what its path says. Order matters: the first needle that is in it wins
 * (`hunyuan` before anything that might also be in a Hunyuan file's name).
 * @type {[string, string][]}
 */
const NEEDLES = [
  /* 图片 / 视频 / 3D：ComfyUI 那一套权重（diffusion_models、loras、vae、text_encoders …）也在同一个总目录里，
     它们不是引擎跑的族，但扫描模型总目录时也得认得出名字（src/model-registry.mjs 的 FAMILY_KIND 只给它们分类，
     引擎不会去要这些族）。放在最前面：MiniMax H3 的文本编码器叫 qwen3vl_32b_minimax_h3，先命中的是这条。
     Z:\MX 实测的目录：Ideogram-4.6、HHMX\image、video\minimax-h3、3D\*、超分模型\*（2026-12-23）。 */
  ['minimax_h3', 'minimax_h3'],
  ['minimax-h3', 'minimax_h3'],
  ['minimax', 'minimax_h3'],
  ['ideogram', 'ideogram_46'],
  ['pixal3d', 'pixal3d'],
  ['trellis', 'trellis_3d'],
  ['unirig', 'unirig'],
  ['moge', 'moge'],
  ['birefnet', 'birefnet'],
  ['kandinsky', 'kandinsky_sr'],
  ['relayvsr', 'relayvsr'],
  ['clip_vision', 'clip_vision'],
  ['dino_v3', 'clip_vision'],
  ['flux', 'flux'],
  ['hunyuan', 'hunyuan_foley'],
  ['thinksound', 'thinksound'],
  ['song_generation', 'songgeneration'],
  ['songgeneration', 'songgeneration'],
  ['songgen', 'songgeneration'],
  ['controlfoley', 'controlfoley'],
  ['ace-step', 'ace_step'],
  ['ace_step', 'ace_step'],
  ['acestep', 'ace_step'],
  ['stable_audio', 'stable_audio'],
  ['stable-audio', 'stable_audio'],
  ['yue2', 'yue2'],
  /* the families that speak and clone voices (src/local-engines.mjs): their weights are checkpoints, not GGUF */
  ['index_tts2', 'index_tts2'],
  ['index-tts2', 'index_tts2'],
  ['indextts2', 'index_tts2'],
  ['index-tts', 'index_tts2'],
  ['qwen3_tts', 'qwen3_tts'],
  ['qwen3-tts', 'qwen3_tts'],
  ['qwen_tts', 'qwen_tts'],
  ['voxtral', 'voxtral_tts'],
  ['kugelaudio', 'kugelaudio'],
  ['kugel', 'kugelaudio'],
  ['inflect', 'inflect_v2'],
  /* moss: the family Studio offers is MOSS-TTS-Nano. Its relatives are families of their own — a bare `moss` needle
     last would otherwise take `moss_tts_v15` for the nano model and run the wrong weights. */
  ['moss_tts_nano', 'moss_tts_nano'],
  ['moss-tts-nano', 'moss_tts_nano'],
  ['moss_tts_v15', 'moss_tts_v15'],
  ['moss_tts_local', 'moss_tts_local'],
  ['moss_ttsd', 'moss_ttsd'],
  /* MOSS-Image's ComfyUI weights are pictures, not a voice: a bare `moss` needle would take them for the nano model */
  ['moss_image', 'moss_image'],
  ['moss-image', 'moss_image'],
  ['moss', 'moss_tts_nano'],
  /* voxcpm: Apache-2.0, and the family the engine knows is the numbered one */
  ['voxcpm1', 'voxcpm1'],
  ['voxcpm2', 'voxcpm2'],
  ['voxcpm', 'voxcpm2'],
  /* cosyvoice: the engine's loader is called `cosyvoice3`, so that is the family the weights are found under */
  ['cosyvoice', 'cosyvoice3'],
  /* fish: the engine's loader is called `fish_audio` */
  ['fish_audio', 'fish_audio'],
  ['fish-audio', 'fish_audio'],
  ['fish_speech', 'fish_audio'],
  ['fish-speech', 'fish_audio'],
  /* the voice-conversion fallback path: recognised here, but it is a vc family, not a speaking one */
  ['tone_color', 'tone_color_vc'],
  ['tone-color', 'tone_color_vc'],
  /* families whose weights are not cleared for commercial use: not offered for download (src/local-engines.mjs), but a
     person who already has them is told what they are instead of "unknown" */
  ['higgs_audio_tts', 'higgs_audio_tts'],
  ['higgs', 'higgs_audio_tts'],
  ['breeze_tts', 'breeze_tts'],
  ['breeze', 'breeze_tts'],
  ['zipvoice', 'zipvoice'],
  ['vevo2', 'vevo2'],
  ['vevo', 'vevo2'],
  /* 兜底：名字里认不出族，但所在目录已经说明它是哪一类（Z:\MX 的 3D\、video\、HHMX\image\ 就是这样）。
     只在这条路径没被上面任何一条命中时才轮到 —— 顺序即优先级，所以它们必须在最后。 */
  ['/mia/', 'mia'],
  ['3d/', 'mesh_3d'],
  ['video/', 'video_model'],
  ['image/', 'comfy_image'],
];

/** The family a weight belongs to, from its path: `unknown` when nothing says. @param {string} relPath */
export function familyOf(relPath) {
  const path = String(relPath ?? '').toLowerCase().replaceAll('\\', '/');
  for (const [needle, family] of NEEDLES) if (path.includes(needle)) return family;
  return 'unknown';
}

/** A file's size, or 0 when it cannot be read. @param {string} file */
const sizeOf = (file) => {
  try { return statSync(file).size; } catch { return 0; }
};

/** Whether a folder is worth looking in. @param {string} name */
const worthLookingIn = (name) => {
  const low = name.toLowerCase();
  if (!name || name.startsWith('.') || SKIP.has(low)) return false;
  /* 独立 PyTorch 运行时（如 runtime\torch-cu128 里几万个头文件）和配置备份目录不是模型权重目录 */
  if (/^torch(?:[-_]cu\d+|audio|vision|gen)?$/i.test(name) || low.startsWith('_config-backup')) return false;
  return true;
};

/**
 * Whether `dir` is a whole service install rather than a folder of weights: VoiceLab (Breeze TTS 2) keeps its own
 * Python beside `app/server/app.py`, and IndexTTS 2 its `server.py` beside `start_server.bat`. Their checkpoints and
 * `weights/` folders are the service's own — scanned as ours, a `gpt.pth` becomes a model called "gpt" of family
 * IndexTTS 2, and the service itself never shows. The engines find these folders themselves (breeze.mjs,
 * indextts.mjs), so a root that holds them is not descended into at all. A pack's own manifest counts as the same
 * answer (`service-manifests.mjs`): its checkpoints are never the model list's, even when its layout is incomplete.
 * @param {string} dir
 */
export function isServiceInstall(dir) {
  if (detectService(dir) !== null) return true;
  /* ComfyUI / ACE Music / Tela 也是整套独立服务：custom_nodes、app、源码、venv 下的文件不是模型库要列的权重 */
  /** @param {string} rel */
  const hasFile = (rel) => { try { return statSync(join(dir, ...rel.split('/'))).isFile(); } catch { return false; } };
  /** @param {string} rel */
  const hasDir = (rel) => { try { return statSync(join(dir, ...rel.split('/'))).isDirectory(); } catch { return false; } };
  if ((hasFile('python_embeded/python.exe') || hasFile('python/python.exe')) && hasFile('ComfyUI/main.py')) return true;
  if ((hasFile('acemusic.exe') || hasFile('acemusic-windows-amd64/acemusic.exe')) && hasDir('models')) return true;
  if (hasFile('app/bin/tela.exe') || hasFile('app/bin/tela')) return true;
  return false;
}

/**
 * Every weight of the given extensions under `root`, relative to it (`/`), each as `{ path, family, bytes }`; sorted,
 * each path once. A folder that cannot be read has nothing in it.
 * @param {string} root @param {Set<string>} exts
 * @returns {{ path: string, family: string, bytes: number }[]}
 */
function scan(root, exts) {
  /** @type {{ path: string, family: string, bytes: number }[]} */
  const found = [];
  /** @param {string} dir @param {number} depth the folder's own depth, the root's being 0 */
  const walk = (dir, depth) => {
    let entries;
    try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      const at = join(dir, entry.name);
      /* a link, or a junction on Windows: what it leads to is not this folder's */
      if (entry.isSymbolicLink()) continue;
      try { if (lstatSync(at).isSymbolicLink()) continue; } catch { continue; }
      if (entry.isDirectory()) {
        if (depth < MAX_DEPTH && worthLookingIn(entry.name) && !isServiceInstall(at)) walk(at, depth + 1);
        continue;
      }
      if (!entry.isFile()) continue;
      const dot = entry.name.lastIndexOf('.');
      if (dot < 1 || !exts.has(entry.name.slice(dot + 1).toLowerCase())) continue;
      const path = relative(root, at).split(sep).join('/');
      found.push({ path, family: familyOf(path), bytes: sizeOf(at) });
    }
  };
  walk(root, 0);
  found.sort((a, b) => a.path.localeCompare(b.path));
  return found.filter((one, at) => at === 0 || found[at - 1].path !== one.path);
}

/**
 * The last scan of each folder, kept a few seconds: one glance at the models asks about every family in turn, and each
 * ask would walk the whole (slow) disk again — that is what made the audio library take ten seconds to list.
 * @type {Map<string, { at: number, found: { path: string, family: string, bytes: number }[] }>}
 */
const scans = new Map();
/** 扫描结果不过期：改配置、添加/删除目录、手动扫描与手动刷新都会显式调用 forgetScans()。
 *  不靠 TTL 在后台反复重扫（库里放了 ComfyUI 运行时时一次整库 walk 非常慢，TTL 到期就等于周期性自动重扫）。 */
const SCAN_TTL_MS = Number.POSITIVE_INFINITY;

/**
 * Forget every kept scan: the next ask walks the folders again. Called when the library itself changed
 * (a scan, an import), so a weight just put in place is seen at once rather than after the TTL.
 */
export function forgetScans() {
  scans.clear();
}

/**
 * `scan`, kept for a few seconds.
 * @param {string} root @param {Set<string>} exts
 * @returns {{ path: string, family: string, bytes: number }[]}
 */
function scanned(root, exts) {
  const key = `${exts === WEIGHTS ? 'weights' : 'library'}|${root}`;
  const had = scans.get(key);
  if (had && Date.now() - had.at < SCAN_TTL_MS) return had.found;
  const found = scan(root, exts);
  scans.set(key, { at: Date.now(), found });
  return found;
}

/** The GGUF files under `root`, each as `{ path, family, bytes }`; none when there are none (or it cannot be read). @param {string} root */
export const scanWeights = (root) => scanned(root, WEIGHTS);

/** Every model file under `root`, of any kind a family runs, each as `{ path, family, bytes }`. @param {string} root */
export const scanLibrary = (root) => scanned(root, LIBRARY);
