/**
 * The AI page's own wiring: the page is the fifth page of the workspace (a stage over the panes: they, the timeline
 * and the chat are hidden while it is open, and the playhead does not move), the tasks and the results are heard
 * from the project's own event stream, the prompt assistant is honest about not being connected yet, and the five
 * word tables carry the same words.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { en } from '../../i18n/en.ts';
import { es } from '../../i18n/es.ts';
import { ja } from '../../i18n/ja.ts';
import { ko } from '../../i18n/ko.ts';
import { zhCN } from '../../i18n/zh-CN.ts';

const read = (name: string) => readFileSync(new URL(`./${name}`, import.meta.url), 'utf8');
const page = read('AIPage.tsx');
const project = read('../ProjectView.tsx');
const layoutMenu = read('../ProjectLayoutMenu.tsx');
const input = read('GenerationInput.tsx');
const tools = read('PromptTools.tsx');
const sparkle = read('SparkleMenu.tsx');
const expand = read('PromptExpandModal.tsx');
const translate = read('TranslateReview.tsx');
const submit = read('SubmitBar.tsx');
const catalog = read('WorkflowCatalog.tsx');
const tabs = read('MediaTabs.tsx');
const audioSection = read('AudioSection.tsx');
const platform = read('PlatformBadge.tsx');
const mine = read('MyWorkflows.tsx');

/** Every leaf of a word table, by its dotted path. */
const leaves = (table: unknown, prefix = ''): Map<string, string> => {
  const out = new Map<string, string>();
  if (!table || typeof table !== 'object') return out;
  for (const [key, value] of Object.entries(table as Record<string, unknown>)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (typeof value === 'string') out.set(path, value);
    else for (const [inner, text] of leaves(value, path)) out.set(inner, text);
  }
  return out;
};
const placeholders = (text: string) => [...text.matchAll(/\{\w+\}/g)].map((one) => one[0]).sort();

test('the AI page is a stage over the panes: the panes, the timeline and the chat are hidden while it is open', () => {
  /* it is open exactly when the workspace is on it: there is no flag of its own any more */
  assert.match(project, /const aiOpen = workspacePage === 'ai';/);
  /* the dock column (the panes and the timeline) is put away */
  assert.match(project, /inert=\{canvasOpen \|\| aiOpen\} aria-hidden=\{canvasOpen \|\| aiOpen\}/);
  assert.match(project, /\.\.\.\(canvasOpen \|\| aiOpen \? \{ visibility: 'hidden', opacity: 0 \} : null\)/);
  /* the canvas is put away too: the AI page is over the panes, and the canvas is one of them */
  assert.match(project, /aria-hidden=\{!canvasOpen \|\| aiOpen\} inert=\{!canvasOpen \|\| aiOpen\}/);
  assert.match(project, /\.\.\.\(canvasOpen && !aiOpen \? null : \{ visibility: 'hidden', opacity: 0, zIndex: 0 \}\)/);
  /* the library is a pane as well: it is closed while the AI page is open (V3.5 C2: the panel may also be
     carried to a window of its own, so the condition carries more than the AI page now) */
  assert.match(project, /<WorkspaceLibraryPane open=\{libraryOpen && !aiOpen &&/);
  /* the page itself is drawn in the panes' place */
  assert.match(project, /<AIPage projectId=\{projectId\} projectFolder=\{loaded\?\.project\?\.path \?\? null\} onAddToTimeline=\{addAiToTimeline\} onClose=\{leaveAi\} \/>/);
});

test('the AI page is a workspace page of its own: its profile, its layout and its presets are its own', () => {
  const pages = readFileSync(new URL('../../lib/workspace-pages.ts', import.meta.url), 'utf8');
  /* The page list is the workspace's own definition and it is kept (V3.5 C1): old projects, layouts and deep
     links read it. The test does not freeze its length: what it asks is that the AI page is in it, and that the
     pages the editor can open are all there. */
  assert.match(pages, /export type WorkspacePage =/);
  assert.ok(pages.includes('export const WORKSPACE_PAGES'), 'the page list is the workspace\u2019s own definition');
  assert.match(pages, /'ai'/);
  /* it is a page of the workspace, so it is not one of the layout menu's three editing structures */
  assert.ok(pages.includes("export const LAYOUT_STRUCTURES: readonly WorkspacePage[] = ['edit', 'audio', 'deliver'];"), 'the layout menu keeps its three editing structures');
  /* it allows no dock panels of its own: it draws its three columns over the panes */
  assert.ok(pages.includes("id: 'ai', mode: 'edit', allowedPanels: [],"), 'the AI page allows no dock panels of its own');
  /* the page's own component knows nothing of the workspace pages: it is handed a project and a way back */
  assert.doesNotMatch(page, /WorkspacePage/);
});


test('opening the AI page pauses the film where it is, and leaving it comes back to the page below', () => {
  /* the page change is the workspace's own: the canvas and the AI page are the two stages over the panes */
  assert.match(project, /if \(next === 'canvas' \|\| next === 'ai'\) \{\s*pauseRef\.current\(\);/);
  assert.match(project, /if \(workspacePage !== 'canvas' && workspacePage !== 'ai'\) lastEditorPage\.current = workspacePage;/);
  /* the page the project was on is kept, so that leaving comes back to it — as the canvas's is */
  assert.match(project, /const lastEditorPage = React\.useRef<WorkspacePage>\(canvasOpen \|\| workspacePage === 'ai' \? 'edit' : workspacePage\);/);
  assert.match(project, /lastEditorPage\.current = page === 'canvas' \|\| page === 'ai' \? 'edit' : page;/);
  assert.match(project, /const leaveAi = React\.useCallback\(\(\) => showPage\(lastEditorPage\.current\), \[showPage\]\);/);
  /* the workspace page is the only thing that says it is open: there is no second flag for it */
  assert.doesNotMatch(project, /openfilm\.ai\.open/);
  assert.doesNotMatch(project, /setAiOpen/);
});

test('the top bar reaches the Canvas and the AI page directly, and only those two', () => {
  /* V3.6 D1: the bar carries the two common pages in a fixed order, in the place the page tabs used to sit */
  assert.match(project, /const TOP_BAR_PAGES: readonly WorkspacePage\[\] = \['canvas', 'ai'\];/);
  assert.match(project, /<WorkspacePageTabs page=\{workspacePage\} onSelect=\{showPage\} pages=\{TOP_BAR_PAGES\}/);
  /* the page list is not walked to draw the bar: only the two named pages are in it */
  assert.doesNotMatch(project, /pages=\{WORKSPACE_PAGES\}/);
  for (const page of ['media', 'composite', 'color', 'edit', 'audio', 'deliver']) {
    assert.doesNotMatch(project, new RegExp(`TOP_BAR_PAGES[^;]*'${page}'`), `${page} is not a top-bar tab`);
  }
  /* the way back to the last editing layout is kept, and the canvas tab stays lit on the canvas */
  assert.match(project, /data-canvas-back/);
  assert.match(project, /onClick=\{\(\) => showPage\(lastEditorPage\.current\)\}/);
  /* the AI page has exactly one entry: the tab. The palette command runs the same action, and there is no
     second AI button of its own. */
  assert.match(project, /id: 'page-ai'/);
  assert.ok(project.includes("run: () => showPage('ai')"), 'the palette command opens the AI page');
  assert.ok(project.includes('const leaveAi = React.useCallback(() => showPage(lastEditorPage.current), [showPage]);'), 'the AI page has its own way back');
  assert.doesNotMatch(project, /data-ai-entry/);
  assert.doesNotMatch(project, /showAi/);
  /* the layout menu's canvas switch (the duplicate V3.5 added to get the canvas back) is gone: one page, one entry */
  assert.doesNotMatch(layoutMenu, /data-layout-canvas/);
  /* the menu keeps the three editing structures and the layout presets */
  assert.match(layoutMenu, /LAYOUT_STRUCTURES\.map/);
  assert.match(layoutMenu, /data-workspace-presets/);
});


test('the page has three columns and the seams between them', () => {
  assert.match(page, /data-ai-catalog-column=""/);
  assert.match(page, /data-ai-input-column=""/);
  assert.match(page, /data-ai-preview=""/);
  /* the seams are the workspace's own: a picture is not a page, but the way of dragging is the same */
  assert.match(page, /<PaneDivider/);
  assert.equal((page.match(/<PaneDivider/g) ?? []).length, 2);
});

test('the tasks and the results are heard from the project’s own event stream', () => {
  assert.match(page, /listen\(`projects\/\$\{encodeURIComponent\(projectId\)\}\/events`, \(event\) => \{/);
  assert.match(page, /if \(event\.type !== 'ai-task' && event\.type !== 'ai-made'\) return;/);
  assert.match(page, /setState\(\(was\) => aiEventReduce\(was, event\)\)/);
  /* the stream came back after a break: the tasks are asked for again */
  assert.match(page, /onBack: \(\) => \{/);
  assert.match(page, /api\.aiTasks\(projectId\)\.then\(\(pulled\) => \{/);
  assert.match(page, /tasks: aiTasksFrom\(pulled, was\.tasks\)/);
});

test('the run is prepared and then confirmed, and the words that were written are what is made', () => {
  assert.match(page, /const inputs = aiInputsFor\(card, params, prompt\);/);
  assert.match(page, /await api\.aiPrepare\(card\.id, \{ projectId, tabId, platform, inputs, refs, options \}\);/);
  assert.match(page, /await api\.aiGenerate\(\{ token: prepared\.token, projectId, tabId, workflowId: card\.id, platform, inputs, refs \}\);/);
  /* the tab's own id: a token belongs to the tab that prepared it */
  assert.match(page, /const tabId = aiTabId\(\);/);
});

test('the prompt’s tools are all there: the count, the defaults, the star, the translation and keeping it', () => {
  assert.match(tools, /data-ai-prompt-chars=""/);
  assert.match(tools, /onRestore/);
  assert.match(tools, /<SparkleMenu busy=\{busy\} onOptimize=\{onOptimize\} onReverse=\{onReverse\} \/>/);
  assert.match(tools, /onTranslate/);
  assert.match(tools, /data-ai-save-prompt=""/);
  /* the star is one button with a menu of two */
  assert.match(sparkle, /data-ai-sparkle-main=""/);
  assert.match(sparkle, /data-ai-sparkle-menu=""/);
  assert.equal((sparkle.match(/role="menuitem"/g) ?? []).length, 2);
  /* 风格框只要主按钮：single 是可选开关，默认（PromptTools 那条路）仍然两项都在 */
  assert.match(sparkle, /single = false/);
  assert.match(sparkle, /single \? null : \(/);
  assert.match(sparkle, /open && !single/);
  const musicPanel = read('../library/sfx/AiGeneratePanel.tsx');
  assert.match(musicPanel, /<SparkleMenu single busy=\{optimizing\}/);
  assert.match(musicPanel, /data-ai-style-sparkle=""/);
});

test('the assistant is honest: it is asked, and when it is not there the page says so', () => {
  assert.match(page, /api\.aiPromptOptimize\(\{ text: prompt, media: mediaKind \}\)/);
  assert.match(page, /api\.aiPromptTranslate\(\{ text: prompt, targetLang: language \}\)/);
  assert.match(page, /api\.aiPromptReverse\(\{ refs: \[\.\.\.refs\], media: mediaKind \}\)/);
  /* a 404 is the assistant not being connected yet — not a failure, and not a pretended success; and the server's own
     reasons (no model, no key) are said in their own words */
  assert.match(page, /const kind = aiAssistantError\(why\);/);
  assert.match(page, /kind === 'not-connected' \? t\('ai\.sparkle\.notConnected'\)/);
  assert.match(page, /kind === 'no-model' \? t\('ai\.sparkle\.noModel'\)/);
  assert.match(page, /kind === 'no-key' \? t\('ai\.sparkle\.noKey'\)/);
  assert.match(page, /: t\('ai\.sparkle\.failed'\);/);
});

test('the big prompt editor writes back only when it is saved', () => {
  assert.match(input, /onDoubleClick=\{onExpand\}/);
  assert.match(page, /onSave=\{\(next\) => \{ setPrompt\(next\); setExpandOpen\(false\); \}\}/);
  /* what is typed in the window is not the prompt until it is saved */
  assert.match(expand, /const \[draft, setDraft\] = React\.useState\(prompt\);/);
  assert.match(expand, /onClick=\{\(\) => onSave\(draft\)\}/);
  assert.match(expand, /onClick=\{onCancel\}/);
});

test('the translation is used only when it is taken', () => {
  assert.match(translate, /data-ai-translate-original=""/);
  assert.match(translate, /data-ai-translate-result=""/);
  assert.match(translate, /data-ai-translate-use=""/);
  assert.match(translate, /disabled=\{!translated\}/);
});

test('the submit bar says what is going on, and can stop, try again and run again', () => {
  assert.match(submit, /data-ai-random-seed=""/);
  assert.match(submit, /data-ai-submit-button=""/);
  assert.match(submit, /data-ai-stop=\{one\.taskId\}/);
  assert.match(submit, /data-ai-retry=\{one\.taskId\}/);
  assert.match(submit, /data-ai-rerun=""/);
  /* the route that runs a task again is written (ai/tasks/:id/retry); a server without it answers 404 and the page says so */
  assert.match(page, /status === 404 \? t\('ai\.submit\.retryNotYet'\) : errorText\(why\)/);
  /* a progress is shown only when there is one */
  assert.match(submit, /one\.progress !== null && one\.progress !== undefined \? ` \$\{Math\.round\(one\.progress\)\}%` : ''/);
});

test('the three tabs are the three kinds of media, and 3D is the fourth', () => {
  assert.match(tabs, /data-ai-media-tab=\{kind\}/);
  assert.match(tabs, /\{ kind: '3d', Icon: Box \}/);
  assert.match(catalog, /data-ai-card=\{one\.id\}/);
  assert.match(catalog, /data-ai-category=\{one\}/);
  /* the platform of the chosen card is switched from the card */
  assert.match(catalog, /<PlatformBadge platform=\{platform\} platforms=\{one\.platforms\} onChange=\{onPlatform\} statuses=\{statuses\} \/>/);
  assert.match(platform, /data-ai-platform=\{platform\}/);
  /* and the badge knows which platforms cannot run here (the server says), and says so */
  assert.match(platform, /ai\.platforms\.unavailable/);
  assert.match(page, /api\.aiPlatforms\(\)/);
});

test('the sound tab gathers the voice, music, sfx and Seed Audio entries over the existing panels', () => {
  assert.match(page, /<AudioSection projectId=\{projectId\} projectFolder=\{projectFolder\} onAddToTimeline=\{onAddToTimeline\} \/>/);
  assert.match(audioSection, /<AudioWorkbench domain="tts"/);
  assert.match(audioSection, /<AiGeneratePanel verb="music"/);
  assert.match(audioSection, /<AiGeneratePanel verb="sfx"/);
  assert.match(audioSection, /<OnlineMusicPanel/);
  assert.match(audioSection, /<SeedAudioPanel/);
  /* the entry the assets drawer used to carry is opened from here now */
  assert.match(audioSection, /data-ai-audio-entry=\{id\}/);
  assert.match(audioSection, /data-ai-audio-open=\{`\$\{id\}:\$\{action\}`\}/);
});

test('the person’s own workflows are imported here, and the dependency check has its place', () => {
  assert.match(mine, /data-ai-import-input=""/);
  assert.match(mine, /onImport\(\{ json, file: file\.name \}\)/);
  assert.match(mine, /data-ai-dependency-check=\{one\.id\}/);
  /* the check is written now (方案一 组 D): the button asks for the report, it does not say "not yet" */
  assert.match(page, /onCheck=\{\(workflow\) => void checkDeps\(workflow\)\}/);
  assert.match(page, /api\.aiDepsInspect/);
  assert.doesNotMatch(page, /onCheck=\{\(\) => setImportError\(t\('ai\.mine\.checkNotYet'\)\)\}/);
});

test('every language carries the AI page’s words, with the same placeholders', () => {
  const tables = { en, es, ja, ko, zhCN };
  const paths = [...leaves(en)].filter(([path]) => path === 'ai' || path.startsWith('ai.')).map(([path]) => path);
  assert.ok(paths.length > 40);
  for (const [name, table] of Object.entries(tables)) {
    const own = leaves(table);
    for (const path of paths) {
      const text = own.get(path);
      assert.equal(typeof text, 'string', `${name} has ${path}`);
      assert.deepEqual(placeholders(text!), placeholders(leaves(en).get(path)!), `${path} has the same placeholders in ${name}`);
    }
  }
  /* the words are not left in English in the other tables */
  for (const [name, table] of Object.entries(tables)) {
    if (name === 'en') continue;
    const own = leaves(table);
    assert.notEqual(own.get('ai.page.title'), leaves(en).get('ai.page.title'), `${name} says its own for the page title`);
  }
  /* and the words of its switch in the workspace: the tab, its tip, and the layout menu's own label for the page */
  for (const [name, table] of Object.entries(tables)) {
    const own = leaves(table);
    for (const path of ['workspacePages.ai', 'workspacePages.aiTip', 'layout.aiLayouts']) {
      assert.equal(typeof own.get(path), 'string', `${name} has ${path}`);
    }
    if (name === 'en') continue;
    assert.notEqual(own.get('workspacePages.aiTip'), leaves(en).get('workspacePages.aiTip'), `${name} says its own for the tab's tip`);
    assert.notEqual(own.get('layout.aiLayouts'), leaves(en).get('layout.aiLayouts'), `${name} says its own for the layout label`);
  }
});

test('the words of the AI page’s entry are in every language, not only its tip', () => {
  /* The AI page's entry is a tab in the top bar and a command in the palette (V3.6 D1), so the label it draws -
     'workspacePages.ai' - is a word somebody reads. Every table carries it, and the other languages say it in
     their own words: a half-translated entry is worse than none. */
  const tables = { en, es, ja, ko, zhCN };
  for (const [name, table] of Object.entries(tables)) {
    const own = leaves(table);
    for (const path of ['workspacePages.canvas', 'workspacePages.ai', 'workspacePages.title']) {
      assert.equal(typeof own.get(path), 'string', name + ' has ' + path);
    }
    if (name === 'en') continue;
    assert.notEqual(own.get('workspacePages.canvas'), leaves(en).get('workspacePages.canvas'), name + ' says its own for the Canvas page');
    assert.notEqual(own.get('workspacePages.title'), leaves(en).get('workspacePages.title'), name + ' says its own for the workspace’s title');
  }
});


test('the AI page goes back the way the canvas does: one button, the workspace pages\' own words', () => {
  /* the canvas carries "← back to the main screen"; the AI page used to say "back to the cut" in words of its own,
     a second name for the same journey. The page draws that same button now (and keeps its hook for the tests) */
  assert.match(page, /data-ai-close=""/);
  assert.match(page, /t\('workspacePages\.backToMain'\)/);
  assert.match(page, /<ArrowLeft size=\{13\} \/>/);
  assert.doesNotMatch(page, /t\('ai\.back'\)/, 'no second wording for the way back');
  assert.match(project, /t\('workspacePages\.backToMain'\)/, 'the canvas still says it');
});
