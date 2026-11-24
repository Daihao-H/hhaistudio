// @ts-check
/**
 * YuE2 的「纯音乐」不是一句歌词留空就算了：它的符号规划器总会写出 `Vocal` 与 `Ins` 两条旋律，
 * 空歌词只是让 `Vocal` 没有词可唱，模型仍会自己编词唱出来（2026-11-20 用 0.9.3 实测：
 * 空歌词 + cot=full / cot=off 都照样出人声，转写里是成句中文歌词）。
 *
 * 官方纯音乐流程（skills/yue2-music/instrumental + docs/generation.md）是两步：
 *   1. 先让模型规划出 `score.abc`（歌词只给段落标签，不给词）；
 *   2. 把 `Vocal` 的旋律搬到 `Ins`、`Vocal` 换成等长休止，再把这版 abc 作为 `abc` 输入回灌，
 *      让它只按谱出伴奏。
 *
 * 本模块只做第 2 步的那次改谱：纯函数，不碰模型、不碰磁盘。
 */

/** 规划阶段用的歌词：只有段落标签，是 YuE2 排段落用的画布，不是要唱的词。 */
export const PLANNING_LYRICS = '[Intro]\n\n[Verse]\n\n[Chorus]\n\n[Outro]';

/** 纯音乐必须写进 style 的那几句（官方 instrumental skill 的做法）。 */
const NO_VOICE = ['no vocals', 'no singing', 'no choir', 'no spoken words'];

/**
 * 让 style 变成一条纯音乐提示：以 `Instrumental` 开头，并补上不唱的几句。
 * @param {string} style
 * @returns {string}
 */
export function instrumentalStyle(style) {
  let out = String(style ?? '').trim().replace(/[.,，。]+$/u, '');
  if (!out) out = 'Instrumental, expressive instrumental music';
  if (!/^instrumental\b/i.test(out)) out = `Instrumental, ${out}`;
  for (const phrase of NO_VOICE) {
    if (!out.toLowerCase().includes(phrase)) out += `, ${phrase}`;
  }
  return out;
}

const CHORD = /"(?:[^"\\]|\\.)*"/y;
const TOKEN = /[zZ]\d*|[A-Ga-g](?:'|,)*(?:\^\^?|__?|=)?\d*(?:-\d*)?/y;
/** 一小节里能出现的东西：引号和弦、音符/休止、小节线之外的杂项。 */
const BAR_SPLIT = '|';

/**
 * 把一小节拆成 chord / note / rest / raw 四种片段。
 * @param {string} bar
 * @returns {{ kind: 'chord' | 'note' | 'rest' | 'raw', tok: string }[]}
 */
function scanBar(bar) {
  /** @type {{ kind: 'chord' | 'note' | 'rest' | 'raw', tok: string }[]} */
  const out = [];
  let at = 0;
  while (at < bar.length) {
    CHORD.lastIndex = at;
    const chord = CHORD.exec(bar);
    if (chord) {
      out.push({ kind: 'chord', tok: chord[0] });
      at = chord.index + chord[0].length;
      continue;
    }
    TOKEN.lastIndex = at;
    const tok = TOKEN.exec(bar);
    if (tok) {
      const text = tok[0];
      out.push({ kind: text[0] === 'z' || text[0] === 'Z' ? 'rest' : 'note', tok: text });
      at = tok.index + text.length;
      continue;
    }
    out.push({ kind: 'raw', tok: bar[at] });
    at += 1;
  }
  return out;
}

/** 音符 token 的音长（L: 的单位数）。 @param {string} tok */
function durOf(tok) {
  const bare = tok.replace(/-$/, '');
  const m = /(\d+)$/.exec(bare);
  return m ? Number(m[1]) : 1;
}

/** 把一小节的音符换成等长休止，和弦符号留在原来的位置上。 @param {string} bar */
function restBar(bar) {
  return scanBar(bar).map(({ kind, tok }) => {
    if (kind === 'note') {
      const d = durOf(tok);
      return d === 1 ? 'z' : `z${d}`;
    }
    return tok;
  }).join('');
}

/** 这一小节有没有在发音的音。 @param {string} bar */
const sounds = (bar) => scanBar(bar).some(({ kind }) => kind === 'note');

/** 这一小节的旋律（音符与休止，去掉和弦符号）。 @param {string} bar */
const melodyBar = (bar) => scanBar(bar).filter(({ kind }) => kind !== 'chord').map(({ tok }) => tok).join('');

/**
 * 把规划出来的 `score.abc` 改成纯音乐谱：`Vocal` 只剩和弦与休止，`Ins` 接过旋律。
 *
 * 规则与官方 instrumental skill 一致：
 *   - `Vocal` 任何一小节都不许再有发音的音（和弦照旧留在原拍点）；
 *   - `Ins` 本来就是全休止的小节，改成该小节的 `Vocal` 旋律；
 *   - `Ins` 自己已经写了主题的小节，不动。
 *
 * @param {string} abc 原生 YuE2 谱
 * @returns {{ abc: string, movedBars: number }}
 */
export function instrumentalScore(abc) {
  const text = String(abc ?? '').replace(/\r\n/g, '\n');
  if (!text.trim()) throw new Error('yue2 纯音乐：规划器没有给出谱面（score.abc 是空的）。');

  /** @type {string[]} */
  const header = [];
  /** @type {string[][]} */
  const blocks = [];
  /** @type {string[] | null} */
  let block = null;
  for (const line of text.split('\n')) {
    if (line.startsWith('% ')) {
      block = [line];
      blocks.push(block);
      continue;
    }
    if (block === null) header.push(line);
    else block.push(line);
  }

  let movedBars = 0;
  /** @type {string[][]} */
  const outBlocks = [];
  for (const group of blocks) {
    /** @type {Record<'Vocal' | 'Ins', string[]>} */
    const music = { Vocal: [], Ins: [] };
    /** @type {'Vocal' | 'Ins' | null} */
    let voice = null;
    for (const line of group.slice(1)) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      if (trimmed.startsWith('V:')) {
        voice = trimmed.startsWith('V: Vocal') ? 'Vocal' : trimmed.startsWith('V: Ins') ? 'Ins' : null;
        continue;
      }
      /* 段落中间的换拍 / 换调会在两个声部里各写一行，搬谱时不重排它们，直接拒绝 */
      if (trimmed.startsWith('M:') || trimmed.startsWith('K:') || trimmed.startsWith('[')) {
        throw new Error(`yue2 纯音乐：暂不支持段落内的换拍/换调/内联字段（${trimmed}）。`);
      }
      if (voice) music[voice].push(trimmed);
    }
    const vocal = music.Vocal.join('').split(BAR_SPLIT);
    const ins = music.Ins.join('').split(BAR_SPLIT);
    if (!vocal.length || !ins.length) {
      outBlocks.push(group);
      continue;
    }
    const bars = Math.max(vocal.length, ins.length);
    while (vocal.length < bars) vocal.push('Z');
    while (ins.length < bars) ins.push('Z');

    /** @type {string[]} */
    const newVocal = [];
    /** @type {string[]} */
    const newIns = [];
    for (let i = 0; i < bars; i += 1) {
      const v = vocal[i];
      const insBar = ins[i];
      newVocal.push(restBar(v));
      if (sounds(insBar)) newIns.push(insBar);
      else if (sounds(v)) {
        movedBars += 1;
        newIns.push(melodyBar(v));
      } else newIns.push(insBar);
    }

    outBlocks.push([group[0], '', 'V: Vocal', newVocal.join(BAR_SPLIT), '', 'V: Ins', newIns.join(BAR_SPLIT)]);
  }

  const body = outBlocks.map((b) => b.join('\n')).join('\n');
  const written = `${header.join('\n')}\n${body}\n`;

  /* 交给引擎之前先按官方两条不变量自检：Vocal 不发音、Ins 有旋律 */
  let vocalSounding = 0;
  let insSounding = 0;
  for (const group of outBlocks) {
    const vocalLine = group[3] ?? '';
    const insLine = group[6] ?? '';
    if (vocalLine.split(BAR_SPLIT).some(sounds)) vocalSounding += 1;
    if (insLine.split(BAR_SPLIT).some(sounds)) insSounding += 1;
  }
  if (vocalSounding) throw new Error('yue2 纯音乐：改谱之后 Vocal 仍有发音的音，不能交给引擎。');
  if (!insSounding) throw new Error('yue2 纯音乐：改谱之后 Ins 没有旋律，谱是空的。');
  return { abc: written, movedBars };
}
