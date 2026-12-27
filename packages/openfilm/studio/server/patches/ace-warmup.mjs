// @ts-check
/**
 * ACE 预热时长补丁（P0-3，v2）：把厂商写死的「预热跑一整窗 30.7 秒」改成由 ACEMUSIC_WARMUP_SECONDS 指定秒数。
 * 未设 / 设为 0＝厂商原本的整窗预热；设为 8＝试唱约 8 秒的小窗（实测 Startup 44.3s → 33.1s 量级，视磁盘缓存）。
 *
 * 与 v1 手工脚本的区别：
 * - v1 写死 F:\HMXK 与单个 hash，且 floor 是 `HOP + 64`（4 秒档实测收益不成立，见 2026-12-27 单侧检验）；
 * - v2 导出纯函数 `patchEngineSource` 与目录扫描 `patchAceWarmupRuntimes`，不写死盘符与 hash，
 *   由 `ace-music.mjs` 在每次起服务前自动补齐（运行时从模型库重新拷来、被厂商覆盖或版本升级后都能自愈）；
 * - 幂等且能升级旧 v1 补丁：未打补丁的厂商版、v1、v2 三种输入都会收敛到同一份 v2 结果；保留手动 CLI 用法。
 */
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const MARK = '# HHAI warmup length';
const V2_FRAMES_LINE = 'frames = max(32, int(round(warm_seconds * FRAME_RATE)))  # HHAI warmup v2: real short window, not HOP+64 floor';

const TIMELINE_ANCHOR = 'from .timeline import CONTEXT, FRAME_RATE, HOP, SAMPLES_PER_FRAME, WINDOW_FRAMES';
const FRAMES_ANCHOR = '            frames = WINDOW_FRAMES + HOP if self.args.fixed_window else WINDOW_FRAMES';
const DURATION_ANCHOR = '                    duration=frames / FRAME_RATE,';

const helper = [
  '',
  '',
  MARK,
  'def hhai_warmup_seconds():',
  '    """HHAIStudio 的缩短预热：给了 ACEMUSIC_WARMUP_SECONDS 就只试唱这么长（秒）。',
  '    0 或没设＝厂商原本的整窗预热；能省的是「语言模型按整窗长度出 token」的那一段。"""',
  '    raw = os.environ.get("ACEMUSIC_WARMUP_SECONDS", "")',
  '    try:',
  '        value = float(raw)',
  '    except (TypeError, ValueError):',
  '        return 0.0',
  '    return value if 0 < value < 600 else 0.0',
  '',
].join('\n');

const framesBlock = [
  FRAMES_ANCHOR,
  `            ${MARK}：只试唱一小段，够把网络跑热、显存分配定下来即可`,
  '            warm_seconds = hhai_warmup_seconds()',
  '            if warm_seconds > 0:',
  `                ${V2_FRAMES_LINE}`,
].join('\n');

const checkOld = [
  '    def check_warmup(self, session):',
  '        """The models are ready only after the warm-up song produced both expected windows."""',
  '        expected = (',
].join('\n');
const checkNew = [
  '    def check_warmup(self, session):',
  '        """The models are ready only after the warm-up song produced both expected windows."""',
  `        ${MARK}：缩短预热只要求它完整跑完并产出过音频，窗口形状由秒数决定，不再比整窗表`,
  '        if hhai_warmup_seconds() > 0:',
  '            decoded = [(event["start"], event["end"]) for event in session.events if event["event"] == "decoder"]',
  '            if session.status == "complete" and decoded:',
  '                return',
  '            detail = next(',
  '                (event["message"] for event in session.events if event["event"] == "error"),',
  '                decoded,',
  '            )',
  '            raise RuntimeError(f"warmup {session.status}, produced {detail}")',
  '        expected = (',
].join('\n');

/**
 * Transform one `engine.py` text to the HHAI warmup v2 state. Pure — no file I/O.
 * @param {string} input
 * @returns {{ text: string, changed: boolean, alreadyV2: boolean }}
 */
export function patchEngineSource(input) {
  const text = String(input ?? '');
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  let s = text.replace(/\r\n/g, '\n');

  if (!s.includes('def hhai_warmup_seconds():')) {
    if (!s.includes(TIMELINE_ANCHOR)) throw new Error('engine.py anchor missing: timeline import');
    s = s.replace(TIMELINE_ANCHOR, TIMELINE_ANCHOR + helper);
  }
  /* v1 → v2：旧 floor 是 HOP + 64，改成 32 帧下限让 4–8 秒档真正只跑短窗 */
  s = s.replace(/frames = max\(HOP \+ 64, int\(round\(warm_seconds \* FRAME_RATE\)\)\)[^\n]*/, V2_FRAMES_LINE);
  if (!s.includes('warm_seconds = hhai_warmup_seconds()')) {
    if (!s.includes(FRAMES_ANCHOR)) throw new Error('engine.py anchor missing: warmup frames');
    s = s.replace(FRAMES_ANCHOR, framesBlock);
  }
  if (!s.includes('max_duration=frames / FRAME_RATE')) {
    if (!s.includes(DURATION_ANCHOR)) throw new Error('engine.py anchor missing: warmup duration');
    s = s.replace(DURATION_ANCHOR, `${DURATION_ANCHOR}\n                    max_duration=frames / FRAME_RATE,\n                    bpm=120,  # HHAI warmup v2`);
  }
  if (!s.includes('缩短预热只要求它完整跑完并产出过音频')) {
    if (!s.includes(checkOld)) throw new Error('engine.py anchor missing: check_warmup');
    s = s.replace(checkOld, checkNew);
  }
  const out = eol === '\n' ? s : s.replace(/\n/g, '\r\n');
  return { text: out, changed: out !== text, alreadyV2: out === text };
}

/**
 * Patch all `<runtime>/<hash>/src/acemusic/engine.py` copies found in the model library (future copies) and in
 * the local runtime home (the process that actually runs). Never throws on a single bad file.
 * @param {{ folder?: string, aceHomeDir?: string }} [opts]
 */
export function patchAceWarmupRuntimes(opts = {}) {
  const folder = opts.folder || '';
  const aceHomeDir = opts.aceHomeDir || join(
    typeof process.env.LOCALAPPDATA === 'string' && process.env.LOCALAPPDATA ? process.env.LOCALAPPDATA : join(homedir(), 'AppData', 'Local'),
    'acemusic',
  );
  /** @type {string[]} */
  const files = [];
  for (const base of [folder ? join(folder, 'runtime') : '', join(aceHomeDir, 'runtime')]) {
    if (!base) continue;
    /** @type {import('node:fs').Dirent[]} */
    let dirs = [];
    try { dirs = readdirSync(base, { withFileTypes: true }); } catch { continue; }
    for (const d of dirs) {
      if (!d.isDirectory()) continue;
      const at = join(base, d.name, 'src', 'acemusic', 'engine.py');
      if (existsSync(at) && !files.includes(at)) files.push(at);
    }
  }
  /** @type {string[]} */
  const patched = [];
  /** @type {string[]} */
  const errors = [];
  for (const file of files) {
    try {
      const before = readFileSync(file, 'utf8');
      const r = patchEngineSource(before);
      if (r.changed) { writeFileSync(file, r.text, 'utf8'); patched.push(file); }
    } catch (e) {
      errors.push(`${file}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  return { seen: files.length, patched, errors };
}

/* 手动 CLI 兼容：node ace-warmup.mjs [<ACE文件夹>] */
const invokedAs = process.argv[1] ? pathToFileURL(process.argv[1]).href : '';
if (invokedAs && import.meta.url === invokedAs) {
  let folder = process.argv[2] || '';
  if (!folder) {
    try {
      const home = process.env.OPENFILM_HOME || join(homedir(), '.hhai-studio');
      folder = JSON.parse(readFileSync(join(home, 'prefs.json'), 'utf8')).aceMusicDir || '';
    } catch { /* prefs 没有 aceMusicDir 时只补本机运行副本 */ }
  }
  const r = patchAceWarmupRuntimes({ folder });
  console.log(JSON.stringify(r, null, 2));
}
