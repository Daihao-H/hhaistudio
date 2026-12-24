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
});

/** 权重根候选：按这个顺序找，第一个存在的算数（HHMX/image 是本机既有布局）。 */
const WEIGHT_CANDIDATES = ['HHMX/image', 'image', 'HHMX\\image'];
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

  /* ① 服务：认出来的都带上；已经指着同一个目录的不重复写。
     库内这一份优先：现有配置指着库外（别的盘、上一台机器留下的路径）时改认库内这份 ——
     「模型全在 MX 里」就是这个意思，否则换机器后旧路径还在就会一直用旧的 */
  const now = /** @type {Record<string, any>} */ (prefs);
  for (const one of scan.services ?? []) {
    const field = SERVICE_FIELD[/** @type {keyof typeof SERVICE_FIELD} */ (one.kind)];
    if (!field || !isDir(one.path)) continue;
    layout.services[one.kind] = relTo(at, one.path);
    const had = now[field];
    if (typeof had === 'string' && same(had, one.path)) continue;
    patch[field] = resolve(one.path);
    const outside = typeof had === 'string' && had && isDir(had) && !same(had, one.path);
    wired.push({ key: field, label: outside ? `${one.kind}（库内替换库外）` : one.kind, path: resolve(one.path) });
  }

  /* ② 权重根：只在指过去比现在更对的时写（现在是空、或那个目录已经不在了） */
  const weights = WEIGHT_CANDIDATES.map((rel) => join(at, ...rel.split('/'))).find(isDir);
  if (weights) {
    layout.folders.weights = relTo(at, weights);
    const had = prefs.imageWeightRoots ?? [];
    const alive = had.filter((one) => isDir(one));
    const covers = alive.some((one) => same(one, weights) || at.startsWith(resolve(one)));
    if (!covers) {
      patch.imageWeightRoots = [...alive, resolve(weights)];
      wired.push({ key: 'imageWeightRoots', label: 'image-weights', path: resolve(weights) });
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

  /* ④ 模型总库根：没配、或配的根不在，就用这一个 */
  const hadRoot = prefs.modelRoot;
  if (!hadRoot || !isDir(hadRoot)) {
    patch.modelRoot = at;
    wired.push({ key: 'modelRoot', label: 'model-root', path: at });
  }
  /* 总库根总是记在被扫的这一份上（换盘符后以最近一次扫描为准）。
     判据要用 libraryRoot 自己，不能拿 modelRoot 顶替 —— 否则 modelRoot 早就等于这一个根时，
     上一次扫描留下的 libraryRoot（可能是个已经不在的临时目录）会一直不动。 */
  if (!prefs.libraryRoot || !same(prefs.libraryRoot, at)) patch.libraryRoot = at;

  /* ⑤ 提示词助手：库里带一份 llama.cpp + 权重就指过去（换机器不用重下 1.1 GB）；库内这一份优先 */
  const prompt = PROMPT_CANDIDATES.map((name) => join(at, name)).find(looksLikePromptAssets);
  if (prompt) {
    layout.folders.prompt = relTo(at, prompt);
    const had = prefs.promptFolder;
    if (!had || !isDir(had) || !same(had, prompt)) {
      patch.promptFolder = resolve(prompt);
      wired.push({ key: 'promptFolder', label: 'prompt-assistant', path: resolve(prompt) });
    }
    /* 认出了这一份、而「优化提示词」那一档还没选过：就选它（本机千问）。
       以前这一格空着，AI 页那颗星只能报「还没配模型」—— 明明资产已经跟着库扫出来了。
       已经选过的不动（那个人自己的服务仍然优先）。 */
    const assistant = prefs.promptAssistant ?? {};
    if (!assistant.optimize) {
      patch.promptAssistant = { ...assistant, optimize: 'local-qwen' };
      wired.push({ key: 'promptAssistant.optimize', label: 'prompt-assistant', path: resolve(prompt) });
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
  const oldRoot = (prefs.libraryRoot && !isDir(prefs.libraryRoot)) ? prefs.libraryRoot : '';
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
    const guess = [join(at, leaf), join(at, 'HHMX', 'TTS', leaf)].find(isDir);
    if (guess) patch[field] = guess;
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
  return isDir(join(at, 'HHMX')) || isDir(join(at, '_weight-cache')) || isDir(join(at, 'TTS'));
}

/**
 * 确保目录在（写标记前）：标记写在库根上，库根一定是存在的。
 * @param {string} root
 */
export function ensureLibraryDir(root) {
  mkdirSync(dirname(join(resolve(root), LIBRARY_FILE)), { recursive: true });
}

/**
 * 这台机器上现在挂着的盘符（Windows：A–Z 里探得通的那些）。
 *
 * 为什么不是「读一下 prefs 里的 Z:」：MX 在公共服务器上，每台机器映射到的盘符都不一样（Z: / Y: / X: …），
 * 用户要的是「装好就能用，点一下扫描」，所以只能每次现探。
 * @param {string} [platform] 测试用
 * @returns {string[]} 例如 ['C', 'D', 'Z']
 */
export function driveLetters(platform = process.platform) {
  if (platform !== 'win32') return ['/'];
  /** @type {string[]} */
  const out = [];
  for (let i = 65; i <= 90; i++) {
    const letter = String.fromCharCode(i);
    try {
      if (statSync(`${letter}:\\`).isDirectory()) out.push(letter);
    } catch {
      /* 没挂、没权限、光驱空 —— 都当没有这个盘 */
    }
  }
  return out;
}

/** 库根在盘里的常见名字（大小写不敏感，逐个试）。 */
const ROOT_NAMES = ['MX', 'mx', 'Mx'];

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
