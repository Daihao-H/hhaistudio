/**
 * The snippets the voice-over form offers beside "要读的文字": common tone directions, the pauses between lines, and the
 * fillers people actually say. Kept here as one list so a snippet is added or reworded in a single place — the toolbar
 * only draws what this file holds, and every snippet is plain text put at the caret.
 *
 * The tone and pause snippets are wrapped in full-width brackets on purpose: the models read them as a direction rather
 * than as words to say, and a person can see at a glance which part of the text is theirs.
 */

/** What the toolbar draws for a snippet (a name, not a component: this file stays data). */
export type InsertIcon =
  | 'smile' | 'serious' | 'gentle' | 'rushed' | 'low' | 'ardent' | 'cry' | 'narration'
  | 'pauseShort' | 'pauseMid' | 'pauseLong' | 'filler';

export interface InsertPreset {
  /** stable id: the toolbar's data attribute, and what a test points at */
  id: string;
  icon: InsertIcon;
  /** an i18n path for the tooltip and the screen reader */
  label: string;
  /** what is put at the caret */
  text: string;
}

/** The common tone directions (R4). */
export const TONE_PRESETS: InsertPreset[] = [
  { id: 'happy', icon: 'smile', label: 'audioWork.insert.tone.happy', text: '（语气欢快、明亮、带笑意）' },
  { id: 'serious', icon: 'serious', label: 'audioWork.insert.tone.serious', text: '（语气严肃、沉稳、语速稍慢）' },
  { id: 'gentle', icon: 'gentle', label: 'audioWork.insert.tone.gentle', text: '（语气温柔、轻声、亲切）' },
  { id: 'rushed', icon: 'rushed', label: 'audioWork.insert.tone.rushed', text: '（语速偏快、语气紧张）' },
  { id: 'low', icon: 'low', label: 'audioWork.insert.tone.low', text: '（音低沉、缓慢、有压迫感）' },
  { id: 'ardent', icon: 'ardent', label: 'audioWork.insert.tone.ardent', text: '（语调上扬、富有激情、音量略大）' },
  { id: 'cry', icon: 'cry', label: 'audioWork.insert.tone.cry', text: '（带哭腔、哽咽）' },
  { id: 'narration', icon: 'narration', label: 'audioWork.insert.tone.narration', text: '（中性的第三人称旁白语气）' },
];

/** The pauses, with their length written out so it can be edited by hand (R5). */
export const PAUSE_PRESETS: InsertPreset[] = [
  { id: 'pauseShort', icon: 'pauseShort', label: 'audioWork.insert.pause.short', text: '（停顿 0.3 秒）' },
  { id: 'pauseMid', icon: 'pauseMid', label: 'audioWork.insert.pause.mid', text: '（停顿 0.8 秒）' },
  { id: 'pauseLong', icon: 'pauseLong', label: 'audioWork.insert.pause.long', text: '（停顿 1.5 秒）' },
];

/** The fillers people say (R5). */
export const FILLER_PRESETS: InsertPreset[] = [
  { id: 'fillerEn', icon: 'filler', label: 'audioWork.insert.filler.en', text: '嗯，' },
  { id: 'fillerA', icon: 'filler', label: 'audioWork.insert.filler.a', text: '啊，' },
  { id: 'fillerO', icon: 'filler', label: 'audioWork.insert.filler.o', text: '哦，' },
  { id: 'fillerAi', icon: 'filler', label: 'audioWork.insert.filler.ai', text: '唉，' },
  { id: 'fillerHa', icon: 'filler', label: 'audioWork.insert.filler.ha', text: '哈，' },
  { id: 'fillerZhege', icon: 'filler', label: 'audioWork.insert.filler.zhege', text: '这个……' },
];
