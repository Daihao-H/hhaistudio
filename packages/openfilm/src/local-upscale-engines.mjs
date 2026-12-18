// @ts-check
/**
 * 本机 ComfyUI 的超分通路：RelayVSR（一步 Wan 关键帧 + 逐帧小 transformer，ComfyUI 内核自带节点）与
 * Kandinsky SR 2.0（ImageSR 2.0 / VSR 2.0，走 ComfyUI-KandinskySR 自定义节点）。
 *
 * 两条通路都在 `F:\超分模型` 这一套 ComfyUI 目录结构下取权重（extra_model_paths.yaml 的 `hhaistudio_sr` 段）：
 *   diffusion_models/RelayVSR/*、vae/RelayVSR/*、diffusion_models/kandinsky-sr/*、vae/kandinsky-sr/*、
 *   latent_upscale_models/kandinsky-sr/*、vae/ae.safetensors（FLUX.1 VAE，ImageSR 要用）。
 *
 * 工作流都是 ComfyUI 的 API 格式（`/prompt` 直接吃的那种），节点 id 固定，进度按它们报：
 *   RelayVSR   采样 8、解码 10、保存 11（视频时保存换 14）
 *   Kandinsky  放大 4、保存 5（视频时保存换 6）
 */

export const RELAY_ID = 'relayvsr_int8';
export const RELAY_NAME = 'RelayVSR INT8';
export const RELAY_LICENSE = 'Apache-2.0（kopperx/RelayVSR，权重由 ComfyUI 官方镜像发布）';
export const RELAY_SOURCE = 'https://hf-mirror.com/Comfy-Org/RelayVSR';

export const KANDINSKY_ID = 'kandinsky_sr2_int8';
export const KANDINSKY_NAME = 'Kandinsky SR 2.0 INT8';
export const KANDINSKY_LICENSE = 'MIT（kandinskylab · 节点 PedroMarinhoDev/ComfyUI-KandinskySR）';
export const KANDINSKY_SOURCE = 'https://hf-mirror.com/PedroMarinhoDev/Kandinsky-SR-ComfyUI';

/** 放大倍数：两台引擎都只做 2× 与 4× */
export const UPSCALE_SCALES = /** @type {const} */ ([2, 4]);

/** 每条通路的文件名（相对 `F:\超分模型`，ComfyUI 的目录结构） */
export const UPSCALE_FILES = /** @type {{ relay: Record<string, string>, kandinsky: Record<string, string> }} */ ({
  relay: {
    x2: 'diffusion_models\\RelayVSR\\relayvsr_x2_lightx2v_int8_convrot.safetensors',
    x4: 'diffusion_models\\RelayVSR\\relayvsr_x4_int8_convrot.safetensors',
    vaeX2: 'vae\\RelayVSR\\relayvsr_flash_vae_x2_fp32.safetensors',
    vaeX4: 'vae\\RelayVSR\\relayvsr_flash_vae_x4_fp32.safetensors',
  },
  kandinsky: {
    image: 'diffusion_models\\kandinsky-sr\\kandinsky_image_sr_2.0_int8_convrot.safetensors',
    vsr: 'diffusion_models\\kandinsky-sr\\kandinsky6_vsr_2.0_distilled2steps_int8_convrot.safetensors',
    kvae: 'vae\\kandinsky-sr\\kandinsky_kvae_3d_2.0_t4s16_bf16.safetensors',
    ae: 'vae\\ae.safetensors',
    upX2: 'latent_upscale_models\\kandinsky-sr\\kandinsky6_sr_latent_upscaler_x2_bf16.safetensors',
    upX4: 'latent_upscale_models\\kandinsky-sr\\kandinsky6_sr_latent_upscaler_x4_bf16.safetensors',
  },
});

/** 权重在 ComfyUI 里点名的写法：去掉 `models` 根下的那一层类别目录（`vae\…` → `…`），
 *  子目录与反斜杠保留——ComfyUI 的名单就是用 os.sep 拼的，改成斜杠会被「Value not in list」挡下 */
const comfyName = (/** @type {string} */ rel) => rel.replace(/^(diffusion_models|vae|latent_upscale_models|text_encoders|loras)\\/, '');

/**
 * 一台引擎要的几个文件在不在。`want` 给了就只查那几个（比如 x2 只查 x2 的 DiT 与 VAE）。
 * @param {string} root @param {(at: string) => { size: number } | null} [inspect] @param {string[]} [want]
 */
export function upscaleWeightsAt(root, inspect, want = undefined) {
  const all = { ...UPSCALE_FILES.relay, ...UPSCALE_FILES.kandinsky };
  const keys = want?.length ? want : Object.keys(all);
  /** @type {Record<string, string>} */
  const found = {};
  const missing = [];
  for (const key of keys) {
    const rel = all[key];
    if (!rel) continue;
    const at = `${root}\\${rel}`;
    const seen = inspect ? inspect(at) : null;
    if (seen && seen.size > 1024 * 1024) found[key] = at;
    else missing.push({ key, file: rel, at, wrongSize: seen?.size ?? null });
  }
  return { root, found, missing };
}

/**
 * 这次要用的文件：引擎 + 倍数决定，缺哪个就必须缺。
 * @param {'relay' | 'kandinsky'} engine @param {number} scale
 */
export function upscaleWantedFiles(engine, scale) {
  const x = scale === 2 ? 'x2' : 'x4';
  if (engine === 'relay') return [x, scale === 2 ? 'vaeX2' : 'vaeX4'];
  return scale === 2 ? ['image', 'ae', 'upX2'] : ['image', 'ae', 'upX4'];
}

/** 倍数收敛到 2 或 4 */
export const scaleOf = (/** @type {unknown} */ raw) => (Math.round(Number(raw)) === 4 ? 4 : 2);

/**
 * RelayVSR 的单图（或一帧）放大：LoadImage → 条件（关键帧 latent）→ 1 步采样 → VSRDecode 还原细节。
 * 官方口径：1 步、cfg 1（BasicGuider 不含 cfg，本身就是 1）。采样节点 8、解码 10、保存 11。
 * @param {{ image: string, scale?: number, detail?: number, seed?: number }} asked
 */
export function buildRelayVsrImageWorkflow({ image, scale = 2, detail = 1, seed = -1 }) {
  const x = scaleOf(scale);
  const chosen = seed === undefined || seed === null || Number(seed) < 0 ? Math.floor(Math.random() * 2 ** 31) : Math.trunc(Number(seed));
  /** @type {Record<string, { class_type: string, inputs: Record<string, unknown> }>} */
  const nodes = {
    '1': { class_type: 'LoadImage', inputs: { image } },
    '2': { class_type: 'UNETLoader', inputs: { unet_name: comfyName(UPSCALE_FILES.relay[x === 2 ? 'x2' : 'x4']), weight_dtype: 'default' } },
    '3': { class_type: 'RelayVSRConditioning', inputs: { model: ['2', 0], images: ['1', 0] } },
    '4': { class_type: 'RandomNoise', inputs: { noise_seed: chosen } },
    '5': { class_type: 'KSamplerSelect', inputs: { sampler_name: 'euler' } },
    '6': { class_type: 'BasicScheduler', inputs: { model: ['2', 0], scheduler: 'simple', steps: 1, denoise: 1 } },
    '7': { class_type: 'BasicGuider', inputs: { model: ['2', 0], conditioning: ['3', 0] } },
    '8': { class_type: 'SamplerCustomAdvanced', inputs: { noise: ['4', 0], guider: ['7', 0], sampler: ['5', 0],
      sigmas: ['6', 0], latent_image: ['3', 1] } },
    '9': { class_type: 'VAELoader', inputs: { vae_name: comfyName(UPSCALE_FILES.relay[x === 2 ? 'vaeX2' : 'vaeX4']) } },
    '10': { class_type: 'VSRDecode', inputs: { vae: ['9', 0], samples: ['8', 0], images: ['1', 0], detail: Math.max(0, Math.min(1, Number(detail))) } },
    '11': { class_type: 'SaveImage', inputs: { images: ['10', 0], filename_prefix: 'hhai-vsr/image' } },
  };
  return { seed: chosen, prompt: nodes, scale: x, samplerNode: '8', decodeNode: '10', saveNode: '11' };
}

/**
 * RelayVSR 的视频放大：LoadVideo → 取帧 → 同一套条件/采样 → 解码 → 拼回视频。
 * 帧序列越长越慢（每 15 帧才过一次模型，解码还原全部帧）。采样 8、解码 10、保存 14。
 * @param {{ video: string, scale?: number, detail?: number, seed?: number, fps?: number }} asked
 */
export function buildRelayVsrVideoWorkflow({ video, scale = 2, detail = 1, seed = -1, fps = 0 }) {
  const x = scaleOf(scale);
  const chosen = seed === undefined || seed === null || Number(seed) < 0 ? Math.floor(Math.random() * 2 ** 31) : Math.trunc(Number(seed));
  /** @type {Record<string, { class_type: string, inputs: Record<string, unknown> }>} */
  const nodes = {
    '1': { class_type: 'LoadVideo', inputs: { file: video } },
    '2': { class_type: 'UNETLoader', inputs: { unet_name: comfyName(UPSCALE_FILES.relay[x === 2 ? 'x2' : 'x4']), weight_dtype: 'default' } },
    '3': { class_type: 'GetVideoComponents', inputs: { video: ['1', 0] } },
    '4': { class_type: 'RelayVSRConditioning', inputs: { model: ['2', 0], images: ['3', 0] } },
    '5': { class_type: 'RandomNoise', inputs: { noise_seed: chosen } },
    '6': { class_type: 'KSamplerSelect', inputs: { sampler_name: 'euler' } },
    '7': { class_type: 'BasicScheduler', inputs: { model: ['2', 0], scheduler: 'simple', steps: 1, denoise: 1 } },
    '8': { class_type: 'BasicGuider', inputs: { model: ['2', 0], conditioning: ['4', 0] } },
    '11': { class_type: 'SamplerCustomAdvanced', inputs: { noise: ['5', 0], guider: ['8', 0], sampler: ['6', 0],
      sigmas: ['7', 0], latent_image: ['4', 1] } },
    '9': { class_type: 'VAELoader', inputs: { vae_name: comfyName(UPSCALE_FILES.relay[x === 2 ? 'vaeX2' : 'vaeX4']) } },
    '10': { class_type: 'VSRDecode', inputs: { vae: ['9', 0], samples: ['11', 0], images: ['3', 0], detail: Math.max(0, Math.min(1, Number(detail))) } },
    '12': { class_type: 'CreateVideo', inputs: { images: ['10', 0], fps: Number(fps) > 0 ? Number(fps) : 24 } },
    '14': { class_type: 'SaveVideo', inputs: { video: ['12', 0], filename_prefix: 'hhai-vsr/video', format: 'auto', codec: 'auto' } },
  };
  return { seed: chosen, prompt: nodes, scale: x, samplerNode: '11', decodeNode: '10', saveNode: '14' };
}

/**
 * Kandinsky ImageSR 2.0：一张图，按 1024 输出像素切块、每块一步，25% 重叠后混合。节点 4 放大、5 保存。
 * `kernels`: fast（融合核，RTX 30 系以上）/ exact（参考实现的算子，任何卡都能跑）。
 * @param {{ image: string, scale?: number, creativity?: number, kernels?: 'fast' | 'exact', tileBatch?: number }} asked
 */
export function buildKandinskyImageWorkflow({ image, scale = 2, creativity = 4, kernels = 'fast', tileBatch = 1 }) {
  const x = scaleOf(scale);
  /** @type {Record<string, { class_type: string, inputs: Record<string, unknown> }>} */
  const nodes = {
    '1': { class_type: 'KandinskyImageSRLoader', inputs: { model: comfyName(UPSCALE_FILES.kandinsky.image) } },
    '2': { class_type: 'VAELoader', inputs: { vae_name: comfyName(UPSCALE_FILES.kandinsky.ae) } },
    '3': { class_type: 'LoadImage', inputs: { image } },
    '4': { class_type: 'KandinskyImageSRUpscale', inputs: { model: ['1', 0], vae: ['2', 0], image: ['3', 0],
      scale: `${x}x`, creativity: Math.max(0, Math.min(8, Math.round(Number(creativity) || 0))),
      tile_batch_size: Math.max(1, Math.round(Number(tileBatch) || 1)), kernels: kernels === 'exact' ? 'exact' : 'fast' } },
    '5': { class_type: 'SaveImage', inputs: { images: ['4', 0], filename_prefix: 'hhai-vsr/kandinsky-image' } },
  };
  return { prompt: nodes, scale: x, samplerNode: '4', decodeNode: '4', saveNode: '5' };
}

/**
 * Kandinsky 6.0 VSR 2.0：一段视频按 512×768 的输出块切开，KVAE 编码 → latent 上采样 → 两步 DiT → KVAE 解码 → 汉宁窗混合。
 * `kernels`: fast 需要 RTX 30 系以上（Triton）；不满足时用 exact。
 * @param {{ video: string, scale?: number, seed?: number, kernels?: 'fast' | 'exact', stitch?: 'pixels' | 'latent', overlap?: number, fps?: number }} asked
 */
export function buildKandinskyVideoWorkflow({ video, scale = 2, seed = 42, kernels = 'fast', stitch = 'pixels', overlap = 0.2, fps = 24 }) {
  const x = scaleOf(scale);
  const chosen = seed === undefined || seed === null || Number(seed) < 0 ? Math.floor(Math.random() * 2 ** 31) : Math.trunc(Number(seed));
  /** @type {Record<string, { class_type: string, inputs: Record<string, unknown> }>} */
  const nodes = {
    '1': { class_type: 'LoadVideo', inputs: { file: video } },
    '2': { class_type: 'KandinskyVideoSRLoader', inputs: { dit: comfyName(UPSCALE_FILES.kandinsky.vsr),
      kvae: comfyName(UPSCALE_FILES.kandinsky.kvae),
      upscaler_x2: comfyName(UPSCALE_FILES.kandinsky.upX2), upscaler_x4: comfyName(UPSCALE_FILES.kandinsky.upX4),
      second_gpu: 'none' } },
    '4': { class_type: 'KandinskyVideoSRUpscale', inputs: { models: ['2', 0], video: ['1', 0], scale: `${x}x`, seed: chosen,
      overlap: Math.max(0, Math.min(0.5, Number(overlap))), encoder: 'auto', fps: Math.max(1, Math.round(Number(fps) || 24)),
      kernels: kernels === 'exact' ? 'exact' : 'fast', window_frames: 361, stitch: stitch === 'latent' ? 'latent' : 'pixels' } },
    '6': { class_type: 'SaveVideo', inputs: { video: ['4', 0], filename_prefix: 'hhai-vsr/kandinsky-video', format: 'auto', codec: 'auto' } },
  };
  return { seed: chosen, prompt: nodes, scale: x, samplerNode: '4', decodeNode: '4', saveNode: '6' };
}

/** 两台引擎的模型清单，给画布 / AI 页的下拉用（第一项是默认） */
export const UPSCALE_MODELS = /** @type {{ id: string, name: string, kind: 'image' | 'video' | 'both', spec: Record<string, unknown> }[]} */ ([
  { id: RELAY_ID, name: RELAY_NAME, kind: 'both', spec: { scales: [...UPSCALE_SCALES], detail: true, kernels: false } },
  { id: KANDINSKY_ID, name: KANDINSKY_NAME, kind: 'both', spec: { scales: [...UPSCALE_SCALES], detail: false, kernels: true } },
]);