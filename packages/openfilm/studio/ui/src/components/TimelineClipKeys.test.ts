import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ACTIONS, KEY_TABS } from '../lib/keymap.ts';

/**
 * 时间轴的片段按键分发（DIY 命令批）：仓库的 UI 测试读源码做断言，不渲染，所以这里钉住「组件确实按那条规则接线」。
 * 命令表本身的行为（每个命令的 state/run 语义）由 lib 侧与圆盘的既有测试钉住，这里钉的是：
 *
 *  - 新的 `clip-*` 动作进动作表（tab timeline、默认无键，speed/volume 这类带值面板不进）；
 *  - 圆盘与按键共用**同一份** ctx 构造（clipCtxOf），圆盘的面板初值就是它的 values；
 *  - 按键按下时走 `clipCommands(discDeps)` 这张同一张表：无选中 no-op、命令被禁 no-op（不弹提示）、
 *    面板命令不作为纯按键分发。
 */

const timeline = readFileSync(new URL('./Timeline.tsx', import.meta.url), 'utf8');

const has = (what: string, message: string) => assert.ok(timeline.includes(what), `${message} — ${what}`);

/* The disc's own commands (lib/clip-commands): the eight the disc draws, by their ids there. */
const DISC_COMMANDS = ['subtitle', 'picture', 'analyze', 'trim', 'stem', 'storyboard', 'library', 'export'] as const;
/* A clip action that has a key of its own is named here (AI-00 bound one of them on purpose): a new one has to
   be written down in this list, not slipped in. */
const KEYED_CLIP_ACTIONS = ['clip-gain-down-3db'] as const;

test('the eight clip-disc commands are actions, keyless by default, in the timeline tab', () => {
  for (const id of DISC_COMMANDS) {
    const a = ACTIONS.find((x) => x.id === `clip-${id}`);
    assert.ok(a, `clip-${id} is an action of its own`);
    assert.equal(a.tab, 'timeline');
    assert.deepEqual(a.keys, [], `clip-${id} has no key of its own`);
    assert.ok(KEY_TABS.includes(a.tab), `clip-${id} sits in a listed tab`);
  }
  /* the count is not frozen: what is asked is that the disc's own commands are actions, keyless, in the
     timeline tab, and that a clip action with a key of its own is one that was named on purpose */
  for (const a of ACTIONS.filter((x) => x.id.startsWith('clip-'))) {
    if (a.keys.length) assert.ok((KEYED_CLIP_ACTIONS as readonly string[]).includes(a.id), `${a.id} has a key and is named`);
  }
  /* speed keeps its ⌘R action (the inspector), volume stays a panel with a value — neither is a `clip-*` action */
  assert.ok(!ACTIONS.some((a) => a.id === 'clip-speed' || a.id === 'clip-volume'));
});

test('the disc and the clip keys build one command context (clipCtxOf), and the disc reads it', () => {
  has('const clipCtxOf = React.useCallback((blocks: readonly TimelineBlock[], clicked: TimelineBlock | undefined, locked: boolean)', 'the shared builder');
  has('transcribing: Boolean(transcribingSrc && clicked?.src === transcribingSrc)', 'the clip\'s own transcription runs');
  has('subtitleBusy: Boolean(transcribingSrc)', 'another clip\'s transcription waits');
  has('const discCtx = React.useMemo(() => (disc ? clipCtxOf(disc.blocks, disc.clicked, disc.locked) : null), [disc, clipCtxOf]);', 'the disc\'s context is the shared one');
  has('transcribing={discCtx.transcribing}', 'the disc\'s sector reads it');
  has('subtitleBusy={discCtx.subtitleBusy}');
  has('values={discCtx.values}', 'the panels start at the shared values');
});

test('a bound key runs the disc\'s own command on the selection, no-op when it cannot run', () => {
  has('const clipCmds = React.useMemo(() => clipCommands(discDeps), [discDeps]);', 'the same table the disc draws');
  has("if (!action || !action.startsWith('clip-')) return;", 'only the clip actions are dispatched here');
  has("if (!cmd || cmd.kind === 'panel') return;", 'a panel (a value) is no key\'s work');
  has(".filter((b) => selected.includes(b.id) && b.loc)", 'the picked clips on the film; none: a no-op');
  has('if (!picked.length) return;', 'no selection: the key says nothing');
  has('const ctx = clipCtxOf(picked, picked[0], locked);', 'the shared context, built as the disc\'s');
  has('if (!cmd.state(ctx).enabled) return;', 'a blocked command is a no-op, without a toast');
  has('cmd.run(ctx);', 'the command\'s own run (transcribe/cancel, picture, drawer, popover)');
  has('e.preventDefault();', 'the key is taken once it acts');
  has('tr.locked && tr.blocks.some((b) => ids.has(b.id))', 'locked as the disc reads it');
});
