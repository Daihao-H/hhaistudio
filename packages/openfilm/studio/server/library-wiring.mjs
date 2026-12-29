// @ts-check
/**
 * 扫描即接上：一次「扫描模型总目录」认出来的东西，全部写成已经配好的状态，不留「再点一下才生效」的第二步。
 *
 * 为什么单独一个模块：这件事的判据（哪个子目录算什么、哪些已经配过、怎么写回 prefs、库根标记长什么样）
 * 要能被单测按目录树直接验，而不是埋在路由里。
 *
 * 一次接上写四类东西（都只写「扫出来的、比现在更对的」，已有且仍有效的配置不动）：
 *   · 服务：Breeze（TTS）、IndexTTS 2、ACE Music、ComfyUI 运行时（mossFolder）
 *   · 目录：权重根（`HHMX/image`）、热权重缓存（`_weight-cache`）、模型总库根（modelRoot / modelFolders）
 *   · 提示词助手：`MX\llm`（llama-server + gguf）→ prefs.promptFolder + prompt-home.json
 *   · 库根标记 `hhai-library.json`：只记**相对子路径**，不记盘符 —— 换机器换盘符后，扫一次那个 MX 文件夹，
 *     按标记里的子路径把上面四类全部重新接上
 *
 * 边界：扫描不完整（partial）时只写标记、不改配置，宁可少接也不接错。
 */
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';

/** 库根标记的文件名（放在 MX 根上，只有几百字节，跟着库一起搬）。 */
export const LIBRARY_FILE = 'hhai-library.json';
/** 标记的格式版本：以后改形状就换号，旧号一律不认。 */
export const LIBRARY_FORMAT = 'hhai-library/1';

/** 服务 kind → prefs 里的字段。 */
const SERVICE_FIELD = /** @type {const} */ ({
  breeze: 'breezeFolder',
  indextts2: 'indexttsFolder',
  ace: 'aceMusicDir',
  comfy: 'mossFolder',
  tela: 'telaFolder',
  blood: 'bloodshotDir',
});

/** 各服务在库里的常见相对目录（覆盖 F:\HMXK 摊平布局与旧 Z:\MX\HHMX 布局），标记和扫描结果优先于它们。 */
const SERVICE_REL_CANDIDATES = /** @type {Record<string, string[]>} */ ({
  breeze: ['TTS/BreezeTTS2_V3', 'HHMX/TTS/BreezeTTS2_V3'],
  indextts2: ['IndexTTS2.0_v4', 'HHMX/IndexTTS2.0_v4', 'IndexTTS2', 'indextts2'],
  ace: ['ACE-Music-V1-Flash', 'HHMX/ACE-Music-V1-Flash'],
  comfy: ['runtime/comfyui', 'HHMX/runtime/comfyui', 'ComfyUI_windows_portable'],
  tela: ['tela', 'HHMX/tela'],
  blood: ['runtime/bloodshot', 'HHMX/runtime/bloodshot'],
});

/** 权重根候选（用于标记里的 weights 描述）；写进 imageWeightRoots 的是库根本身（交给 expandWeightRoots 摊平所有家族）。 */
const WEIGHT_CANDIDATES = ['image', 'HHMX/image', 'HHMX\\image'];
/** 热权重缓存候选。 */
const CACHE_CANDIDATES = ['_weight-cache', '_weightcache'];
/** 提示词助手的资产目录候选（里面该有 bin/llama-server.exe 或 *.gguf）。 */
const PROMPT_CANDIDATES = ['llm', 'LLM', 'prompt', 'llama'];

/** @param {string} path */
function isDir(path) {
  try { return statSync(path).isDirectory(); } catch { return false; }
}

/** @param {string} path */
function isFile(path) {
  try { return statSync(path).isFile(); } catch { return false; }
}

/**
 * 子路径写成标记里的样子：正斜杠、相对库根、不带盘符。
 * @param {string} root @param {string} dir
 */
export function relTo(root, dir) {
  const rel = relative(resolve(root), resolve(dir));
  if (!rel || rel.startsWith('..') || isAbsolute(rel)) return '';
  return rel.split(sep).join('/');
}

/**
 * 两个路径是不是同一个（Windows 大小写不敏感）。
 * @param {string} a @param {string} b
 */
function same(a, b) {
  return resolve(a).toLowerCase() === resolve(b).toLowerCase();
}

/**
 * 把一个目录当提示词助手资产看：有 llama-server，或有 gguf（两层内）。
 * @param {string} dir
 */
export function looksLikePromptAssets(dir) {
  if (!isDir(dir)) return false;
  if (isFile(join(dir, 'bin', 'llama-server.exe')) || isFile(join(dir, 'bin', 'llama-server'))) return true;
  if (isFile(join(dir, 'llama-server.exe')) || isFile(join(dir, 'llama-server'))) return true;
  /* 权重也可以只放 gguf、二进制在 PATH 里：这种情况一样算「资产在这」 */
  /** @param {string} at @param {number} depth @returns {boolean} */
  const find = (at, depth) => {
    let names = [];
    try { names = readdirSync(at); } catch { return false; }
    if (names.some((name) => String(name).toLowerCase().endsWith('.gguf'))) return true;
    if (depth <= 0) return false;
    return names.some((name) => isDir(join(at, name)) && find(join(at, name), depth - 1));
  };
  return find(dir, 2);
}

/** 非 scan.services 来源的候选目录（如标记里的相对路径）要过各自运行器的结构校验，避免接到空壳目录被锁死。 */
function serviceOk(/** @type {string} */ kind, /** @type {string} */ dir) {
  if (!isDir(dir)) return false;
  if (kind === 'comfy') {
    return (isFile(join(dir, 'python_embeded', 'python.exe')) || isFile(join(dir, 'python', 'python.exe')))
      && isFile(join(dir, 'ComfyUI', 'main.py'));
  }
  if (kind === 'breeze') {
    const manifest = isFile(join(dir, 'portable.profile.json'));
    if (manifest) return isFile(join(dir, 'python', 'python.exe')) && (isFile(join(dir, 'app', 'server', 'app.py')) || isFile(join(dir, 'app', 'server.py')));
    return isFile(join(dir, 'python', 'python.exe')) && isFile(join(dir, 'app', 'server', 'app.py'));
  }
  if (kind === 'indextts2' || kind === 'indextts') {
    return isFile(join(dir, 'server.py')) && isFile(join(dir, 'start_server.bat')) && isDir(join(dir, 'runtime'));
  }
  if (kind === 'ace') {
    return (isFile(join(dir, 'acemusic.exe')) || isFile(join(dir, 'acemusic-windows-amd64', 'acemusic.exe'))) && isDir(join(dir, 'models'));
  }
  if (kind === 'tela') {
    return isFile(join(dir, 'app', 'bin', process.platform === 'win32' ? 'tela.exe' : 'tela'))
      || isFile(join(dir, 'app', 'bin', 'tela.exe'));
  }
  /* Bloodshot 的「渲染运行时」：影厅（films/*.exe）+ 影片要的 DLL 目录（bin 或 win/bin），两样齐了才算认出来 */
  if (kind === 'blood') {
    const films = isDir(join(dir, 'films')) || (isDir(dir) && isFile(join(dir, 'celadon.exe')));
    const dlls = [join(dir, 'bin'), join(dir, 'win', 'bin')].some((one) => isDir(one));
    return films && dlls;
  }
  return false;
}

/** kind 别名归一（扫描里历史上出现过 'indextts'，标记里是 'indextts2'）。 */
function canonServiceKind(/** @type {string} */ kind) {
  return kind === 'indextts' ? 'indextts2' : kind;
}

/**
 * 一次扫描之后把配置接上。
 * @param {string} root 这一轮扫的目录（绝对路径）
 * @param {{ services?: { kind: string, path: string }[], partial?: boolean }} scan
 * @param {import('./prefs.mjs').Prefs} prefs 现在的配置（读一次的事，不在里面再读盘）
 * @returns {{ patch: Record<string, unknown>, wired: { key: string, label: string, path: string }[], library: any | null, skipped: string }}
 */
export function wireLibrary(root, scan, prefs) {
  const at = resolve(root);
  /** @type {Record<string, unknown>} */
  const patch = {};
  /** @type {{ key: string, label: string, path: string }[]} */
  const wired = [];
  /** 标记里的子路径，全是相对的 */
  /** @type {{ services: Record<string, string>, folders: Record<string, string> }} */
  const layout = { services: {}, folders: {} };

  /* ① 服务：扫描认出的 + 库根标记里声明的 + 库内常见位置（结构校验过的）合并找齐，库内这一份优先。
     旧配置指着库外（上一台机器、别的盘）时改认库内这份；已经指对的不重写（保证重复扫描幂等）。 */
  const now = /** @type {Record<string, any>} */ (prefs);
  const mark = readLibraryMark(at);
  for (const kind of Object.keys(SERVICE_FIELD)) {
    const field = SERVICE_FIELD[/** @type {keyof typeof SERVICE_FIELD} */ (kind)];
    /** @type {{ path: string, fromScan: boolean }[]} */
    const candidates = [];
    const addCand = (/** @type {unknown} */ p, fromScan = false) => {
      if (typeof p !== 'string' || !p) return;
      const full = isAbsolute(p) ? resolve(p) : resolve(at, p);
      if (candidates.some((c) => same(c.path, full))) return;
      candidates.push({ path: full, fromScan });
    };
    for (const s of scan.services ?? []) {
      if (canonServiceKind(s.kind) === kind) addCand(s.path, true);
    }
    if (mark?.services?.[kind]) addCand(join(at, ...String(mark.services[kind]).split('/')));
    for (const rel of SERVICE_REL_CANDIDATES[kind] ?? []) addCand(join(at, ...rel.split('/')));

    const hit = candidates.find((c) => (c.fromScan ? isDir(c.path) : serviceOk(kind, c.path)));
    if (!hit) continue;
    const rel = relTo(at, hit.path);
    if (rel) layout.services[kind] = rel;
    const had = now[field];
    if (typeof had === 'string' && had && same(had, hit.path)) continue;
    patch[field] = resolve(hit.path);
    const outside = typeof had === 'string' && had && isDir(had) && !same(had, hit.path);
    wired.push({ key: field, label: outside ? `${kind}（库内替换库外）` : kind, path: resolve(hit.path) });
  }

  /* ② 权重根：写**库根本身**（`imageWeightRoots = [at, ...外部保留根]`），让 expandWeightRoots 摊平出
     `image`、`video\minimax-h3`、`超分模型`、`Ideogram-4.6`、`3D` 全部类别目录。
     只写内层 `image` 会让 MOSS 权重根丢掉视频等其它家族；旧根留下的内层子目录（如 F:\...\image）一并清掉。 */
  const weights = WEIGHT_CANDIDATES.map((rel) => join(at, ...rel.split('/'))).find(isDir);
  const oldLib = typeof prefs.libraryRoot === 'string' && prefs.libraryRoot && !same(prefs.libraryRoot, at) ? resolve(prefs.libraryRoot).toLowerCase() : '';
  const underLib = (/** @type {string} */ p) => {
    const low = resolve(p).toLowerCase();
    return low.startsWith(resolve(at).toLowerCase() + '\\') || low.startsWith(resolve(at).toLowerCase() + '/') || (oldLib ? low.startsWith(oldLib + '\\') || low.startsWith(oldLib + '/') : false);
  };
  const sameList = (/** @type {string[]} */ a, /** @type {string[]} */ b) => a.length === b.length && a.every((one, i) => same(one, b[i]));
  if (weights) layout.folders.weights = relTo(at, weights) || '.';
  {
    const had = Array.isArray(prefs.imageWeightRoots) ? prefs.imageWeightRoots : [];
    const kept = had.filter((one) => typeof one === 'string' && one && isDir(one) && !underLib(one) && !same(one, at));
    const wanted = [at, ...kept.filter((one) => !same(one, at))];
    const seenW = new Set();
    const dedupWanted = wanted.filter((one) => { const k = resolve(one).toLowerCase(); if (seenW.has(k)) return false; seenW.add(k); return true; }).slice(0, 8);
    if (!sameList(had.map(String), dedupWanted)) {
      patch.imageWeightRoots = dedupWanted;
      wired.push({ key: 'imageWeightRoots', label: 'image-weights', path: at });
    }
  }
  {
    /* prefs.modelFolders 同步带上库根：modelSections 与 modelFolders 读取方都能拿到整库。 */
    const had = Array.isArray(prefs.modelFolders) ? prefs.modelFolders : [];
    const kept = had.filter((one) => typeof one === 'string' && one && isDir(one) && !underLib(one) && !same(one, at));
    const wanted = [at, ...kept].slice(0, 20);
    if (!sameList(had, wanted)) {
      patch.modelFolders = wanted;
      wired.push({ key: 'modelFolders', label: 'model-folders', path: at });
    }
  }

  /* ③ 热权重缓存：库内这一份优先（现在没配、配的那个不在、或配的在库外） */
  const cache = CACHE_CANDIDATES.map((rel) => join(at, rel)).find(isDir);
  if (cache) {
    layout.folders.cache = relTo(at, cache);
    const had = prefs.weightCacheDir;
    if (!had || !isDir(had) || !same(had, cache)) {
      patch.weightCacheDir = resolve(cache);
      wired.push({ key: 'weightCacheDir', label: 'weight-cache', path: resolve(cache) });
    }
  }

  /* ④ 模型总库根：手动添加/扫描这一个库就是以它为准（换盘符、换库后 modelRoot 跟着切到新库根） */
  const hadRoot = prefs.modelRoot;
  if (!hadRoot || !same(hadRoot, at)) {
    patch.modelRoot = at;
    wired.push({ key: 'modelRoot', label: 'model-root', path: at });
  }
  /* 总库根总是记在被扫的这一份上（换盘符后以最近一次扫描为准）。
     判据要用 libraryRoot 自己，不能拿 modelRoot 顶替 —— 否则 modelRoot 早就等于这一个根时，
     上一次扫描留下的 libraryRoot（可能是个已经不在的临时目录）会一直不动。 */
  if (!prefs.libraryRoot || !same(prefs.libraryRoot, at)) patch.libraryRoot = at;

  /* ⑤ 本机提示词模型资产：库里带一份 llama.cpp + 权重就指过去（换机器不用重下 1.1 GB）；库内这一份优先。
        优化固定走本机 Qwen2.5-1.5B，不再写 promptAssistant 模型选择。 */
  const prompt = PROMPT_CANDIDATES.map((name) => join(at, name)).find(looksLikePromptAssets);
  if (prompt) {
    layout.folders.prompt = relTo(at, prompt);
    const had = prefs.promptFolder;
    if (!had || !isDir(had) || !same(had, prompt)) {
      patch.promptFolder = resolve(prompt);
      wired.push({ key: 'promptFolder', label: 'prompt-model', path: resolve(prompt) });
    }
  }

  /* ⑥ 库根标记：认出东西才写；partial 时也写（它只是描述布局），但配置上面已经按 partial 收紧 */
  const worth = Object.keys(layout.services).length || Object.keys(layout.folders).length;
  /** @type {any | null} */
  let library = null;
  if (worth) {
    library = {
      format: LIBRARY_FORMAT,
      name: basename(at),
      made: new Date().toISOString(),
      /* 只说「这个库长什么样」，不说它在哪个盘：换盘符后按这些子路径重新接上 */
      services: layout.services,
      folders: layout.folders,
    };
    if (!scan.partial) {
      try {
        writeFileSync(join(at, LIBRARY_FILE), `${JSON.stringify(library, null, 2)}\n`);
      } catch {
        /* 只读的库（光盘、只读共享）不是错：配置照样接上，标记写不进去就算了 */
      }
    }
  }
  return { patch, wired, library, skipped: scan.partial ? 'partial' : '' };
}

/**
 * 读库根标记（换机器后第一次扫到 MX 时，用它先知道布局，再拿真实目录核对）。
 * @param {string} root
 * @returns {{ format: string, name: string, services: Record<string, string>, folders: Record<string, string> } | null}
 */
export function readLibraryMark(root) {
  const at = join(resolve(root), LIBRARY_FILE);
  try {
    const said = JSON.parse(readFileSync(at, 'utf8'));
    if (!said || said.format !== LIBRARY_FORMAT) return null;
    const obj = (/** @type {unknown} */ v) => (v && typeof v === 'object' && !Array.isArray(v) ? /** @type {Record<string, string>} */ (v) : {});
    return { format: LIBRARY_FORMAT, name: String(said.name ?? basename(resolve(root))), services: obj(said.services), folders: obj(said.folders) };
  } catch {
    return null;
  }
}

/**
 * 按标记把「配过的绝对路径」接到新根上：旧路径不在了、而同一条子路径在新根下存在时，改到新根。
 * 这是「换盘符不用重配」的那一半；另一半是扫描时按真实目录重算（wireLibrary）。
 * @param {string} root 新根
 * @param {import('./prefs.mjs').Prefs} prefs
 * @returns {Record<string, unknown>} 要写回的那几个字段
 */
export function rebaseToRoot(root, prefs) {
  const at = resolve(root);
  /** @type {Record<string, unknown>} */
  const patch = {};
  const now = /** @type {Record<string, any>} */ (prefs);
  /** 旧根（从现有配置里能看出来的那个）→ 拼新路径用 */
  const oldRoot = (prefs.libraryRoot && !isDir(prefs.libraryRoot)) ? resolve(prefs.libraryRoot)
    : (prefs.modelRoot && !isDir(prefs.modelRoot) ? resolve(prefs.modelRoot) : '');
  const under = (/** @type {string} */ abs) => {
    if (!oldRoot) return '';
    const rel = relTo(oldRoot, abs);
    return rel ? join(at, ...rel.split('/')) : '';
  };
  for (const field of Object.values(SERVICE_FIELD)) {
    const had = now[field];
    if (typeof had !== 'string' || !had || isDir(had)) continue;
    const moved = under(had);
    const next = moved && isDir(moved) ? moved : '';
    if (next) { patch[field] = next; continue; }
    /* 旧根看不出来（比如从来没记过库根）时，按「最后一段同名目录」在新根下一层里找 */
    const leaf = basename(had);
    const guess = [join(at, leaf), join(at, 'HHMX', 'TTS', leaf), join(at, 'TTS', leaf)].find(isDir);
    if (guess) patch[field] = guess;
  }
  /* 目录数组（imageWeightRoots / modelFolders）与提示词目录同样按旧根相对位置搬到新根，清掉已不在的旧子路径 */
  for (const key of ['imageWeightRoots', 'modelFolders']) {
    const had = Array.isArray(now[key]) ? now[key].filter((one) => typeof one === 'string' && one) : [];
    if (!had.length) continue;
    /** @type {string[]} */
    const next = [];
    for (const item of had) {
      if (isDir(item)) { if (!next.some((x) => same(x, item))) next.push(item); continue; }
      const moved = under(item);
      if (moved && isDir(moved) && !next.some((x) => same(x, moved))) next.push(moved);
    }
    const unchanged = next.length === had.length && next.every((x, i) => x === had[i]);
    if (!unchanged) patch[key] = next;
  }
  const hadPrompt = now.promptFolder;
  if (typeof hadPrompt === 'string' && hadPrompt && !isDir(hadPrompt)) {
    const moved = under(hadPrompt);
    const fallback = join(at, 'llm');
    const next = moved && looksLikePromptAssets(moved) ? moved : looksLikePromptAssets(fallback) ? fallback : '';
    if (next) patch.promptFolder = next;
  }
  return patch;
}

/**
 * 给界面看的一句话：这次接上了什么。
 * @param {{ label: string }[]} wired
 */
export function wiredSummary(wired) {
  return (wired ?? []).map((/** @type {{ label: string }} */ one) => one.label).join(', ');
}

/**
 * 库根标记的绝对路径（写日志、界面提示用）。
 * @param {string} root
 */
export function libraryFileIn(root) {
  return join(resolve(root), LIBRARY_FILE);
}

/**
 * 目录是否像个模型总库（有标记、或有 HHMX/TTS 这类布局）：界面上「这就是库根」的判据。
 * @param {string} root
 */
export function looksLikeLibrary(root) {
  const at = resolve(root);
  if (isFile(join(at, LIBRARY_FILE))) return true;
  if (isDir(join(at, 'HHMX')) || isDir(join(at, '_weight-cache')) || isDir(join(at, 'TTS'))) return true;
  /* F:\HMXK 这类摊平布局：image + video / runtime / tela 同在根下 */
  if (isDir(join(at, 'image')) && (isDir(join(at, 'video')) || isDir(join(at, 'runtime')) || isDir(join(at, 'tela')))) return true;
  return isDir(join(at, 'runtime')) && isDir(join(at, 'tela'));
}

/**
 * 确保目录在（写标记前）：标记写在库根上，库根一定是存在的。
 * @param {string} root
 */
export function ensureLibraryDir(root) {
  mkdirSync(dirname(join(resolve(root), LIBRARY_FILE)), { recursive: true });
}

/**
 * `net use` 的输出 → 映射成盘符的那些字母（大写）。
 *
 * 各家语言的状态列不一样（`OK` / `Unavailable` / `不可用`），表头也不同，所以只认「一个令牌 + 盘符: + \\server\share」
 * 的行；状态本身不影响结论 —— `Unavailable` 的断盘更不该去探。
 * @param {string} said @returns {Set<string>}
 */
export function mappedLettersFrom(said) {
  const out = new Set();
  for (const line of String(said ?? '').split(/\r?\n/)) {
    const hit = /^\s*\S*\s*([A-Za-z]):\s+(\\\\\S+)/.exec(line);
    if (hit) out.add(hit[1].toUpperCase());
  }
  return out;
}

/**
 * 映射成盘符的网络共享（`net use` 里那几行），进程内只问一次。
 *
 * 为什么要问：自动找库要遍历 A–Z，而**断开的 SMB 映射盘上 `statSync` 会卡几十秒**（2026-12-27：旧共享
 * `Z:` / `Y:` 停用后，扫描前先走 `libraryRootNow()` 就会在断盘上干等）。映射盘一律不探。
 * @type {Set<string> | null}
 */
let mappedDrives = null;
/** @returns {Set<string>} */
export function networkDriveLetters() {
  if (mappedDrives) return mappedDrives;
  mappedDrives = new Set();
  if (process.platform !== 'win32') return mappedDrives;
  try {
    const said = spawnSync('net', ['use'], { encoding: 'utf8', timeout: 4000, windowsHide: true }).stdout ?? '';
    mappedDrives = mappedLettersFrom(said);
  } catch {
    /* 问不到就按「都是本地盘」处理：原来的探测逻辑还在，只是可能慢一点 */
  }
  return mappedDrives;
}

/**
 * 这台机器上现在挂着的盘符（Windows：A–Z 里探得通的那些，**跳过网络映射盘**）。
 *
 * 为什么不是「读一下 prefs 里的 Z:」：库可能放在任意一台机器的任意盘符上（Z: / Y: / X: / F: …），
 * 用户要的是「装好就能用，点一下扫描」，所以只能每次现探。
 * @param {string} [platform] 测试用
 * @param {{ skipNetwork?: boolean }} [options] `skipNetwork: false` 时连映射盘一起探（手工指定共享盘用得上）
 * @returns {string[]} 例如 ['C', 'D', 'F']
 */
export function driveLetters(platform = process.platform, { skipNetwork = true } = {}) {
  if (platform !== 'win32') return ['/'];
  const mapped = skipNetwork ? networkDriveLetters() : new Set();
  /** @type {string[]} */
  const out = [];
  for (let i = 65; i <= 90; i++) {
    const letter = String.fromCharCode(i);
    if (mapped.has(letter)) continue;
    try {
      if (statSync(`${letter}:\\`).isDirectory()) out.push(letter);
    } catch {
      /* 没挂、没权限、光驱空 —— 都当没有这个盘 */
    }
  }
  return out;
}

/** 库根在盘里的常见名字（大小写不敏感，逐个试）。 */
const ROOT_NAMES = ['HMXK', 'MX', 'HHMXK', 'mx', 'Mx'];

/**
 * 在所有挂着的盘里找模型总库（MX）—— 这是「换个盘符也能一键认出来」的那一半。
 *
 * 判据就是 looksLikeLibrary：有 `hhai-library.json` 标记，或有 HHMX / _weight-cache / TTS 这类库内布局。
 * 盘根自己就是库（共享根直接是 MX）也算。
 * @param {{ letters?: string[], names?: string[] }} [options]
 * @returns {{ root: string, letters: string[], marked: boolean }[]} 找到的库根（marked = 有 hhai-library.json）
 */
export function findLibraryRoots({ letters = driveLetters(), names = ROOT_NAMES } = {}) {
  /** @type {{ root: string, letters: string[], marked: boolean }[]} */
  const found = [];
  for (const letter of letters) {
    /* letters 里的一项既可以是盘符（'Z' / '/'），也可以是某个目录（测试与「手工指定根」用） */
    const isLetter = /^[A-Za-z]$/.test(letter);
    const base = isLetter ? `${letter}:\\` : (letter === '/' ? '/' : letter);
    /** @type {string[]} */
    const roots = letter === '/' ? ['/'] : names.map((name) => join(base, name));
    /* 盘根自己就是一个库（UNC 共享直接指到 MX 的时候） */
    if (letter !== '/' && isFile(join(base, LIBRARY_FILE))) roots.unshift(base);
    for (const at of roots) {
      const root = resolve(at);
      if (found.some((one) => same(one.root, root))) continue;
      if (!looksLikeLibrary(root)) continue;
      found.push({ root, letters: [letter], marked: isFile(join(root, LIBRARY_FILE)) });
    }
  }
  return found;
}

/**
 * 从找到的几个库里挑一个当这一轮的答案：上次用的那个优先（它还在），其次有标记的，
 * 再其次库内东西多的（服务 + 权重目录都齐的），最后按路径字母序稳定。
 * @param {{ root: string, marked: boolean }[]} found
 * @param {import('./prefs.mjs').Prefs} prefs
 * @returns {string} 挑中的根，没找到时 ''
 */
export function pickLibraryRoot(found, prefs) {
  if (!found.length) return '';
  const had = prefs.libraryRoot;
  if (typeof had === 'string' && had) {
    const alive = found.find((one) => same(one.root, had));
    if (alive) return alive.root;
  }
  /** 库里内容越像「全套」越优先：标记 > runtime > HHMX > 其他 */
  const score = (/** @type {{ root: string, marked: boolean }} */ one) =>
    (one.marked ? 8 : 0)
    + (isDir(join(one.root, 'runtime', 'comfyui')) ? 4 : 0)
    + (isDir(join(one.root, 'HHMX')) ? 2 : 0)
    + (isDir(join(one.root, '_weight-cache')) ? 1 : 0);
  return [...found].sort((a, b) => score(b) - score(a) || a.root.localeCompare(b.root))[0].root;
}
