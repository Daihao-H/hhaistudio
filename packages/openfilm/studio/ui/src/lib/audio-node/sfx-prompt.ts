/**
 * 「不要音乐、不要人声」这一类否定写法在音效链路上不管用（B-20）。
 *
 * 两条音效链路（本机 `sfx` 动词、火山的 `seed-audio --mode video-sfx`）都没有负面提示词这个入参：
 *  - `server/get.mjs` 的 `sfx` 只发 `--prompt` 与 `--sec`，`audio-gen-provider.ts` 的 `AUDIO_GEN_UNHONOURED`
 *    也把 `negativePrompt` 列在「这个动词收不到的旋钮」里；
 *  - 方舟《音频生成》的请求体只有 `content[]`（text / 音频 / 图片 / 视频引用）与 `audio_config`，没有负向文本。
 * 于是「不要 X」只能当普通词语进提示词，模型常常照着说 X——实测就出过对白和配乐。
 *
 * 这个模块只做一件事：把提示词里这类否定写法找出来，让面板劝一句「改成正向描述」。
 * 它不改请求、不替人改写，命中与否都不影响生成。
 */

/** 否定写法。只收成词的写法：单字「无」太宽（无法、无论都会误伤），所以列的是「无人声」这种整词。 */
const NEGATIVE = [
  /不要/g,
  /不用/g,
  /不准/g,
  /不许/g,
  /别(?:有|加|放|带|出声)/g,
  /禁止/g,
  /避免/g,
  /不含/g,
  /没有/g,
  /无人声/g,
  /无对白/g,
  /无旁白/g,
  /无配乐/g,
  /无音乐/g,
  /安静无声/g,
  /\bno\s+(?:music|vocals?|voices?|speech|talking|dialogue|drums|singing|soundtrack|bgm)\b/gi,
  /\bwithout\s+(?:music|vocals?|voices?|speech|talking|dialogue|drums|singing|soundtrack|bgm)\b/gi,
  /\bdon'?t\s+(?:add|include|use)\b/gi,
  /\bavoid\s+\w+/gi,
  /\bexclude\s+\w+/gi,
];

/** 最多报几个词：面板那一行是提示，不是清单。 */
export const SFX_NEGATIVE_MAX = 4;

/**
 * 提示词里的否定写法，按出现顺序去重，最多 {@link SFX_NEGATIVE_MAX} 个。
 * @param {string} prompt 人写进去的提示词
 * @returns {string[]} 命中的原文片段（没有就是空数组）
 */
export function sfxNegativeWording(prompt: string): string[] {
  const said: string[] = [];
  if (typeof prompt !== 'string' || !prompt) return said;
  for (const one of NEGATIVE) {
    /* 每个正则都是全局的：从 0 开始扫，别让上一次的 lastIndex 漏字 */
    one.lastIndex = 0;
    for (const hit of prompt.matchAll(one)) {
      const word = hit[0];
      if (!said.includes(word)) said.push(word);
      if (said.length >= SFX_NEGATIVE_MAX) return said;
    }
  }
  return said;
}
