import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CURRENT_WORKSPACE_KEY, DEFAULT_WORKSPACE, DEFAULT_CANVAS_WORKSPACE, DEFAULT_AUDIO_WORKSPACE, DEFAULT_DELIVER_WORKSPACE, defaultWorkspace, parseWorkspaces, readWorkspaceLayout, readWorkspaceProfiles, readWorkspacePage, writeWorkspacePage, workspacePageKey, sameWorkspace, serializeWorkspaces, keepWorkspace, MAX_WORKSPACES, workspaceGeometry, workspacePresets, OPEN_PAGE_KEY, writeOpenPagePolicy } from './workspaces.ts';
import { LAYOUT_STRUCTURES, PAGE_PROFILES, isWorkspacePage } from './workspace-pages.ts';
import { defaultDockTree } from './workspace-dock.ts';

const storage = (entries: Record<string, string>) => ({ getItem: (key: string) => entries[key] ?? null });

test('the layout menu switches between the editing structures, all on the edit geometry', () => {
  assert.deepEqual([...LAYOUT_STRUCTURES], ['media', 'edit', 'composite', 'color', 'audio', 'deliver']);
  for (const page of LAYOUT_STRUCTURES) {
    assert.equal(PAGE_PROFILES[page].mode, 'edit', `${page} borrows the edit geometry`);
    assert.equal(PAGE_PROFILES[page].enabled, true, `${page} is selectable`);
  }
});

test('portable workspaces round-trip mode, docks, hidden panels, preferred sizes and automatic timeline fitting', () => {
  const saved = [{ id: 'my-edit', name: 'My edit', layout: { ...DEFAULT_WORKSPACE, timelineHeight: null, layers: true, inspector: false, libraryDock: 'bottom' as const, chatSide: 'right' as const, layersSide: 'right' as const, inspectorSide: 'left' as const, timelineEdge: 'top' as const, assetsWidth: 375, libraryHeight: 420, chatWidth: 520 } }, { id: 'board', name: 'Board', layout: DEFAULT_CANVAS_WORKSPACE }];
  assert.deepEqual(parseWorkspaces(serializeWorkspaces(saved)), saved);
  assert.equal(parseWorkspaces(serializeWorkspaces(saved))[0].layout.timelineHeight, null);
});

test('legacy named layouts keep their old chat drawer placement; one malformed row does not lose other layouts', () => {
  const { mode, libraryDock, libraryHeight, chatSide, layersSide, inspectorSide, timelineEdge, ...legacy } = DEFAULT_WORKSPACE;
  const valid = { id: 'a', name: '  My   layout  ', layout: legacy };
  const raw = JSON.stringify({ version: 1, layouts: [{ id: 'broken', name: 'Broken', layout: {} }, valid, valid, { ...valid, id: 'blank', name: ' ' }, { ...valid, id: 'duplicate-name', name: 'MY LAYOUT' }] });
  const rows = parseWorkspaces(raw);
  assert.deepEqual(rows.map(row => [row.id, row.name]), [['a', 'My layout']]);
  assert.equal(rows[0].layout.libraryDock, 'chat');
  assert.equal(rows[0].layout.mode, 'edit');
  const collision = parseWorkspaces(JSON.stringify({ version: 2, layouts: ['first','second'].map((name, i) => ({ id: 'x'.repeat(128) + i, name, layout: DEFAULT_WORKSPACE })) }));
  assert.equal(collision.length, 1, 'normalizing imported ids cannot produce duplicate React keys');
  for (const broken of [null, '{', '{}', '{"version":99,"layouts":[]}']) assert.deepEqual(parseWorkspaces(broken), []);
});

test('imported dimensions are bounded and invalid dimensions or dock enums are rejected', () => {
  const layout = readWorkspaceLayout({ ...DEFAULT_WORKSPACE, assetsWidth: -100, inspectorWidth: 1e9, timelineHeight: -1, libraryHeight: 2000 });
  assert.equal(layout?.assetsWidth, 220);
  assert.equal(layout?.inspectorWidth, 800);
  assert.equal(layout?.timelineHeight, 104);
  assert.equal(layout?.libraryHeight, 900);
  for (const patch of [{ chatWidth: NaN }, { timelineHeight: Infinity }, { libraryHeight: '400' }, { libraryDock: 'floating' }, { mode: 'bad' }]) assert.equal(readWorkspaceLayout({ ...DEFAULT_WORKSPACE, ...patch }), null);
});

test('the workspace bank holds 24 layouts, and permits renaming or updating at capacity without duplicate names', () => {
  let rows: import('./workspaces.ts').SavedWorkspace[] = [];
  for (let n = 0; n < MAX_WORKSPACES; n++) rows = keepWorkspace(rows, { id: String(n), name: `Layout ${n}`, layout: { ...DEFAULT_WORKSPACE } })!;
  assert.equal(rows.length, 24);
  assert.equal(keepWorkspace(rows, { id: 'extra', name: 'Extra', layout: DEFAULT_WORKSPACE }), null);
  const renamed = keepWorkspace(rows, { ...rows[1], name: ' My   edit ' })!;
  assert.equal(renamed[1].name, 'My edit');
  const updated = keepWorkspace(renamed, { ...renamed[1], layout: { ...DEFAULT_WORKSPACE, layers: true } })!;
  assert.equal(updated[1].layout.layers, true);
  assert.equal(keepWorkspace(updated, { ...updated[1], name: updated[0].name.toUpperCase() }), null);
  assert.equal(parseWorkspaces(serializeWorkspaces([...rows, { id: 'extra', name: 'Extra', layout: DEFAULT_WORKSPACE }])).length, 24);
});

test('every page profile restores independently, recovering a broken page without losing the others', () => {
  const edit = { ...DEFAULT_WORKSPACE, libraryDock: 'right' as const, assetsWidth: 487 };
  const canvas = { ...DEFAULT_CANVAS_WORKSPACE, libraryDock: 'bottom' as const, libraryHeight: 333, chat: false };
  assert.deepEqual(readWorkspaceProfiles(storage({ [CURRENT_WORKSPACE_KEY]: JSON.stringify({ version: 2, edit, canvas }) })), { edit, canvas, audio: DEFAULT_AUDIO_WORKSPACE, deliver: DEFAULT_DELIVER_WORKSPACE, media: defaultWorkspace('media'), color: defaultWorkspace('color'), composite: defaultWorkspace('composite') });
  assert.deepEqual(readWorkspaceProfiles(storage({ [CURRENT_WORKSPACE_KEY]: JSON.stringify({ version: 2, edit: {}, canvas }) })), { edit: DEFAULT_WORKSPACE, canvas, audio: DEFAULT_AUDIO_WORKSPACE, deliver: DEFAULT_DELIVER_WORKSPACE, media: defaultWorkspace('media'), color: defaultWorkspace('color'), composite: defaultWorkspace('composite') });
  assert.deepEqual(readWorkspaceProfiles({ getItem: () => { throw new Error('Storage unavailable'); } }), { edit: DEFAULT_WORKSPACE, canvas: DEFAULT_CANVAS_WORKSPACE, audio: DEFAULT_AUDIO_WORKSPACE, deliver: DEFAULT_DELIVER_WORKSPACE, media: defaultWorkspace('media'), color: defaultWorkspace('color'), composite: defaultWorkspace('composite') });
});

test('empty storage hands back the page defaults, never the old flat numbers', () => {
  const profiles = readWorkspaceProfiles(storage({}));
  assert.deepEqual(profiles.edit, DEFAULT_WORKSPACE);
  assert.equal(profiles.edit.assets, true);
  assert.equal(profiles.edit.assetsWidth, 460);
  assert.equal(profiles.edit.inspectorWidth, 380);
});

test('legacy panel preferences migrate once into edit, leaving canvas defaults independent', () => {  const result = readWorkspaceProfiles(storage({ 'openfilm.project.layers': '1', 'openfilm.project.inspector': '0', 'openfilm.project.layersW': '300', 'openfilm.project.timelineH': '456' }));
  assert.equal(result.edit.layers, true);
  assert.equal(result.edit.inspector, false);
  assert.equal(result.edit.layersWidth, 300);
  assert.equal(result.edit.timelineHeight, 456);
  assert.deepEqual(result.canvas, DEFAULT_CANVAS_WORKSPACE);
});

test('a narrow window temporarily docks the library below the workspace, retaining the preferred dock and size', () => {
  const layout = { ...DEFAULT_WORKSPACE, assets:true, libraryDock: 'right' as const, assetsWidth: 480 };
  const narrow = workspaceGeometry(layout, { width: 900, height: 700 }, 420);
  assert.equal(narrow.dock, 'bottom');
  assert.equal(narrow.responsive, true);
  assert.equal(narrow.inset.left, 420);
  assert.equal(narrow.library.width, 480);
  assert.equal(narrow.inset.bottom, 281);
  const wide = workspaceGeometry(layout, { width: 1800, height: 1000 }, 420);
  assert.equal(wide.dock, 'right');
  assert.equal(wide.library.width, 480);
  assert.equal(wide.responsive, false);
  assert.equal(layout.libraryDock, 'right');
  assert.equal(layout.assetsWidth, 480);
  const short = workspaceGeometry({ ...layout, libraryDock: 'bottom' }, { width: 1800, height: 600 }, 420);
  assert.equal(short.library.height, 208, 'the edit retains room for its viewer and timeline');
  assert.equal(workspaceGeometry({ ...DEFAULT_CANVAS_WORKSPACE, libraryDock: 'bottom' }, { width: 1800, height: 600 }, 420).library.height, 280);
});

test('library geometry stays inside the window, reserves chat and never overlaps the workspace for every dock', () => {
  for (const width of [0, 400, 800, 1200, 2200]) for (const height of [32, 400, 1000]) for (const chatSide of ['left', 'right'] as const) for (const libraryDock of ['left', 'right', 'bottom', 'chat'] as const) {
    const layout = { ...DEFAULT_WORKSPACE, assets:true, chatSide, libraryDock };
    const { library: box, inset, dock } = workspaceGeometry(layout, { width, height }, Math.min(width, 420));
    for (const n of Object.values(box)) assert.ok(Number.isFinite(n) && n >= 0);
    assert.ok(box.left + box.width <= width);
    assert.ok(box.top + box.height <= height);
    if (libraryDock === 'chat') assert.equal(inset.bottom, 0);
    else if (dock === 'left') assert.ok(box.left + box.width < inset.left);
    else if (dock === 'right') assert.ok(box.left > width - inset.right);
    else assert.ok(box.top > height - inset.bottom);
  }
});

test('browser layouts ignore unavailable chat, canvas ignores edit-only controls, and presets carry the intended page', () => {
  assert.equal(sameWorkspace(DEFAULT_WORKSPACE, { ...DEFAULT_WORKSPACE, chat: false, chatWidth: 600 }, false), true);
  assert.equal(sameWorkspace(DEFAULT_WORKSPACE, { ...DEFAULT_WORKSPACE, chat: false }, true), false);
  assert.equal(sameWorkspace(DEFAULT_CANVAS_WORKSPACE, { ...DEFAULT_CANVAS_WORKSPACE, layers: true, timelineHeight: 800 }, true), true);
  assert.equal(sameWorkspace(DEFAULT_WORKSPACE, DEFAULT_CANVAS_WORKSPACE, true), false);
  assert.equal(sameWorkspace(DEFAULT_AUDIO_WORKSPACE, DEFAULT_DELIVER_WORKSPACE, true), false, 'pages are never the same layout');
  for (const page of ['edit', 'canvas', 'audio', 'deliver'] as const) {
    const presets = workspacePresets(page);
    assert.equal(presets.find(row => row.id === 'focus')?.layout.page, page);
    assert.equal(presets.find(row => row.id === 'library')?.layout.libraryDock, 'bottom');
  }
});

test('a page validates; a missing one is read from its mode and an unknown one falls back instead of losing the layout', () => {
  assert.equal(isWorkspacePage('audio'), true);
  assert.equal(isWorkspacePage('unknown-future-page'), false);
  assert.equal(readWorkspaceLayout({ ...DEFAULT_WORKSPACE, page: 'unknown-future-page' })?.page, 'edit');
  assert.equal(readWorkspaceLayout({ ...DEFAULT_CANVAS_WORKSPACE, page: undefined, mode: 'canvas' })?.page, 'canvas');
  assert.equal(readWorkspaceLayout({ ...DEFAULT_WORKSPACE, page: 'audio' })?.page, 'audio');
  assert.equal(readWorkspaceLayout({ ...DEFAULT_WORKSPACE, page: 'audio' })?.mode, 'edit');
  assert.equal(readWorkspaceLayout({ ...DEFAULT_WORKSPACE, mode: 'bad' }), null);
});

test('a saved layout carrying the removed density field is still read and drops that field', () => {
  const saved = { ...DEFAULT_WORKSPACE, density: 'simple' };
  const read = readWorkspaceLayout(saved);
  assert.ok(read, 'an obsolete density field must not invalidate an old saved layout');
  assert.equal('density' in read, false);
  assert.equal(read.page, 'edit');
  assert.equal(read.timeline, DEFAULT_WORKSPACE.timeline);
});

test('v2 edits keep their tree, sizes and visibility while gaining a page; audio and deliver start from their own defaults', () => {
  const { page: _page, mixer: _mixer, scopes: _scopes, exportQueue: _exportQueue, mixerHeight: _mh, scopesWidth: _sw, exportQueueWidth: _ew, ...v2Edit } = DEFAULT_WORKSPACE;
  const tree = defaultDockTree({ ...DEFAULT_WORKSPACE, assets: true, layers: true, libraryDock: 'left' }, 333);
  const edit = { ...v2Edit, tree, assets: true, layers: true, inspector: false, assetsWidth: 401, timelineHeight: 333 };
  const { page: _cp, mixer: _cm, scopes: _cs, exportQueue: _ce, mixerHeight: _cmh, scopesWidth: _csw, exportQueueWidth: _cew, ...v2Canvas } = DEFAULT_CANVAS_WORKSPACE;
  const canvasTree = defaultDockTree(DEFAULT_CANVAS_WORKSPACE);
  const canvas = { ...v2Canvas, tree: canvasTree, chat: false };
  const profiles = readWorkspaceProfiles(storage({ [CURRENT_WORKSPACE_KEY]: JSON.stringify({ version: 2, edit, canvas }) }));
  assert.equal(profiles.edit.page, 'edit');
  assert.deepEqual(profiles.edit.tree, tree);
  assert.equal(profiles.edit.assetsWidth, 401);
  assert.equal(profiles.edit.timelineHeight, 333);
  assert.equal(profiles.edit.layers, true);
  assert.equal(profiles.edit.inspector, false);
  assert.equal(profiles.edit.mixer, false);
  assert.equal(profiles.edit.scopes, false);
  assert.equal(profiles.edit.exportQueue, false);
  assert.equal(profiles.canvas.page, 'canvas');
  assert.deepEqual(profiles.canvas.tree, canvasTree);
  assert.equal(profiles.canvas.chat, false);
  assert.deepEqual(profiles.audio, DEFAULT_AUDIO_WORKSPACE);
  assert.deepEqual(profiles.deliver, DEFAULT_DELIVER_WORKSPACE);
});

test('a v1 profile file migrates like v2, and the oldest project flags still make an edit page', () => {
  const v1 = readWorkspaceProfiles(storage({ 'openfilm.workspace.current.v1': JSON.stringify({ version: 1, edit: { ...DEFAULT_WORKSPACE, page: undefined, assetsWidth: 412 }, canvas: DEFAULT_CANVAS_WORKSPACE }) }));
  assert.equal(v1.edit.page, 'edit');
  assert.equal(v1.edit.assetsWidth, 412);
  assert.equal(v1.canvas.page, 'canvas');
  assert.deepEqual(v1.audio, DEFAULT_AUDIO_WORKSPACE);
  const flags = readWorkspaceProfiles(storage({ 'openfilm.project.layers': '1', 'openfilm.project.layersW': '310' }));
  assert.equal(flags.edit.page, 'edit');
  assert.equal(flags.edit.layers, true);
  assert.equal(flags.edit.layersWidth, 310);
  assert.deepEqual(flags.audio, DEFAULT_AUDIO_WORKSPACE);
  assert.deepEqual(flags.deliver, DEFAULT_DELIVER_WORKSPACE);
});

test('named layouts written before pages existed infer their page from the mode', () => {
  const { page: _page, mixer: _mixer, scopes: _scopes, exportQueue: _exportQueue, mixerHeight: _mh, scopesWidth: _sw, exportQueueWidth: _ew, ...edit } = DEFAULT_WORKSPACE;
  const { page: _cp, mixer: _cm, scopes: _cs, exportQueue: _ce, mixerHeight: _cmh, scopesWidth: _csw, exportQueueWidth: _cew, ...canvas } = DEFAULT_CANVAS_WORKSPACE;
  const rows = parseWorkspaces(JSON.stringify({ version: 2, layouts: [{ id: 'e', name: 'Old edit', layout: edit }, { id: 'c', name: 'Old canvas', layout: canvas }] }));
  assert.deepEqual(rows.map(row => [row.id, row.layout.page]), [['e', 'edit'], ['c', 'canvas']]);
});

test('each page saves, reads and resets on its own', () => {
  const edit = { ...DEFAULT_WORKSPACE, assetsWidth: 500 };
  const audio = { ...DEFAULT_AUDIO_WORKSPACE, inspector: false, assetsWidth: 288 };
  const deliver = { ...DEFAULT_DELIVER_WORKSPACE, timelineHeight: 260 };
  const profiles = readWorkspaceProfiles(storage({ [CURRENT_WORKSPACE_KEY]: JSON.stringify({ version: 3, edit, canvas: DEFAULT_CANVAS_WORKSPACE, audio, deliver }) }));
  assert.deepEqual(profiles.edit, edit);
  assert.deepEqual(profiles.audio, audio);
  assert.deepEqual(profiles.deliver, deliver);
  assert.deepEqual(profiles.canvas, DEFAULT_CANVAS_WORKSPACE);
  const reset = { ...profiles, audio: defaultWorkspace('audio') };
  assert.deepEqual(reset.edit, edit, 'resetting one page leaves the others alone');
  assert.deepEqual(reset.deliver, deliver);
  assert.deepEqual(reset.audio, DEFAULT_AUDIO_WORKSPACE);
});

test('named layouts round-trip with the v3 version and every page', () => {
  const saved = [
    { id: 'a', name: 'Audio', layout: DEFAULT_AUDIO_WORKSPACE },
    { id: 'd', name: 'Deliver', layout: DEFAULT_DELIVER_WORKSPACE },
  ];
  const raw = serializeWorkspaces(saved);
  assert.equal(JSON.parse(raw).version, 3);
  assert.deepEqual(parseWorkspaces(raw), saved);
});

test('a project remembers its last page, reading the old canvas flag and ignoring unknown values', () => {
  const memory = () => {
    const data: Record<string, string> = {};
    return { data, getItem: (key: string) => data[key] ?? null, setItem: (key: string, value: string) => { data[key] = value; } };
  };
  const store = memory();
  assert.equal(readWorkspacePage('p1', store), 'edit');
  writeWorkspacePage('p1', 'canvas', store);
  assert.equal(store.data[workspacePageKey('p1')], 'canvas');
  assert.equal(readWorkspacePage('p1', store), 'canvas');
  store.data[workspacePageKey('p2')] = 'unknown-future-page';
  store.data['openfilm.canvas.open:p2'] = '1';
  assert.equal(readWorkspacePage('p2', store), 'canvas');
  store.data['openfilm.canvas.open:p2'] = '0';
  assert.equal(readWorkspacePage('p2', store), 'edit');
  store.data[workspacePageKey('p3')] = 'audio';
  assert.equal(readWorkspacePage('p3', store), 'audio', 'an enabled page is restored');
  store.data[workspacePageKey('p4')] = 'deliver';
  assert.equal(readWorkspacePage('p4', store), 'deliver', 'Deliver is restored too');
  store.data[workspacePageKey('p5')] = 'gallery';
  assert.equal(readWorkspacePage('p5', store), 'edit', 'a page this build does not know is not restored onto');
});

test('the opening-page setting pins where a project lands, and 跟随上次 hands each project back to its own page', () => {
  const data: Record<string, string> = {};
  const store = { getItem: (key: string) => data[key] ?? null, setItem: (key: string, value: string) => { data[key] = value; } };
  writeWorkspacePage('p1', 'canvas', store);
  writeWorkspacePage('p2', 'edit', store);
  assert.equal(readWorkspacePage('p1', store), 'canvas', '缺省：跟随每个工程自己上次那页');
  writeOpenPagePolicy('edit', store);
  assert.equal(readWorkspacePage('p1', store), 'edit', '钉成永远主界面：画布工程也落主界面');
  assert.equal(data[workspacePageKey('p1')], 'canvas', '钉住不写进工程自己的记录，取消钉住就能回去');
  writeOpenPagePolicy('canvas', store);
  assert.equal(readWorkspacePage('p2', store), 'canvas', '钉成永远画布：主界面工程也落画布');
  writeOpenPagePolicy('last', store);
  assert.equal(readWorkspacePage('p1', store), 'canvas');
  assert.equal(readWorkspacePage('p2', store), 'edit');
  data[OPEN_PAGE_KEY] = 'deliver';
  assert.equal(readWorkspacePage('p2', store), 'edit', '认不出来的值当跟随上次');
});
