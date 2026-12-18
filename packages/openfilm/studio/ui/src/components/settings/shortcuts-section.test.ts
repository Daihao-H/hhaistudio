import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { en } from '../../i18n/en.ts';
import { es } from '../../i18n/es.ts';
import { ja } from '../../i18n/ja.ts';
import { ko } from '../../i18n/ko.ts';
import { zhCN } from '../../i18n/zh-CN.ts';
import { ACTION_IDS } from '../../lib/keymap.ts';

/**
 * 设置 → 键盘快捷键这一节的**组件侧**接线（DIY 命令批）：仓库的 UI 测试读源码做断言，不渲染，所以这里钉住的是
 * 「组件确实按那条规则接线」。纯函数那一半（追加语义、extra 合并解析、冲突覆盖）由 lib/keymap.test.ts 钉住，
 * 服务端那一半（prefs 的 keys 放行 extra）由 studio/server/prefs.test.mjs 钉住。
 *
 * 它钉住四件事：
 *  - 清除按键是**逐个 combo** 的（withKey 追加后一个动作可有多个键，整行一个 X 不再成立）；
 *  - 「+ 添加命令」入口：选命令（按 tab 分组）→ 可命名 → addExtra 建一条 extra；内置方案先复制到自定义槽；
 *  - extra 行与动作行同一套录制/冲突逻辑，但**删除整条**是它自己的按钮（removeExtra）；
 *  - 行显示各自的键（customKeymap），按键分发与冲突用合并后的 keymapFor。
 */

const read = (name: string) => readFileSync(new URL(`./${name}`, import.meta.url), 'utf8');
const section = read('./ShortcutsSection.tsx');

/** 源码里有这么一段（段落的空白与换行不算）。 */
const has = (what: string, message: string) => assert.ok(section.includes(what), `${message} — ${what}`);
/** 源码里没有这么一段。 */
const hasNot = (what: string, message: string) => assert.ok(!section.includes(what), `${message} — 不该有 ${what}`);

test('清除按键是逐个 combo 的：每个组合一个 ×，动作没有键时显示“无”', () => {
  has("withoutKeys(d, custom, target.id, combo, MAC)", '动作行的 × 用 withoutKeys 删单个 combo');
  has("withoutExtraKey(d, custom, target.id, combo, MAC)", 'extra 行的 × 用 withoutExtraKey 删单个 combo');
  has('row.keys.map((combo) => (', '每个组合各有一个 ×');
  has("aria-label={clearLabel(combo)}", '每个 × 都写着它删的是哪个组合');
  hasNot("withoutKeys(d, custom, id, MAC)", '旧的「整行一键清空」不许还在');
});

test('「+ 添加命令」：按 tab 分组选一个命令，可命名，extra 条目以空键创建', () => {
  has("t('settings.shortcuts.addCommand')", '入口按钮与确认按钮都在');
  has("t('settings.shortcuts.chooseCommand')", '选择命令的列表有它自己的名字');
  has("t('settings.shortcuts.commandName')", '自定义名称的输入框');
  has('KEY_TABS.map((group)', '命令按 tab 分组列出');
  has("ACTIONS.filter((a) => a.tab === group", '列的是动作表里的命令');
  has('addExtra(d, custom, chosen, name || undefined, MAC)', '自定义方案里直接建一条');
  has('addExtra(d, ready.slot, chosen, name || undefined, MAC)', '内置方案先复制进空闲自定义槽再建');
  has("t('settings.shortcuts.full')", '三个槽都满了就说清楚');
  has('role="listbox"', '选择列表是 listbox');
});

test('extra 行与动作行同一套录制/冲突逻辑，删除整条是它自己的按钮', () => {
  has("withExtraKey(d, custom, recording.id, combo, MAC)", 'extra 行录制按键走 withExtraKey');
  has('conflictOf(keymap, at, combo, MAC)', '冲突检查用的是合并后的 keymap（覆盖 extra）');
  has("withExtraKey(d, custom, at.id, pending.combo, MAC)", '冲突替换对 extra 也成立');
  has('removeExtra(d, custom, target.id, MAC)', 'extra 行有删除整条的按钮');
  has('<Trash2 size={13} />', '删除按钮有自己的图标');
  has("one.name?.trim() || actionName(one.action)", '名字为空就用命令的默认名');
  has("ACTIONS.find((a) => a.id === one.action)?.tab === tab", 'extra 行出现在它命令所在的 tab');
});

test('行显示各自的键，分发与冲突用合并后的 keymap；恢复默认清空 extra', () => {
  has('keymapFor(draft, draft.scheme, MAC)', '冲突用的 keymap 由 keymapFor 合并');
  has('customKeymap(draft.custom[custom], MAC)', '行显示的是各 binding 自己的键');
  has('keys: plain[a.id]', '动作行不再显示合并进来的 extra 键');
  has('keys: one.keys', 'extra 行显示它自己的键');
  has('restoreDefaults(d, custom, MAC)', '恢复默认仍走 restoreDefaults（extra 由它清空，lib 测试钉住）');
});

test('新文案与新增的 8 个动作名都在五语言里', () => {
  for (const [lang, words] of Object.entries({ en, es, ja, ko, zhCN })) {
    const table = (words as { settings?: { shortcuts?: Record<string, unknown> } }).settings?.shortcuts ?? {};
    for (const key of ['addCommand', 'chooseCommand', 'commandName', 'removeCommand']) {
      assert.ok(String((table as Record<string, unknown>)[key]).trim(), `${lang}: settings.shortcuts.${key}`);
    }
    const actions = (table.actions ?? {}) as Record<string, string>;
    for (const id of ACTION_IDS.filter((one) => one.startsWith('clip-'))) {
      assert.ok(actions[id]?.trim(), `${lang}: settings.shortcuts.actions.${id}`);
    }
  }
});
