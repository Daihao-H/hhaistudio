/**
 * 多段 / 多人本地克隆配音脚本：服务端批处理队列与字幕落盘。
 *
 * 路由（挂在 /api/dub-script 下）：
 *   POST /api/dub-script/runs                  { folder | projectId, model?, rows: [{ rowId, text, voiceId, speed? }] } → 202 { run }
 *   GET  /api/dub-script/runs/<id>             → { run }（含每行 status / path / durationMs / error 与汇总计数）
 *   POST /api/dub-script/runs/<id>/cancel      → 取消整批：queued 立即标 cancelled，当前在跑的交给 local-models cancel 并等它收尾
 *   POST /api/dub-script/runs/<id>/retry       { rowIds?: string[] } → 重跑指定行（缺省重跑全部 failed / cancelled 行）
 *   POST /api/dub-script/captions              { folder | projectId, name?, cues: [{ startSec, endSec, text }] } → { vttSrc, srtSrc, ... }
 *   GET  /api/dub-script/srt-file?projectId=..&src=captions/x.srt → 下载 .srt 实体文件
 *
 * 关键设计：
 * - 行级合成直接进程内调用现成的 localModelsRoute（verb: 'tts', voice: 音色库 id），不自己另写一套引擎调用：
 *   本地引擎冷/热超时、加载串行槽、取消信号、wav 落项目目录、Saved 副本、日志全部自动继承。
 * - 整个进程内配音脚本批次共用一条串行链（chain）且每批逐行 await，保证任意时刻只有一句在本地显卡上合成；
 *   关抽屉/切页面不影响任务在服务端跑完。
 * - 字幕同时产出两份文件：给时间轴字幕轨用的 captions/<名>.vtt（复用 caption-tracks.mjs 的 importedVtt，格式与 Studio 完全一致）
 *   和用户要的 .srt 实体文件 captions/<名>.srt。
 */
import { randomBytes } from 'node:crypto';
import { mkdir, readFile, stat } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { Readable } from 'node:stream';
import { HttpError, json, readJson } from './http.mjs';
import { inside } from './files.mjs';
import { writeAtomic } from './atomic.mjs';
import { importedVtt } from './caption-tracks.mjs';
import { localModelsRoute } from './local-models.mjs';
import { projectById } from './projects.mjs';
import { voiceSamplePath, wavSeconds } from '../../src/local-voices.mjs';

const MAX_ROWS = 300;
const MAX_TEXT = 2000;
const RUN_TTL_MS = 30 * 60 * 1000;
const CANCEL_SETTLE_MS = 20_000;

/** 生成参数透传给本地 TTS 的 voiceId 由音色库 reference.wav 提供（breezeRun 与 speakRun 均支持 voice=音色库 id）。 */
function defaultBridge() {
  return { start: defaultStart, status: defaultStatus, cancel: defaultCancel };
}

let hooks = {
  bridge: defaultBridge(),
  pollMs: 1000,
  /** 测试可注入的项目根解析器：(body) => Promise<string> */
  resolveRoot: null,
};

/** 测试注入假引擎桥（不碰真实 GPU / 模型）；传 {} 恢复真实实现。 */
export function setDubScriptTestHooks(next = {}) {
  hooks = {
    bridge: next.bridge ?? defaultBridge(),
    pollMs: next.pollMs ?? 1000,
    resolveRoot: next.resolveRoot ?? null,
  };
}

export function resetDubScriptForTest() {
  runs.clear();
  batchChain = Promise.resolve();
  setDubScriptTestHooks({});
}

/** 进程内调用 localModelsRoute（不经过网络回环），把 HttpError 转成 { status, body }。 */
async function callLocalModels(parts, body) {
  const req = Object.assign(
    Readable.from(body !== undefined ? [Buffer.from(JSON.stringify(body))] : []),
    { method: body !== undefined ? 'POST' : 'GET', url: `/api/local-models/${parts.join('/')}`, headers: { 'content-type': 'application/json' } },
  );
  let status = 200;
  let payload = '';
  const res = {
    writableEnded: false,
    writeHead(code) { status = code; },
    end(chunk) { if (chunk) payload += Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk); this.writableEnded = true; },
    once() {},
    on() {},
  };
  try {
    await localModelsRoute(req, res, parts);
  } catch (e) {
    const err = /** @type {any} */ (e);
    return { status: err?.status ?? 500, body: { error: err?.message ?? String(e), ...(err?.extra && typeof err.extra === 'object' ? err.extra : {}) } };
  }
  let parsed = {};
  try { parsed = payload ? JSON.parse(payload) : {}; } catch { parsed = { error: payload }; }
  return { status, body: parsed };
}

async function defaultStart(body) { return callLocalModels(['generate'], body); }
async function defaultStatus(taskId) { return callLocalModels(['runs', encodeURIComponent(taskId)], undefined); }
async function defaultCancel(taskId) { return callLocalModels(['generate', 'cancel'], { taskId }); }

/** 测试辅助：直接进程内请求可跳过这里；给 HTTP 测试用的工具不依赖它。 */
export function dubScriptHooks() { return hooks; }

const runs = new Map();
/** @type {Promise<void>} */
let batchChain = Promise.resolve();

const sleep = (ms) => new Promise((done) => { setTimeout(done, ms); });
const rid = (prefix) => `${prefix}-${Date.now().toString(36)}-${randomBytes(3).toString('hex')}`;

function pruneRuns(now = Date.now()) {
  for (const [id, run] of runs) {
    if (run.state !== 'running' && run.finishedAt && now - run.finishedAt > RUN_TTL_MS) runs.delete(id);
  }
}

function publicRow(row) {
  return {
    rowId: row.rowId,
    text: row.text,
    voiceId: row.voiceId,
    ...(row.speed != null ? { speed: row.speed } : {}),
    status: row.status,
    ...(row.path ? { path: row.path } : {}),
    ...(row.saved ? { saved: row.saved } : {}),
    ...(row.durationMs != null ? { durationMs: row.durationMs } : {}),
    ...(row.error ? { error: row.error } : {}),
    attempts: row.attempts,
  };
}

export function publicRun(run) {
  const summary = { total: run.rows.length, queued: 0, running: 0, done: 0, failed: 0, cancelled: 0 };
  for (const row of run.rows) summary[row.status] = (summary[row.status] ?? 0) + 1;
  return {
    id: run.id,
    model: run.model,
    state: run.state,
    cancelRequested: run.cancelRequested,
    createdAt: run.createdAt,
    updatedAt: run.updatedAt,
    ...(run.finishedAt ? { finishedAt: run.finishedAt } : {}),
    summary,
    rows: run.rows.map(publicRow),
  };
}

async function resolveRoot(body) {
  if (hooks.resolveRoot) return hooks.resolveRoot(body);
  const folder = typeof body?.folder === 'string' ? body.folder.trim() : '';
  if (folder) {
    const root = resolve(folder);
    const st = await stat(root).catch(() => null);
    if (!st?.isDirectory()) throw new HttpError(400, 'folder: 这个项目文件夹不存在。', { code: 'project-missing' });
    return root;
  }
  const projectId = typeof body?.projectId === 'string' ? body.projectId.trim() : '';
  if (projectId) {
    const project = await projectById(projectId).catch(() => null);
    if (!project?.path) throw new HttpError(404, '找不到这个项目。', { code: 'project-missing' });
    return resolve(project.path);
  }
  throw new HttpError(400, 'folder or projectId: 缺少配音所在的项目。', { code: 'project-missing' });
}

/** SRT 时间戳（HH:MM:SS,mmm）。 */
export function srtTime(seconds) {
  const totalMs = Number.isFinite(seconds) ? Math.max(0, Math.round(seconds * 1000)) : 0;
  const ms = totalMs % 1000;
  const totalS = Math.floor(totalMs / 1000);
  const p = (n, w = 2) => String(n).padStart(w, '0');
  return `${p(Math.floor(totalS / 3600))}:${p(Math.floor(totalS / 60) % 60)}:${p(totalS % 60)},${p(ms, 3)}`;
}

/** 校验并规范化字幕 cues：空集合、非有限数字、空文本一律拒绝（400）。 */
export function normalizeCues(raw) {
  if (!Array.isArray(raw) || !raw.length) throw new HttpError(400, 'cues: 至少要有一句字幕。', { code: 'cues-empty' });
  if (raw.length > 2000) throw new HttpError(400, 'cues: 一次最多 2000 句字幕。', { code: 'cues-too-many' });
  const out = [];
  for (let i = 0; i < raw.length; i++) {
    const c = raw[i] ?? {};
    const startSec = Number(c.startSec);
    const endSec = Number(c.endSec);
    const text = typeof c.text === 'string' ? c.text.trim() : '';
    if (!Number.isFinite(startSec) || startSec < 0 || !Number.isFinite(endSec)) {
      throw new HttpError(400, `第 ${i + 1} 句字幕的时间无效。`, { code: 'cue-time-bad' });
    }
    if (!text) throw new HttpError(400, `第 ${i + 1} 句字幕的文本为空。`, { code: 'cue-text-empty' });
    out.push({ startSec, endSec: Math.max(startSec + 0.05, endSec), text: text.slice(0, MAX_TEXT) });
  }
  return out;
}

/** 序列化为标准 SRT 文件文本。 */
export function buildSrt(cues) {
  return cues.map((c, i) => `${i + 1}\n${srtTime(c.startSec)} --> ${srtTime(c.endSec)}\n${c.text}`).join('\n\n') + '\n';
}

async function freeCaptionBase(root, rawName) {
  const clean = (typeof rawName === 'string' && rawName.trim() ? rawName.trim() : '多人配音')
    .replace(/[\\/:*?"<>|\u0000-\u001f]+|^\.+/g, '-').slice(0, 60) || '多人配音';
  const free = async (base) => {
    const check = async (ext) => { try { await stat(join(root, 'captions', `${base}${ext}`)); return true; } catch { return false; } };
    return !(await check('.vtt')) && !(await check('.srt'));
  };
  let base = clean;
  for (let n = 2; !(await free(base)); n++) base = `${clean}-${n}`;
  return base;
}

/** 同时写出时间轴字幕轨用的 .vtt 与给用户的 .srt 实体文件，均落在 <项目>/captions/ 下。 */
export async function writeScriptCaptionFiles(root, name, cuesInput) {
  const cues = normalizeCues(cuesInput);
  const srtText = buildSrt(cues);
  const vttText = importedVtt(srtText);
  if (!vttText) throw new HttpError(400, '字幕内容无法转换为时间轴字幕轨格式。', { code: 'vtt-build-failed' });
  const base = await freeCaptionBase(root, name);
  const vttSrc = `captions/${base}.vtt`;
  const srtSrc = `captions/${base}.srt`;
  const vttFile = inside(root, vttSrc);
  const srtFile = inside(root, srtSrc);
  await mkdir(dirname(vttFile), { recursive: true });
  await writeAtomic(vttFile, vttText, 'utf8');
  await writeAtomic(srtFile, srtText, 'utf8');
  return { vttSrc, srtSrc, text: vttText, srtText, cueCount: cues.length };
}

function normalizeScriptRows(rawRows) {
  if (!Array.isArray(rawRows) || !rawRows.length) throw new HttpError(400, 'rows: 至少要有一句配音台词。', { code: 'rows-empty' });
  if (rawRows.length > MAX_ROWS) throw new HttpError(400, `rows: 一批最多 ${MAX_ROWS} 句。`, { code: 'rows-too-many' });
  const seen = new Set();
  const out = [];
  for (let i = 0; i < rawRows.length; i++) {
    const r = rawRows[i] ?? {};
    const text = typeof r.text === 'string' ? r.text.trim() : '';
    if (!text) throw new HttpError(400, `第 ${i + 1} 行台词为空。`, { code: 'row-text-empty', rowIndex: i });
    if (text.length > MAX_TEXT) throw new HttpError(400, `第 ${i + 1} 行台词超过 ${MAX_TEXT} 字。`, { code: 'row-text-too-long', rowIndex: i });
    const voiceId = typeof r.voiceId === 'string' ? r.voiceId.trim() : '';
    if (!voiceId) throw new HttpError(400, `第 ${i + 1} 行还没有绑定克隆音色。`, { code: 'row-voice-missing', rowIndex: i });
    if (!voiceSamplePath(voiceId)) throw new HttpError(400, `第 ${i + 1} 行绑定的音色不在音色库里或样本文件缺失。`, { code: 'voice-missing', rowIndex: i });
    let rowId = typeof r.rowId === 'string' && r.rowId.trim() ? r.rowId.trim().slice(0, 80) : `row-${i + 1}`;
    while (seen.has(rowId)) rowId = `${rowId}-x`;
    seen.add(rowId);
    const speedNum = Number(r.speed);
    const speed = Number.isFinite(speedNum) && speedNum >= 0.5 && speedNum <= 2 ? speedNum : undefined;
    out.push({ rowId, text, voiceId, ...(speed != null ? { speed } : {}), status: 'queued', attempts: 0 });
  }
  return out;
}

async function measureWavMs(root, relPath, fallbackSec) {
  if (typeof fallbackSec === 'number' && Number.isFinite(fallbackSec) && fallbackSec > 0) return Math.round(fallbackSec * 1000);
  try {
    const bytes = await readFile(inside(root, relPath));
    const sec = wavSeconds(bytes);
    return sec && sec > 0 ? Math.round(sec * 1000) : null;
  } catch { return null; }
}

async function executeRow(run, row) {
  if (run.cancelRequested) { row.status = 'cancelled'; return; }
  row.status = 'running';
  row.error = undefined;
  row.attempts += 1;
  run.updatedAt = Date.now();
  const taskId = `dub-${run.id}-${row.rowId}-${row.attempts}`.replace(/[^a-zA-Z0-9_-]/g, '-');
  row.taskId = taskId;

  try {
    const started = await hooks.bridge.start({
      taskId,
      folder: run.root,
      verb: 'tts',
      model: run.model,
      text: row.text,
      voice: row.voiceId,
      ...(row.speed != null ? { speed: row.speed } : {}),
    });
    if (run.cancelRequested) {
      await hooks.bridge.cancel(taskId).catch(() => {});
      await settleAfterCancel(taskId);
      row.status = 'cancelled';
      return;
    }
    if (started.status !== 202 && started.status !== 200) {
      throw new Error(started.body?.error || `HTTP ${started.status}`);
    }

    for (;;) {
      await sleep(hooks.pollMs);
      const st = await hooks.bridge.status(taskId).catch(() => ({ body: { state: 'running' } }));
      const state = st?.body?.state;
      if (run.cancelRequested) {
        if (state === 'running') {
          await hooks.bridge.cancel(taskId).catch(() => {});
          await settleAfterCancel(taskId);
        }
        row.status = 'cancelled';
        return;
      }
      if (state === 'running') continue;
      if (state === 'done') {
        const result = st.body.result ?? {};
        const path = typeof result.path === 'string' ? result.path.trim() : '';
        if (!path) throw new Error('引擎完成了但没有给出音频文件路径。');
        row.path = path;
        if (typeof result.saved === 'string' && result.saved) row.saved = result.saved;
        row.durationMs = await measureWavMs(run.root, path, result.seconds);
        row.status = 'done';
        row.error = undefined;
        return;
      }
      if (state === 'failed') {
        throw new Error(st.body.error?.message || '这句配音生成失败。');
      }
      throw new Error('这次配音任务已过期或被清理，请重试这一句。');
    }
  } catch (e) {
    row.status = run.cancelRequested ? 'cancelled' : 'failed';
    row.error = e instanceof Error && e.message ? e.message : String(e);
  } finally {
    row.taskId = undefined;
    run.updatedAt = Date.now();
  }
}

async function settleAfterCancel(taskId) {
  const deadline = Date.now() + CANCEL_SETTLE_MS;
  while (Date.now() < deadline) {
    const st = await hooks.bridge.status(taskId).catch(() => null);
    if (!st || st.body?.state !== 'running') return;
    await sleep(Math.min(500, hooks.pollMs));
  }
}

async function runRows(run, rowIds) {
  const only = rowIds ? new Set(rowIds) : null;
  try {
    for (const row of run.rows) {
      if (only && !only.has(row.rowId)) continue;
      if (row.status === 'running') continue;
      if (run.cancelRequested) {
        if (row.status === 'queued') row.status = 'cancelled';
        continue;
      }
      // 普通开跑只跑 queued；retry 调用前已把目标行重置成 queued，这里统一只消费 queued，绝不重复跑已 done 的行
      if (row.status !== 'queued') continue;
      await executeRow(run, row);
    }
  } finally {
    run.state = run.cancelRequested ? 'cancelled' : 'done';
    run.finishedAt = Date.now();
    run.updatedAt = Date.now();
  }
}

function enqueueBatch(run, rowIds) {
  const next = batchChain.then(() => runRows(run, rowIds), () => runRows(run, rowIds));
  batchChain = next.then(() => undefined, () => undefined);
  return next;
}

function findRun(id) {
  const run = runs.get(id);
  if (!run) throw new HttpError(404, '配音批次不存在或已过期。', { code: 'run-not-found' });
  return run;
}

export async function dubScriptRoute(req, res, parts) {
  pruneRuns();
  if (parts.length === 1 && parts[0] === 'runs' && req.method === 'POST') {
    const body = await readJson(req);
    const root = await resolveRoot(body);
    const model = typeof body?.model === 'string' && body.model.trim() ? body.model.trim().slice(0, 200) : 'breeze_tts_2';
    const rows = normalizeScriptRows(body?.rows);
    const run = {
      id: rid('dsrun'),
      root,
      model,
      rows,
      state: 'running',
      cancelRequested: false,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      finishedAt: null,
    };
    runs.set(run.id, run);
    enqueueBatch(run, null);
    return json(res, 202, { run: publicRun(run) });
  }

  if (parts.length === 2 && parts[0] === 'runs' && req.method === 'GET') {
    const run = findRun(parts[1]);
    return json(res, 200, { run: publicRun(run) });
  }

  if (parts.length === 3 && parts[0] === 'runs' && parts[2] === 'cancel' && req.method === 'POST') {
    const run = findRun(parts[1]);
    if (run.state === 'running') {
      run.cancelRequested = true;
      run.updatedAt = Date.now();
      for (const row of run.rows) if (row.status === 'queued') row.status = 'cancelled';
      const active = run.rows.find((r) => r.status === 'running' && r.taskId);
      if (active?.taskId) await hooks.bridge.cancel(active.taskId).catch(() => {});
    }
    return json(res, 200, { run: publicRun(run) });
  }

  if (parts.length === 3 && parts[0] === 'runs' && parts[2] === 'retry' && req.method === 'POST') {
    const run = findRun(parts[1]);
    const body = await readJson(req).catch(() => ({}));
    const asked = Array.isArray(body?.rowIds) ? new Set(body.rowIds.map(String)) : null;
    const targets = run.rows.filter((r) => {
      if (r.status === 'running' || r.status === 'queued') return false;
      return asked ? asked.has(r.rowId) : (r.status === 'failed' || r.status === 'cancelled');
    });
    if (asked && !targets.length) {
      const busy = run.rows.some((r) => asked.has(r.rowId) && (r.status === 'running' || r.status === 'queued'));
      if (busy) throw new HttpError(409, '要重试的行正在生成中。', { code: 'row-busy' });
    }
    if (targets.length) {
      run.cancelRequested = false;
      run.state = 'running';
      run.finishedAt = null;
      run.updatedAt = Date.now();
      for (const row of targets) { row.status = 'queued'; row.error = undefined; }
      enqueueBatch(run, targets.map((r) => r.rowId));
    }
    return json(res, 200, { run: publicRun(run) });
  }

  if (parts.length === 1 && parts[0] === 'captions' && req.method === 'POST') {
    const body = await readJson(req);
    const root = await resolveRoot(body);
    const made = await writeScriptCaptionFiles(root, body?.name, body?.cues);
    return json(res, 200, { ok: true, ...made });
  }

  if (parts.length === 1 && parts[0] === 'srt-file' && req.method === 'GET') {
    const url = new URL(req.url ?? '/', 'http://studio');
    const src = url.searchParams.get('src') ?? '';
    if (!/^captions\/[^/\\]+\.srt$/i.test(src)) throw new HttpError(400, 'src: 只能是 captions/ 下的 .srt 文件。');
    const root = await resolveRoot({ folder: url.searchParams.get('folder') || undefined, projectId: url.searchParams.get('projectId') || undefined });
    const file = inside(root, src);
    const bytes = await readFile(file).catch(() => null);
    if (!bytes) throw new HttpError(404, 'SRT 文件不存在。');
    const filename = src.split('/').pop() || 'subtitles.srt';
    res.writeHead(200, {
      'content-type': 'application/x-subrip; charset=utf-8',
      'content-length': String(bytes.length),
      'cache-control': 'no-store',
      'content-disposition': `attachment; filename="subtitles.srt"; filename*=UTF-8''${encodeURIComponent(filename)}`,
    });
    res.end(bytes);
    return;
  }

  throw new HttpError(404, 'no such dub-script route');
}
