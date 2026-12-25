import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEFAULT_DUB_MODEL,
  cuesFromLayout,
  formatSrt,
  formatSrtTimestamp,
  layoutDubScript,
  mergeSpeakerRoles,
  parseDraft,
  parseScriptLines,
  parseSrt,
  parseTimestamp,
  rowBlockReason,
  serializeDraft,
  uniqueId,
  type DubRow,
  type DubRole,
} from './dub-script.ts';

test('SRT timestamp round-trips hours, minutes, seconds and ms', () => {
  assert.equal(formatSrtTimestamp(0), '00:00:00,000');
  assert.equal(formatSrtTimestamp(3661.2344), '01:01:01,234');
  assert.equal(formatSrtTimestamp(3661.9996), '01:01:02,000');
  assert.equal(formatSrtTimestamp(-5), '00:00:00,000');
  assert.equal(parseTimestamp('01:01:01,234'), 3661.234);
  assert.equal(parseTimestamp('01:02.5'), 62.5);
  assert.equal(parseTimestamp('12.5'), 12.5);
  assert.equal(parseTimestamp('99:99'), null);
});

test('parseScriptLines handles time brackets, colons, brackets-role and plain lines without speaking role names', () => {
  const lines = parseScriptLines([
    '  ',
    '[00:00:01.00-00:00:03.50] 张三： 今天天气不错，我们出发吧！ ',
    '[1.5 ~ 4.2]【李四】等等我，马上来',
    '旁白: 夜幕降临。',
    '【张三】今天天气不错', // 同名不同行
    '这句没有标角色名',
    '[00:05.00-00:06.00]', // 只有时间没有台词 → 跳过
  ].join('\n'));
  assert.equal(lines.length, 5);
  assert.deepEqual(lines[0], { speakerName: '张三', text: '今天天气不错，我们出发吧！', startSec: 1, endSec: 3.5 });
  assert.deepEqual(lines[1], { speakerName: '李四', text: '等等我，马上来', startSec: 1.5, endSec: 4.2 });
  assert.deepEqual(lines[2], { speakerName: '旁白', text: '夜幕降临。' });
  assert.deepEqual(lines[4], { speakerName: '', text: '这句没有标角色名' });
});

test('mergeSpeakerRoles reuses existing same-name roles, creates new ones with fallback voice and maps unnamed lines', () => {
  const existing: DubRole[] = [{ id: 'r-narrator', name: '旁白', voiceId: 'v1', voiceName: '旁白声' }];
  const parsed = [
    { speakerName: '旁白' },
    { speakerName: '张三' },
    { speakerName: '' },
    { speakerName: '张三' },
  ];
  const merged = mergeSpeakerRoles(parsed, existing, { fallbackVoiceId: 'v2', fallbackVoiceName: '克隆男声' });
  assert.equal(merged.createdCount, 1);
  assert.equal(merged.roles.length, 2);
  assert.equal(merged.roleIdBySpeaker['旁白'], 'r-narrator');
  assert.equal(merged.roleIdBySpeaker[''], 'r-narrator', '未标角色名的行默认归到第一个已有角色');
  const newId = merged.roleIdBySpeaker['张三']!;
  assert.equal(newId, merged.roleIdBySpeaker['张三']);
  const created = merged.roles.find((r) => r.id === newId)!;
  assert.deepEqual(created, { id: newId, name: '张三', voiceId: 'v2', voiceName: '克隆男声' });

  // 空角色表 + 纯无名台词：自动建默认角色
  const fresh = mergeSpeakerRoles([{ speakerName: '' }], [], { defaultRoleName: '默认角色' });
  assert.equal(fresh.roles.length, 1);
  assert.equal(fresh.roles[0]!.name, '默认角色');
});

test('SRT parse/format round-trip, multi-line cues, {\\an8} strip and speaker extraction', () => {
  const srt = '\uFEFF1\r\n00:00:01,000 --> 00:00:03,000\r\n{\\an8}张三：你好呀\r\n第二行接着\r\n\r\n2\r\n00:00:04,000 --> 00:00:05,500 position:10%,line:90%\r\n李四： 我们走吧\r\n\r\n坏块没有时间\r\n';
  const cues = parseSrt(srt);
  assert.equal(cues.length, 2);
  assert.equal(cues[0]!.startSec, 1);
  assert.equal(cues[0]!.endSec, 3);
  assert.equal(cues[0]!.speakerName, '张三');
  assert.equal(cues[0]!.text, '你好呀 第二行接着', '花括号标签剥离、多行合并为空格，不把角色名当台词');
  assert.equal(cues[1]!.speakerName, '李四');
  assert.equal(cues[1]!.text, '我们走吧');

  const out = formatSrt(cues.map((c) => ({ startSec: c.startSec, endSec: c.endSec, text: c.text })));
  assert.match(out, /^1\n00:00:01,000 --> 00:00:03,000\n你好呀 第二行接着\n\n2\n00:00:04,000 --> 00:00:05,500\n我们走吧\n$/);
  // formatSrt 兜底倒序 end
  assert.match(formatSrt([{ startSec: 2, endSec: 1, text: '短句' }]), /00:00:02,000 --> 00:00:02,050/);
  assert.equal(formatSrt([{ startSec: 0, endSec: 1, text: '  ' }]), '');
});

test('layoutDubScript sequence mode chains measured durations with gap; unmeasured uses estimate', () => {
  const rows: DubRow[] = [
    { id: 'a', roleId: 'r1', text: '第一句' },
    { id: 'b', roleId: 'r2', text: '第二句比较长一点' },
    { id: 'c', roleId: 'r1', text: '第三句' },
  ];
  const layout = layoutDubScript(rows, { timingMode: 'sequence', gapSec: 0.25, startAtSec: 10, durationMsByRow: { a: 2000, c: 1500 } });
  assert.equal(layout.items[0]!.startSec, 10);
  assert.equal(layout.items[0]!.endSec, 12);
  assert.equal(layout.items[0]!.measured, true);
  assert.equal(layout.items[1]!.startSec, 12.25, '第二句接在第一句实测 2s + 0.25s 停顿之后');
  assert.equal(layout.items[1]!.measured, false, '第二句尚未实测，标 measured=false');
  assert.equal(layout.items[2]!.startSec, layout.items[1]!.endSec + 0.25);
  assert.equal(layout.hasOverflow, false);
  assert.equal(layout.allMeasured, false);

  // cues 区间用实际语音长度而非目标窗口
  const cues = cuesFromLayout(layout, rows);
  assert.equal(cues[0]!.startSec, 10);
  assert.equal(cues[0]!.endSec, 12);
});

test('layoutDubScript window mode honors startSec, computes overflow vs endSec/nextStart, keeps untimed rows flowing', () => {
  const rows: DubRow[] = [
    { id: 'w1', roleId: 'r1', text: '短句', startSec: 5, endSec: 10 },
    { id: 'w2', roleId: 'r1', text: '这句超级长肯定超出窗口啦', startSec: 11, endSec: 12 },
    { id: 'w3', roleId: 'r2', text: '没给时间的句子' },
    { id: 'w4', roleId: 'r2', text: '看下一句起点当窗口上限', startSec: 30 },
    { id: 'w5', roleId: 'r2', text: '最后一行', startSec: 40 },
  ];
  const layout = layoutDubScript(rows, {
    timingMode: 'window',
    gapSec: 0.2,
    durationMsByRow: { w1: 2500, w2: 4500, w3: 2000, w4: 9000, w5: 1000 },
  });
  assert.deepEqual(layout.items.map((i) => Math.round(i.startSec * 100) / 100), [5, 11, 15.7, 30, 40]);
  assert.equal(layout.items[0]!.overflowSec, 0, '2.5s 放在 5-10s 窗口里不溢出');
  assert.equal(layout.items[1]!.overflowSec, 3.5, '4.5s 放进 11-12s 窗口溢出 3.5s');
  assert.equal(layout.items[2]!.startSec, 15.7, '没写 startSec 的句子接在前一句 15.5s 结束 + 0.2s 之后');
  assert.equal(layout.items[3]!.overflowSec, 0, 'w4 在 30s 开始放 9s 到 39s，未超下一句 40s 起点 → 不溢出');
  assert.equal(layout.hasOverflow, true);

  // w4 长 11s → 结束 41s 越过下一句 40s 起点 1s
  const over = layoutDubScript(rows, { timingMode: 'window', durationMsByRow: { w4: 11000, w5: 1000 } });
  assert.equal(over.items[3]!.overflowSec, 1);
});

test('layoutDubScript window mode flags overlap when explicit starts collide', () => {
  const rows: DubRow[] = [
    { id: 'o1', roleId: 'r', text: '长台词', startSec: 0 },
    { id: 'o2', roleId: 'r', text: '压上去', startSec: 2 },
  ];
  const layout = layoutDubScript(rows, { timingMode: 'window', durationMsByRow: { o1: 6000, o2: 1000 } });
  assert.equal(layout.hasOverlap, true);
});

test('rowBlockReason, uniqueId and draft serialization survive corrupt input and deleted voices', () => {
  const role: DubRole = { id: 'r1', name: '甲', voiceId: 'v1', voiceName: '甲声' };
  const map = new Map([[role.id, role]]);
  assert.equal(rowBlockReason({ id: 'x', roleId: 'r1', text: '   ' }, map), 'empty-text');
  assert.equal(rowBlockReason({ id: 'x', roleId: 'r1', text: 'a'.repeat(2001) }, map), 'text-too-long');
  assert.equal(rowBlockReason({ id: 'x', roleId: 'r2', text: '好' }, map), 'no-voice');
  assert.equal(rowBlockReason({ id: 'x', roleId: 'r2', text: '好' }, map, 'r1'), null);

  const ids = new Set(['row', 'row-2']);
  assert.equal(uniqueId('row', ids), 'row-3');
  assert.equal(uniqueId('row', new Set()), 'row');

  const draft = { version: 1 as const, roles: [role], rows: [{ id: 'a', roleId: 'r1', text: '你好', startSec: 1, endSec: 3 }], gapSec: 0.3, timingMode: 'window' as const, model: DEFAULT_DUB_MODEL };
  const back = parseDraft(serializeDraft(draft))!;
  assert.deepEqual(back, draft);
  // 音色已从音色库删除 → voiceId 清空但角色名与 voiceName 保留
  const stale = parseDraft(serializeDraft(draft), new Set(['other-voice']))!;
  assert.equal(stale.roles[0]!.voiceId, '');
  assert.equal(stale.roles[0]!.name, '甲');
  assert.equal(stale.roles[0]!.voiceName, '甲声');

  assert.equal(parseDraft('{bad json'), null);
  assert.equal(parseDraft(JSON.stringify({ version: 1, roles: 'nope', rows: [] })), null);
});
