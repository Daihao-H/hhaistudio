// @ts-check
/**
 * A picture's background taken out on this computer: BiRefNet Lite finds what the picture is of, at 512 × 512 on the
 * library's WebAssembly onnxruntime (local-asr.mjs RUNTIME), and the mask it gives, scaled back to the picture's own
 * size, becomes the alpha of a PNG of the whole picture. ffmpeg reads and writes the pictures. Nothing is sent anywhere.
 */
import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { modelFile } from './local-models.mjs';
import { RUNTIME, runtimeFolder, threads } from './local-asr.mjs';
import { ffmpegPrograms } from './ffmpeg-bin.mjs';
import { LocalError } from './local-errors.mjs';

const run = promisify(execFile);
/** The side the model looks at the picture in. */
const SIDE = 512;
/**
 * The longest side a picture may have. Bigger than this is refused with a reason: the model only ever sees a 512 × 512
 * copy, but the alpha is merged onto the picture at its own size, and a picture that big costs a lot of memory for no
 * gain a person can see.
 */
const MAX_SIDE = 8192;
const MEAN = [0.485, 0.456, 0.406];
const STD = [0.229, 0.224, 0.225];

/**
 * The picture `src` as a PNG at `out`, its background transparent, by the model `id`. Returns its width and height,
 * and how much of it was kept (0 to 1: none means the model found nothing it is of).
 *
 * `feather` (0 to 0.1, a share of the picture's width) blurs the mask before it becomes the alpha, so the edge is soft
 * rather than a step. `onProgress` is told where the run is, its percentages never going back.
 * @param {string} id @param {string} src @param {string} out
 * @param {{ feather?: number, onProgress?: (phase: 'download' | 'analyse', pct: number) => void }} [options]
 */
export async function cutout(id, src, out, { feather = 0, onProgress = () => {} } = {}) {
  const soft = Math.min(0.1, Math.max(0, Number(feather) || 0));
  onProgress('download', 0);
  /* 应用自带的 ffmpeg 先找（正式安装目录里没有 PATH 上的 ffmpeg） */
  const bin = ffmpegPrograms();
  const { stdout: probe } = await run(bin.ffprobe, ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', src])
    .catch(() => { throw new LocalError('sample-bad', '这张图片读不出来（可能不是图片，或者已经损坏）。', '换一张 png、jpg 或 webp 试试。'); });
  const [width, height] = probe.trim().split(',').map(Number);
  if (!width || !height) throw new LocalError('sample-bad', '这张图片读不出来（可能不是图片，或者已经损坏）。', '换一张 png、jpg 或 webp 试试。');
  if (Math.max(width, height) > MAX_SIDE) {
    throw new LocalError('sample-bad', `这张图片有 ${width}×${height}，太大了。`, `先把长边缩到 ${MAX_SIDE} 像素以内再抠。`);
  }
  /* the model is on this computer already (the library put it there): nothing to download, but the run is at its start */
  onProgress('download', 100);
  onProgress('analyse', 5);
  const { stdout: rgb } = await run(bin.ffmpeg, ['-v', 'error', '-nostdin', '-i', src, '-frames:v', '1', '-vf', `scale=${SIDE}:${SIDE}:flags=bicubic`, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'],
    { encoding: 'buffer', maxBuffer: 16 << 20 });
  onProgress('analyse', 20);

  const ort = await import(pathToFileURL(modelFile(RUNTIME)).href);
  ort.env.wasm.wasmPaths = runtimeFolder();
  ort.env.wasm.numThreads = threads();
  /* its notes on how it optimized the graph are not ours to print */
  ort.env.logLevel = 'error';
  onProgress('analyse', 35);
  const session = await ort.InferenceSession.create(readFileSync(modelFile(`models/${id}/model.onnx`)), { logSeverityLevel: 3 });
  const n = SIDE * SIDE;
  const input = new Float32Array(3 * n);
  for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) input[c * n + i] = (rgb[i * 3 + c] / 255 - MEAN[c]) / STD[c];
  const result = await session.run({ [session.inputNames[0]]: new ort.Tensor('float32', input, [1, 3, SIDE, SIDE]) });
  const logits = /** @type {Float32Array} */ (result[session.outputNames[0]].data);
  onProgress('analyse', 70);

  const mask = Buffer.alloc(n);
  let kept = 0;
  for (let i = 0; i < n; i++) {
    const a = 1 / (1 + Math.exp(-logits[i]));
    mask[i] = Math.round(a * 255);
    kept += a;
  }
  onProgress('analyse', 85);
  /* the mask is blurred at the picture's own size, by a share of its width: the edge softens, the inside stays solid */
  const soften = soft > 0 ? `,gblur=sigma=${Math.max(0.3, soft * width).toFixed(2)}:steps=1` : '';
  await new Promise((done, fail) => {
    const proc = execFile(bin.ffmpeg, ['-v', 'error', '-nostdin', '-y', '-i', src, '-f', 'rawvideo', '-pix_fmt', 'gray', '-s', `${SIDE}x${SIDE}`, '-i', '-',
      '-filter_complex', `[1:v]scale=${width}:${height}:flags=bicubic${soften}[m];[0:v]format=rgba[c];[c][m]alphamerge`, '-frames:v', '1', out],
    (e) => (e ? fail(e) : done(undefined)));
    proc.stdin?.end(mask);
  });
  onProgress('analyse', 100);
  return { width, height, kept: Math.round((kept / n) * 1000) / 1000 };
}
