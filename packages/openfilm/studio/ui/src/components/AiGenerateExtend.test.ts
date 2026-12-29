/**
 * ACE Music 复刻/续写 + 计划级参数这一批的接线自验：源歌表单、请求体的字段进出、计划参数只在填了才发、
 * 「留乐谱」、准备模型（不自动弹）、SheetSage2 的许可两处都要有、api.ts 的四个新端点。都是源码级断言
 * （组件要真跑需要 Electron 文件夹对话框与本机侧车）；侧车与路由的行为由 server/ace-music.test.mjs 覆盖。
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const read = (/** @type {string} */ url) => readFileSync(new URL(url, import.meta.url), 'utf8');
const workbench = read('library/audio/AudioWorkbench.tsx');
const panel = read('library/sfx/AiGeneratePanel.tsx');
const bar = read('library/audio/AudioModelBar.tsx');
const settings = read('settings/LocalModels.tsx');
const api = read('../api.ts');
const en = read('../i18n/en.ts');
const zh = read('../i18n/zh-CN.ts');

/* askOf 的 ACE 分支（复刻/续写的请求体就诞生在这里）：从它的注释切到它后面的参考音频路线 */
const aceAskAt = workbench.indexOf('/* ACE Music 的复刻/续写：源歌是侧车反查来的 ACE 编号');
const aceAsk = workbench.slice(aceAskAt, workbench.indexOf('const reference = one.mode', aceAskAt));

test('aceModeOff 按能力四象限：ACE 下复刻/续写可用、转风格置灰；ace_step 三个都不灰', () => {
  /* 只挡 style 一档：remix / continue（与 generate）都不置灰 */
  assert.match(workbench, /const aceModeOff = \(id: string\) => aceChosen && id === 'style'/);
  /* aceChosen 只认 ACE Music：ace_step / yue2 时是 false，三个 tab 全部照旧 */
  assert.match(workbench, /aceChosen = domain === 'music' && typeof chosenModel === 'string' && isAceMusic\(chosenModel\)/);
  /* 置灰的那一档旁边要有说法（X10：不是功能缺失，是换了个做法） */
  assert.match(workbench, /data-ace-modes-off=""/);
  assert.match(en, /acemusicModesOff: 'That model has no separate way to do this; Cover and Continue/);
  assert.match(zh, /acemusicModesOff: '这个模型还没有单独的做法；「复刻」和「续写」可以用。'/);
});

test('复刻请求体：带 sourceSong 与新编曲风格，不带 keepSeconds；续写两个都带；都不发 mode', () => {
  assert.match(aceAsk, /sourceSong: said\.id/, '源歌用侧车反查来的 ACE 编号');
  assert.match(aceAsk, /one\.mode === 'clone' && !caption\) return null/, '复刻的新编曲风格必填');
  /* keepSeconds 只出现在 continue 的条件展开里；复刻的长度沿用原歌 */
  assert.match(aceAsk, /\.\.\.\(one\.mode === 'continue' \? \{ keepSeconds \} : \{\}\)/);
  assert.match(aceAsk, /复刻的长度沿用原歌，不发秒数/);
  /* mode 不发：服务端按 sourceSong 有无分发，发了会触发参考音频校验（设计 §3.5） */
  assert.match(aceAsk, /mode` 不发/);
  assert.doesNotMatch(aceAsk, /mode: one\.mode/);
  assert.doesNotMatch(aceAsk, /referenceAudio/);
  /* 关掉「沿用原歌词」＝ 显式空歌词（API.md: "empty for an instrumental"），开着就不发 */
  assert.match(aceAsk, /\.\.\.\(one\.mode === 'clone' && !keepLyrics \? \{ lyrics: '' \} : \{\}\)/);
});

test('X16：没有编号就不发字段 —— 请求体在反查结果为空时直接 return null，界面明说这首没有编号', () => {
  assert.match(aceAsk, /if \(!said\?\.id\) return null;/);
  assert.match(workbench, /data-ace-source-missing=""/);
  assert.match(workbench, /pickedInfo === null \? \([\s\S]{0,200}t\('aiAudio\.cover\.sourceMissing'\)/, 'null 时不许静默，要指向重新生成');
  assert.match(en, /sourceMissing: 'That song has no ACE number/);
  assert.match(zh, /sourceMissing: '这首没有 ACE 编号：用 ACE Music 重新生成一首才能复刻。'/);
});

test('源歌选择器：带谱的默认选（Q1），无谱/外部标出来但不自动选；按钮按编号与新风格放行', () => {
  assert.match(workbench, /data-ace-source=""/);
  /* 排序把带谱的排前面，默认选中的 effect 只挑 hasScore === true 的第一首 */
  assert.match(workbench, /songInfo\[b\.play \?\? ''\]\?\.hasScore === true \? 1 : 0/);
  assert.match(workbench, /find\(\(path\) => songInfo\[path\]\?\.hasScore === true\)/);
  /* 每项标 带谱/无谱/外部音频 */
  assert.match(workbench, /t\('aiAudio\.cover\.hasScore'\)/);
  assert.match(workbench, /t\('aiAudio\.cover\.noScore'\)/);
  assert.match(workbench, /t\('aiAudio\.cover\.external'\)/);
  /* 复刻还要一句新编曲风格才放行 */
  assert.match(workbench, /Boolean\(pickedId\) && \(mode\.mode === 'continue' \|\| Boolean\(coverCaption\.trim\(\)\)\)/);
  /* 原歌 caption 预填（Q3）：只预填一次，之后允许清空 */
  assert.match(workbench, /prefilledFor\.current !== songPath/);
  assert.match(en, /captionLabel: 'The new arrangement'/);
  assert.match(zh, /captionLabel: '新的编曲风格'/);
});

test('SheetSage2 说明块：只在源歌无谱且在复刻时出现；「仅限非商用」两处都必须有（X2）', () => {
  assert.match(workbench, /pickedInfo\?\.hasScore === false && mode\.mode === 'clone' \? \([\s\S]{0,120}data-sheetsage2-block/);
  /* 生成面板（复刻 tab 的说明块）与设置页（SheetSage2 区块）都要渲染同一段许可文案 */
  assert.match(workbench, /t\('aiAudio\.cover\.sheetsage2Body'\)/);
  assert.match(settings, /t\('aiAudio\.cover\.sheetsage2Body'\)/);
  assert.match(en, /non-commercial use only/);
  assert.match(zh, /仅限非商用/);
  /* 两处都要有「设置目录」入口，目录用户手填（Q5），设置页不内置下载 */
  assert.match(workbench, /data-sheetsage2-setup=""/);
  assert.match(settings, /data-sheetsage2-folder=""/);
  assert.match(settings, /aceMusicCoverSetup\(draft\.trim\(\)\)/);
});

test('续写表单：保留前 N 秒默认 30、范围 5–600、切点取整提示在旁边（X4）', () => {
  assert.match(workbench, /data-ace-continue-form=""/);
  assert.match(workbench, /data-ace-keep-seconds=""/);
  assert.match(workbench, /const keepSeconds = within\(Math\.round\(Number\(keepSecondsText\) \|\| 30\), 5, 600\)/);
  assert.match(workbench, /t\('aiAudio\.extend\.keepHint'\)/);
  /* 结果行从请求值说切点：fork 事件只有 {source, seed}，没有切点字段 */
  assert.match(workbench, /t\('aiAudio\.extend\.done'\)\.replace\('\{n\}', String\(keepSeconds\)\)/);
});

test('计划参数：只在 ACE 选中时显示（X7），填了才发、三项都空一个字段都不发（X6/Q7）', () => {
  assert.match(panel, /\{ace \? \([\s\S]{0,120}data-plan-block/, '整个折叠区挂在 ace 下');
  assert.match(panel, /data-plan-bpm=""/);
  assert.match(panel, /data-plan-keyscale=""/);
  assert.match(panel, /data-plan-timesignature=""/);
  /* 每一项都「填了才进请求体」：空值不产生键 */
  assert.match(panel, /bpmText\.trim\(\) && Number\.isFinite\(bpmNumber\) && bpmNumber >= 20 && bpmNumber <= 300 \? \{ bpm: Math\.round\(bpmNumber\) \}/);
  assert.match(panel, /keyscale\.trim\(\) \? \{ keyscale: keyscale\.trim\(\) \}/);
  assert.match(panel, /timesig \? \{ timesignature: Number\(timesig\) \}/);
  /* 请求体展开 plan；ace 为 false 时 plan 是空对象，字段一个都不出现 */
  assert.match(panel, /const plan = ace \? \{/);
  assert.match(panel, /\.\.\.plan,/);
  /* 「留乐谱」默认关、勾上才带 leaveScore: true（Q1），旁边写清代价 */
  assert.match(panel, /const \[leaveScore, setLeaveScore\] = React\.useState\(false\)/);
  assert.match(panel, /leaveScore \? \{ leaveScore: true \} : \{\}/);
  assert.match(panel, /data-leave-score=""/);
  assert.match(en, /leaveScoreHint: 'About a minute more/);
  assert.match(zh, /leaveScoreHint: '多花约 1 分钟/);
});

test('准备模型：未就绪才显示一条 + 按钮（Q6 不自动弹），预热中禁用并显示已等秒数（X11）', () => {
  assert.match(panel, /\{ace && aceStatus && !aceStatus\.ready \? \([\s\S]{0,160}data-wake-block/);
  assert.match(panel, /data-wake-prepare=""/);
  assert.match(panel, /disabled=\{waking !== null\}/);
  assert.match(panel, /Math\.floor\(Math\.max\(0, \(wakeClock - waking\) \/ 1000\)\)/, '已等 N 秒是真实计时，不编进度条');
  assert.match(panel, /await api\.aceMusicWake\(\)/);
  /* 就绪后变「模型已就绪」 */
  assert.match(panel, /aceStatus\?\.ready \? \([\s\S]{0,120}t\('aiAudio\.wake\.ready'\)/);
  /* api 封装真的在 */
  assert.match(api, /aceMusicWake: \(\) => call<\{ ok: boolean; readiness: string; ms: number \}>\('ace-music\/wake'/);
  /* 重新打开面板时服务端已经在预热：文案不能退回「还没启动」，要能取消这次准备 */
  assert.match(panel, /const serverWarming = ace === true && \(aceStatus\?\.readiness === 'warming' \|\| aceStatus\?\.loading === true\)/);
  assert.match(panel, /const warming = waking !== null \|\| serverWarming/);
  assert.match(panel, /data-wake-cancel=""/);
  assert.match(panel, /await api\.aceMusicStop\(\)/);
  assert.match(zh, /wake\.cancelled|cancel: '取消准备'/);
  /* 模型清单还没读到（models 仍是 null）时不给点生成：否则会发成清单里的兜底模型，后端必拒 */
  assert.match(panel, /const readingModels = models === null/);
  assert.match(panel, /disabled=\{!root \|\| readingModels \|\| absent/);
  assert.match(panel, /data-ai-audio-reading-models=""/);
});

test('打开音乐面板就先在后台热（不等它），服务端只在卡空着时才动', () => {
  assert.match(panel, /const aheadAsked = React\.useRef\(false\)/, '每次挂载只问一次');
  assert.match(panel, /if \(aheadAsked\.current \|\| verb !== 'music' \|\| !ace\) return;/, '只有音乐面板、且选中了 ACE');
  assert.match(panel, /void api\.aceMusicPrepare\(\)\.catch\(\(\) => \{\}\)/, '提前热走 prepare（后台，不等回答）');
  assert.match(api, /aceMusicPrepare: \(\) => call<\{ accepted: boolean; action\?: 'wake' \| 'start' \| 'none'; reason\?: string \}>\('ace-music\/prepare'/);
});

test('api.ts 的四个新端点封装都在，形状与 §6.5 一致', () => {
  assert.match(api, /aceMusicWake: \(\) => call<\{ ok: boolean; readiness: string; ms: number \}>\('ace-music\/wake', \{ method: 'POST', json: \{\} \}\)/);
  assert.match(api, /aceMusicCoverStatus: \(\) => call<\{ ready: boolean; folder: string; device: string; error\?: string \}>\('ace-music\/cover'\)/);
  assert.match(api, /aceMusicCoverSetup: \(folder: string\) => call<\{ ready: boolean; folder: string; device: string; error\?: string \}>\('ace-music\/cover', \{ method: 'PUT', json: \{ folder \} \}\)/);
  assert.match(api, /aceMusicSong: \(path: string\) => call<AceSongInfo \| null>\(`ace-music\/song\?path=\$\{encodeURIComponent\(path\)\}`\)/);
  assert.match(api, /export interface AceSongInfo \{\s*id: string;\s*hasScore: boolean;/);
});

test('QA 遗留项：模型条把服务端自己的 reason 摆出来，不再只说通用词条', () => {
  assert.match(bar, /const serverReason = library\?\.reason/);
  assert.match(bar, /\{serverReason \?\? t\(`audioWork\.model\.reason\.\$\{view\.reason\}`\)\}/);
  assert.match(bar, /data-model-reason=""/);
});

test('设置页：ACE Music 行有「准备模型」，SheetSage2 区块有状态、目录与「检查并记住」', () => {
  assert.match(settings, /await api\.aceMusicWake\(\)/);
  assert.match(settings, /t\('aiAudio\.wake\.label'\)/);
  assert.match(settings, /<SheetSage2Row \/>/);
  assert.match(settings, /aceMusicCoverStatus\(\)/);
  assert.match(en, /sheetsage2: \{\s*name: 'SheetSage2 \(the cover transcriber\)'/);
  assert.match(zh, /sheetsage2: \{\s*name: 'SheetSage2（复刻转谱）'/);
});

/**
 * 2026-12-29 一台新装机（Quadro RTX 8000，驱动只到 CUDA 11.7）：音乐面板点「准备模型」什么都没发生。
 * 原因是 wakeNow 的 `catch {}` 把服务端的拒绝吞了，而 /api/ace-music/status 在服务没起来时只会说「没有运行」。
 * 现在失败当场说，并且下一次状态轮询也带着同一句（服务端把它落在 own.error 上）。
 */
test('准备模型失败当场说话，不再静默吞掉', () => {
  assert.match(panel, /const \[wakeProblem, setWakeProblem\] = React\.useState<string \| null>\(null\)/, '失败原因有自己的状态');
  assert.match(panel, /setWakeProblem\(null\)/, '再点一次就清掉上一次的失败');
  assert.match(panel, /catch \(e\) \{/, '不再空 catch');
  assert.doesNotMatch(panel, /catch \{ \/\* 状态轮询会显示真实原因 \*\/ \}/, '那正是让它像「按钮坏了」的写法');
  assert.match(panel, /const action = e instanceof ApiError \? e\.action : undefined/, '服务端给的下一步也要摆出来');
  assert.match(panel, /data-wake-said=""/, '失败的那句话有落点');
  assert.match(panel, /: wakeProblem/, '有失败就先说失败');
  assert.match(panel, /import \{ api, ApiError, type AceMusicStatus \} from '@\/api'/, 'ApiError 真的引进来');
});
