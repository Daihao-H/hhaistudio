// @ts-check
/**
 * 兼容层：音色库只有一份实现了 —— src/voices.mjs（契约 §4.3 的目录与文件名：`reference.wav` + `meta.json` +
 * 缩略波形 `waveform.json` / `waveform.png`）。
 *
 * 这里只把旧名字转过去，好让还在用旧名字的地方（服务端、脚本）不必改；新的代码一律直接用 voices.mjs。
 */
import { checkSample, deleteVoice, listVoices, newVoiceId, readVoice, SAMPLE_SECONDS, saveVoice as keepVoice, voiceFolder, voiceSample, voiceSamplePath, wavSeconds, waveform } from './voices.mjs';

export { checkSample, listVoices, newVoiceId, readVoice, SAMPLE_SECONDS, voiceFolder, voiceSample, voiceSamplePath, wavSeconds, waveform };

/** 旧名字：删掉一个音色（连它的文件夹）。 */
export const removeVoice = deleteVoice;

/**
 * 旧名字：留一个音色。样本是已经在手上的字节，秒数与引擎是它当时的样子。
 * `refText` 是参考样本里说的那句话（Breeze 这类引擎要它才能克隆）。
 * @param {{
 *   name: string, sample: Buffer, seconds: number, engine: string, model: string,
 *   language?: string, profile?: { name: string, bytes: Buffer } | null, note?: string, id?: string, preset?: string,
 *   refText?: string,
 * }} o
 */
export async function saveVoice(o) {
  const voice = await keepVoice({
    ...(o.id ? { id: o.id } : {}),
    name: o.name,
    reference: o.sample,
    duration: o.seconds,
    engine: o.engine,
    model: o.model,
    source: 'local-clone',
    ...(o.refText ? { refText: o.refText } : {}),
    params: { language: o.language ?? '', note: o.note ?? '', ...(o.preset ? { preset: o.preset } : {}) },
  });
  return {
    ...voice,
    language: o.language ?? '',
    seconds: o.seconds,
    sample: 'reference.wav',
    profile: null,
    note: o.note ?? '',
  };
}
