/**
 * 多段 / 多人配音脚本的纯逻辑（不依赖 React、DOM 或浏览器接口，直接由 node --experimental-strip-types 测试）。
 *
 * 设计边界：
 * - 角色（DubRole）绑定「我的音色」里的本地克隆音色（voiceId = 音色库 id）；合成时按行逐句调用本地引擎，
 *   不依赖单次模型输出多人对话。
 * - 时间排版支持两种模式：
 *   - `sequence` 自动接龙：每句用实测/预计时长依次往后接，行间留 gapSec；
 *   - `window` 对齐区间：给了 startSec 的行按 startSec 落位，endSec 用来判断溢出（overflowSec），
 *     没给 startSec 的行接在前一句后面。
 * - 字幕 cue 用每句的实际落位区间（startSec 到 startSec + 实际时长），不带上窗口留出的空白尾巴。
 */

export const DUB_TEXT_MAX = 2000;
export const DUB_MAX_ROWS = 300;
export const DUB_MAX_ROLES = 64;
export const DEFAULT_DUB_GAP_SEC = 0.2;
export const DEFAULT_DUB_MODEL = 'breeze_tts_2';

export interface DubRole {
  id: string;
  name: string;
  /** 「我的音色」音色库 id（reference.wav 克隆样本）；空字符串表示尚未绑定音色 */
  voiceId: string;
  /** 冗余保存的名字：即使音色之后被删，角色名和曾经绑过的音色名仍能显示出来 */
  voiceName: string;
  /** 可选语速倍率（0.5–2.0）；不设置走引擎默认 */
  speed?: number;
}

export interface DubRow {
  id: string;
  roleId: string;
  text: string;
  /** window 模式目标起点（秒）；缺省表示接龙 */
  startSec?: number;
  /** window 模式目标终点（秒），用于溢出提示 */
  endSec?: number;
}

export type DubTimingMode = 'sequence' | 'window';

export interface DubScriptDraft {
  version: 1;
  roles: DubRole[];
  rows: DubRow[];
  gapSec: number;
  timingMode: DubTimingMode;
  /** 本地 TTS 引擎模型 id（如 breeze_tts_2、index_tts2 等） */
  model: string;
}

export interface ParsedScriptLine {
  /** 解析出的角色名（如「张三」）；行首没有角色标记时为 '' */
  speakerName: string;
  /** 去掉角色前缀与时间前缀后的纯朗读文本 */
  text: string;
  startSec?: number;
  endSec?: number;
}

export interface ParsedSrtCue {
  startSec: number;
  endSec: number;
  text: string;
  speakerName?: string;
}

export interface LayoutItem {
  rowId: string;
  startSec: number;
  endSec: number;
  durationSec: number;
  /** window 模式下实际语音超出目标窗口终点的秒数（0 表示未超） */
  overflowSec: number;
  /** 该句是否用了实测时长（false 表示还在用估算时长，仅供预览） */
  measured: boolean;
}

export interface DubLayout {
  items: LayoutItem[];
  totalDurationSec: number;
  hasOverlap: boolean;
  hasOverflow: boolean;
  allMeasured: boolean;
}

/** 在给定已占用 id 集合里取一个不冲突的短 id（确定性后缀，方便测试与批量建行）。 */
export function uniqueId(prefix: string, used: ReadonlySet<string>): string {
  const clean = prefix.replace(/[^a-zA-Z0-9_-]/g, '') || 'id';
  if (!used.has(clean)) return clean;
  for (let n = 2; ; n++) {
    const candidate = `${clean}-${n}`;
    if (!used.has(candidate)) return candidate;
  }
}

export function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  const n = typeof value === 'string' && value.trim() ? Number(value) : Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function pad(n: number, width = 2): string {
  return String(n).padStart(width, '0');
}

/** SRT 时间戳：HH:MM:SS,mmm。负数与非有限数归零。 */
export function formatSrtTimestamp(seconds: number): string {
  const totalMs = Number.isFinite(seconds) ? Math.max(0, Math.round(seconds * 1000)) : 0;
  const ms = totalMs % 1000;
  const totalS = Math.floor(totalMs / 1000);
  const s = totalS % 60;
  const m = Math.floor(totalS / 60) % 60;
  const h = Math.floor(totalS / 3600);
  return `${pad(h)}:${pad(m)}:${pad(s)},${pad(ms, 3)}`;
}

/** 解析 `00:01:02,500`、`01:02.5`、`62.5`、`01:02:03.25` 等时间写法为秒；解析不了返回 null。 */
export function parseTimestamp(raw: string): number | null {
  const text = raw.trim().replace(',', '.');
  if (!text) return null;
  const parts = text.split(':');
  if (parts.some((p) => !/^\d+(?:\.\d+)?$/.test(p.trim()))) return null;
  const nums = parts.map((p) => Number(p.trim()));
  if (nums.some((n) => !Number.isFinite(n))) return null;
  if (nums.length === 3) {
    if (nums[1]! >= 60 || nums[2]! >= 60) return null;
    return nums[0]! * 3600 + nums[1]! * 60 + nums[2]!;
  }
  if (nums.length === 2) {
    if (nums[1]! >= 60) return null;
    return nums[0]! * 60 + nums[1]!;
  }
  if (nums.length === 1) return nums[0]!;
  return null;
}

/** 行首说话人前缀（`张三：`、`张三:`、`【张三】`）匹配并剥离；返回 speakerName 与剩余文本。 */
function stripSpeakerPrefix(line: string): { speakerName: string; text: string } {
  const bracket = /^【([^【】\n]{1,20})】\s*/.exec(line);
  if (bracket) {
    const rest = line.slice(bracket[0].length).trim();
    if (rest) return { speakerName: bracket[1]!.trim(), text: rest };
  }
  const colon = /^([^\s：:，。！？!?,.[\]()（）【】]{1,16})\s*[：:]\s*/.exec(line);
  if (colon) {
    const rest = line.slice(colon[0].length).trim();
    if (rest) return { speakerName: colon[1]!.trim(), text: rest };
  }
  return { speakerName: '', text: line.trim() };
}

/** 从 cue 正文里尝试提取 `角色：台词` / `【角色】台词` 前缀（供 SRT 导入自动分角色，且不把角色名读出来）。 */
function speakerFromCueText(text: string): { speakerName?: string; text: string } {
  const parsed = stripSpeakerPrefix(text.trim());
  if (parsed.speakerName && parsed.text) return { speakerName: parsed.speakerName, text: parsed.text };
  return { text: text.trim() };
}

const TIME_TOKEN = '(?:\\d{1,3}:\\d{1,2}:\\d{1,2}(?:[.,]\\d+)?|\\d{1,2}:\\d{1,2}(?:[.,]\\d+)?|\\d+(?:\\.\\d+)?)';
const BRACKET_RANGE_RE = new RegExp(`^[\\[（(【]\\s*(?:时间\\s*[：:]\\s*)?(${TIME_TOKEN})\\s*(?:-->|~|～|至|-)\\s*(${TIME_TOKEN})\\s*[\\]）)】]\\s*`);
const ARROW_RANGE_RE = new RegExp(`^(${TIME_TOKEN})\\s*-->\\s*(${TIME_TOKEN})\\s+`);

/**
 * 解析用户粘贴的剧本文本，每行一句：
 * 支持 `[00:01.00-00:03.50] 张三：台词`、`【张三】台词`、`张三：台词`、纯台词行。
 * 纯朗读文本为空（如只有时间戳）的行跳过。
 */
export function parseScriptLines(raw: string): ParsedScriptLine[] {
  const out: ParsedScriptLine[] = [];
  const text = String(raw ?? '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  for (const original of text.split('\n')) {
    let line = original.trim();
    if (!line) continue;
    let startSec: number | undefined;
    let endSec: number | undefined;
    const bracket = BRACKET_RANGE_RE.exec(line);
    const arrow = !bracket ? ARROW_RANGE_RE.exec(line) : null;
    if (bracket) {
      const s = parseTimestamp(bracket[1]!);
      const e = parseTimestamp(bracket[2]!);
      if (s != null && e != null && e > s) { startSec = s; endSec = e; }
      line = line.slice(bracket[0].length).trim();
    } else if (arrow) {
      const s = parseTimestamp(arrow[1]!);
      const e = parseTimestamp(arrow[2]!);
      if (s != null && e != null && e > s) { startSec = s; endSec = e; }
      line = line.slice(arrow[0].length).trim();
    }
    if (!line) continue;
    const { speakerName, text: spoken } = stripSpeakerPrefix(line);
    const clean = spoken.replace(/\{[^}]*\}/g, '').trim();
    if (!clean) continue;
    out.push({
      speakerName,
      text: clean.slice(0, DUB_TEXT_MAX),
      ...(startSec != null ? { startSec, endSec } : {}),
    });
    if (out.length >= DUB_MAX_ROWS) break;
  }
  return out;
}

/** 解析标准 SRT（或带序号/不带序号的类 SRT 时间块），去掉 `{\\an8}` 样式标签，提取说话人前缀。 */
export function parseSrt(raw: string): ParsedSrtCue[] {
  const text = String(raw ?? '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').trim();
  if (!text) return [];
  const blocks = text.split(/\n[ \t]*\n+/);
  const out: ParsedSrtCue[] = [];
  for (const block of blocks) {
    const lines = block.split('\n').map((l) => l.trim()).filter(Boolean);
    if (!lines.length) continue;
    let timeIndex = lines.findIndex((l) => l.includes('-->'));
    if (timeIndex < 0) {
      // 兼容没有时间轴空行分隔的紧凑文本：尝试整段扫描 --> 行
      timeIndex = -1;
    }
    if (timeIndex < 0) continue;
    const times = lines[timeIndex]!.split('-->');
    if (times.length < 2) continue;
    const startSec = parseTimestamp(times[0]!.trim().split(/\s+/)[0] ?? '');
    const endSec = parseTimestamp(times[1]!.trim().split(/\s+/)[0] ?? '');
    if (startSec == null || endSec == null || endSec <= startSec) continue;
    const body = lines.slice(timeIndex + 1).join(' ').replace(/\{[^}]*\}/g, '').replace(/\s{2,}/g, ' ').trim();
    if (!body) continue;
    const spk = speakerFromCueText(body);
    out.push({
      startSec,
      endSec,
      text: spk.text.slice(0, DUB_TEXT_MAX),
      ...(spk.speakerName ? { speakerName: spk.speakerName } : {}),
    });
    if (out.length >= DUB_MAX_ROWS) break;
  }
  return out;
}

/** 把给定起止时间与文本序列化成标准 SRT 文件内容。 */
export function formatSrt(cues: ReadonlyArray<{ startSec: number; endSec: number; text: string }>): string {
  const blocks: string[] = [];
  for (const cue of cues) {
    const clean = cue.text.replace(/\r\n?/g, '\n').trim();
    if (!clean || !Number.isFinite(cue.startSec)) continue;
    const start = Math.max(0, cue.startSec);
    const end = Math.max(start + 0.05, Number.isFinite(cue.endSec) ? cue.endSec : start + 0.05);
    blocks.push(`${blocks.length + 1}\n${formatSrtTimestamp(start)} --> ${formatSrtTimestamp(end)}\n${clean}`);
  }
  return blocks.length ? `${blocks.join('\n\n')}\n` : '';
}

/**
 * 把解析出的说话人名字合并进角色表：已有同名角色直接复用；新名字新建角色并预填 fallbackVoiceId；
 * 没有说话人名字的段落映射到 `unnamedRoleId`（未指定时用第一个已有角色，或新建一个「角色1」）。
 */
export function mergeSpeakerRoles(
  lines: ReadonlyArray<{ speakerName?: string }>,
  existingRoles: readonly DubRole[],
  options: { fallbackVoiceId?: string; fallbackVoiceName?: string; defaultRoleName?: string; usedIds?: ReadonlySet<string> } = {},
): { roles: DubRole[]; roleIdBySpeaker: Record<string, string>; createdCount: number } {
  const roles = existingRoles.map((r) => ({ ...r }));
  const used = new Set(options.usedIds ?? roles.map((r) => r.id));
  const roleIdBySpeaker: Record<string, string> = {};
  const byName = new Map<string, DubRole>();
  for (const r of roles) if (!byName.has(r.name)) byName.set(r.name, r);
  const fallbackVoiceId = options.fallbackVoiceId ?? '';
  const fallbackVoiceName = options.fallbackVoiceName ?? '';
  let createdCount = 0;
  const makeRole = (name: string): DubRole => {
    const id = uniqueId(`role-${name || 'default'}`, used);
    used.add(id);
    const role: DubRole = { id, name, voiceId: fallbackVoiceId, voiceName: fallbackVoiceName };
    roles.push(role);
    byName.set(name, role);
    createdCount += 1;
    return role;
  };

  for (const line of lines) {
    const speaker = (line.speakerName ?? '').trim();
    if (speaker in roleIdBySpeaker) continue;
    const found = byName.get(speaker);
    if (found) {
      roleIdBySpeaker[speaker] = found.id;
      continue;
    }
    if (!speaker) {
      // 未标角色名的行：优先给剧本第一个角色，一个角色都没有时新建默认角色
      if (roles[0]) roleIdBySpeaker[''] = roles[0].id;
      else roleIdBySpeaker[''] = makeRole(options.defaultRoleName ?? '角色1').id;
      continue;
    }
    roleIdBySpeaker[speaker] = makeRole(speaker).id;
  }
  return { roles, roleIdBySpeaker, createdCount };
}

/** 默认的单句时长估算（秒）：仅在没有实测音频时用于预览排版；有实测时长一律用实测。 */
export function estimateSpeechSeconds(text: string): number {
  const n = text.trim().length;
  return Math.max(1.2, Math.min(120, n * 0.26));
}

export interface LayoutOptions {
  timingMode: DubTimingMode;
  gapSec?: number;
  startAtSec?: number;
  /** 已生成音频的实测时长（毫秒），键为 rowId */
  durationMsByRow?: Readonly<Record<string, number>>;
  estimate?: (row: DubRow) => number;
}

/** 计算每句在成片时间轴上的落位区间、窗口溢出和相邻重叠情况。 */
export function layoutDubScript(rows: readonly DubRow[], options: LayoutOptions): DubLayout {
  const gapSec = clampNumber(options.gapSec, 0, 60, DEFAULT_DUB_GAP_SEC);
  let cursor = Math.max(0, Number.isFinite(options.startAtSec) ? Number(options.startAtSec) : 0);
  const estimate = options.estimate ?? ((row: DubRow) => estimateSpeechSeconds(row.text));
  const items: LayoutItem[] = [];

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i]!;
    const measuredMs = options.durationMsByRow?.[row.id];
    const measured = typeof measuredMs === 'number' && Number.isFinite(measuredMs) && measuredMs > 0;
    const durationSec = measured ? measuredMs / 1000 : Math.max(0.2, estimate(row));

    const hasWindowStart = options.timingMode === 'window'
      && typeof row.startSec === 'number' && Number.isFinite(row.startSec) && row.startSec >= 0;
    let startSec: number;
    if (hasWindowStart) {
      startSec = row.startSec!;
    } else {
      startSec = cursor;
    }
    const endSec = startSec + durationSec;

    let targetEnd: number | null = null;
    if (options.timingMode === 'window') {
      if (typeof row.endSec === 'number' && Number.isFinite(row.endSec) && row.endSec > startSec) {
        targetEnd = row.endSec;
      } else if (hasWindowStart) {
        const nextTimed = rows.slice(i + 1).find((r) => typeof r.startSec === 'number' && Number.isFinite(r.startSec) && r.startSec > startSec);
        if (nextTimed) targetEnd = nextTimed.startSec!;
      }
    }
    const overflowSec = targetEnd != null ? Math.max(0, Math.round((endSec - targetEnd) * 1000) / 1000) : 0;
    items.push({ rowId: row.id, startSec, endSec, durationSec, overflowSec, measured });
    cursor = Math.max(cursor, endSec) + gapSec;
  }

  let hasOverlap = false;
  for (let i = 1; i < items.length; i++) {
    if (items[i]!.startSec < items[i - 1]!.endSec - 0.02) { hasOverlap = true; break; }
  }
  return {
    items,
    totalDurationSec: items.length ? items[items.length - 1]!.endSec : 0,
    hasOverlap,
    hasOverflow: items.some((it) => it.overflowSec > 0.05),
    allMeasured: items.every((it) => it.measured),
  };
}

/** 根据排版结果与行文本产出字幕 cue（用真实语音落位区间，过滤空文本）。 */
export function cuesFromLayout(
  layout: DubLayout,
  rows: readonly DubRow[],
): Array<{ startSec: number; endSec: number; text: string }> {
  const byId = new Map(rows.map((r) => [r.id, r] as const));
  const cues: Array<{ startSec: number; endSec: number; text: string }> = [];
  for (const item of layout.items) {
    const row = byId.get(item.rowId);
    const text = (row?.text ?? '').trim();
    if (!text) continue;
    cues.push({ startSec: item.startSec, endSec: Math.max(item.startSec + 0.05, item.endSec), text });
  }
  return cues;
}

/** 校验一行当前是否可送去合成（纯检查，返回错误类别或 null）。 */
export type RowBlockReason = 'empty-text' | 'text-too-long' | 'no-voice';

export function rowBlockReason(row: DubRow, roleById: ReadonlyMap<string, DubRole>, defaultRoleId?: string): RowBlockReason | null {
  const text = row.text.trim();
  if (!text) return 'empty-text';
  if (text.length > DUB_TEXT_MAX) return 'text-too-long';
  const role = roleById.get(row.roleId) ?? (defaultRoleId ? roleById.get(defaultRoleId) : undefined);
  if (!role || !role.voiceId) return 'no-voice';
  return null;
}

/** 序列化草稿到 JSON 字符串（存 localStorage / 项目草稿）。 */
export function serializeDraft(draft: DubScriptDraft): string {
  return JSON.stringify({
    version: 1,
    roles: draft.roles.slice(0, DUB_MAX_ROLES),
    rows: draft.rows.slice(0, DUB_MAX_ROWS),
    gapSec: draft.gapSec,
    timingMode: draft.timingMode,
    model: draft.model,
  });
}

/** 从 JSON 字符串恢复草稿：容错字段缺失/脏数据；传 validVoiceIds 时把已不存在的音色 id 清空以便重新绑定。 */
export function parseDraft(raw: string | null | undefined, validVoiceIds?: ReadonlySet<string>): DubScriptDraft | null {
  if (!raw) return null;
  let parsed: unknown;
  try { parsed = JSON.parse(raw); } catch { return null; }
  if (!parsed || typeof parsed !== 'object') return null;
  const obj = parsed as Record<string, unknown>;
  if (!Array.isArray(obj.roles) || !Array.isArray(obj.rows)) return null;
  const roles: DubRole[] = [];
  const roleIds = new Set<string>();
  for (const item of obj.roles.slice(0, DUB_MAX_ROLES)) {
    if (!item || typeof item !== 'object') continue;
    const r = item as Record<string, unknown>;
    const id = typeof r.id === 'string' && r.id ? r.id : '';
    if (!id || roleIds.has(id)) continue;
    const name = typeof r.name === 'string' && r.name.trim() ? r.name.trim().slice(0, 40) : `角色${roles.length + 1}`;
    let voiceId = typeof r.voiceId === 'string' ? r.voiceId : '';
    if (voiceId && validVoiceIds && !validVoiceIds.has(voiceId)) voiceId = '';
    const voiceName = typeof r.voiceName === 'string' ? r.voiceName : '';
    const speedRaw = Number(r.speed);
    const speed = Number.isFinite(speedRaw) && speedRaw >= 0.5 && speedRaw <= 2 ? speedRaw : undefined;
    roleIds.add(id);
    roles.push({ id, name, voiceId, voiceName, ...(speed != null ? { speed } : {}) });
  }
  const rows: DubRow[] = [];
  const rowIds = new Set<string>();
  const used = new Set(rowIds);
  for (const item of obj.rows.slice(0, DUB_MAX_ROWS)) {
    if (!item || typeof item !== 'object') continue;
    const r = item as Record<string, unknown>;
    const text = typeof r.text === 'string' ? r.text.slice(0, DUB_TEXT_MAX) : '';
    const id = typeof r.id === 'string' && r.id ? r.id : uniqueId('row', used);
    if (rowIds.has(id)) continue;
    used.add(id);
    rowIds.add(id);
    const roleId = typeof r.roleId === 'string' && roleIds.has(r.roleId) ? r.roleId : roles[0]?.id ?? '';
    const startSec = typeof r.startSec === 'number' && Number.isFinite(r.startSec) && r.startSec >= 0 ? r.startSec : undefined;
    const endSec = typeof r.endSec === 'number' && Number.isFinite(r.endSec) && startSec != null && r.endSec > startSec ? r.endSec : undefined;
    rows.push({ id, roleId, text, ...(startSec != null ? { startSec, endSec } : {}) });
  }
  const timingMode: DubTimingMode = obj.timingMode === 'window' ? 'window' : 'sequence';
  return {
    version: 1,
    roles,
    rows,
    gapSec: clampNumber(obj.gapSec, 0, 60, DEFAULT_DUB_GAP_SEC),
    timingMode,
    model: typeof obj.model === 'string' && obj.model.trim() ? obj.model.trim() : DEFAULT_DUB_MODEL,
  };
}
