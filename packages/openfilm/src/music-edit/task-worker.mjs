// @ts-check
/**
 * Background thread for AI music editor's CPU-heavy work: musicfit decode + analyze(),
 * SCNet vocal separation (when requested) and planAll(). Runs off the Studio HTTP thread so
 * timeline playback, autosave and task polling stay responsive while a song is analyzed.
 *
 * Cancellation from the caller is `worker.terminate()` (see worker-client.mjs): sync DSP loops
 * cannot poll AbortSignal, and killing the thread also stops native ONNX inference immediately.
 */
import { parentPort } from 'node:worker_threads';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { hydrateAnalysis, packAnalysis, planAll, useStudioFfmpeg } from './index.mjs';
import { vocalProfile } from './vocal.mjs';

const require = createRequire(import.meta.url);
const HERE = dirname(fileURLToPath(import.meta.url));
const ENGINE_DIR = join(HERE, 'engine');
const { decode } = require(join(ENGINE_DIR, 'audio.js'));
const { analyze } = require(join(ENGINE_DIR, 'analyze.js'));

/** @param {string|number} id @param {number} progress @param {string} message */
const progress = (id, progressValue, message) => {
  parentPort?.postMessage({ id, type: 'progress', progress: progressValue, message });
};

/** @param {any} msg */
async function run(msg) {
  if (msg.op === 'analyze') {
    useStudioFfmpeg();
    progress(msg.id, 0.01, '正在听这首歌…');
    const mono = await decode(msg.file, { rate: 24000, channels: 1 });
    progress(msg.id, 0.08, '正在分析节拍与段落…');
    const analysis = analyze(mono, {});
    return packAnalysis(analysis);
  }
  if (msg.op === 'vocal') {
    const analysis = hydrateAnalysis(msg.packed);
    try {
      const vocal = await vocalProfile(msg.file, analysis, {
        ...(msg.model ? { model: msg.model } : {}),
        ...(msg.root ? { root: msg.root } : {}),
        onProgress: (/** @type {number} */ p, /** @type {string} */ message) => {
          progress(msg.id, 0.1 + 0.85 * p, message);
        },
      });
      if (vocal) analysis.vocal = vocal;
    } catch (e) {
      analysis.warnings = [...(analysis.warnings ?? []), `人声连续性暂不可用：${e instanceof Error ? e.message : String(e)}`];
    }
    return packAnalysis(analysis);
  }
  if (msg.op === 'plan') {
    const analysis = hydrateAnalysis(msg.packed);
    return planAll(analysis, msg.targetMs, { vocal: msg.vocal !== false, exact: msg.exact === true });
  }
  throw new Error(`unknown music worker op: ${msg.op}`);
}

parentPort?.on('message', async (/** @type {any} */ msg) => {
  if (!msg || typeof msg.id !== 'number') return;
  try {
    const result = await run(msg);
    parentPort?.postMessage({ id: msg.id, type: 'result', ok: true, result });
  } catch (e) {
    parentPort?.postMessage({
      id: msg.id,
      type: 'result',
      ok: false,
      error: e instanceof Error ? e.message : String(e),
      code: /** @type {{ code?: string }} */ (e)?.code,
    });
  }
});
