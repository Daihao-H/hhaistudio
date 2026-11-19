import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  addFolder, assignResult, autoSectionOf, emptyResultFolders, groupResults, hideResult, readResultFolders,
  removeFolder, renameFolder, resultFoldersKey, resultKeyOf, toggleSection, writeResultFolders, type ResultFolders,
} from './audio-result-folders.ts';

const store = () => {
  const kept = new Map<string, string>();
  return { kept, getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => { kept.set(key, value); } };
};

const result = (id: string, path: string, verb?: 'music' | 'sfx' | 'tts') => ({ id, name: path.split('/').pop()!, path, ...(verb ? { verb } : {}) });
const empty = () => emptyResultFolders();

test('a result is known by its Saved copy, else the project file, else the run', () => {
  assert.equal(resultKeyOf({ id: 'run-1', path: 'assets/a.mp3', play: 'saved/generated/music-a.mp3' }), 'saved/generated/music-a.mp3');
  assert.equal(resultKeyOf({ id: 'run-1', path: 'assets/a.mp3' }), 'assets/a.mp3');
  assert.equal(resultKeyOf({ id: 'run-1' }), 'run-1');
});

test('the automatic section: the verb first, then the filename prefix, else nothing said', () => {
  assert.equal(autoSectionOf(result('a', 'assets/a.mp3', 'tts')), 'tts');
  assert.equal(autoSectionOf(result('b', 'saved/generated/music-a.mp3')), 'music');
  assert.equal(autoSectionOf(result('c', 'saved/generated/sfx-a.mp3')), 'sfx');
  assert.equal(autoSectionOf(result('d', 'saved/generated/vo-a.mp3')), 'tts');
  assert.equal(autoSectionOf(result('e', 'saved/generated/voice-a.mp3')), 'tts');
  assert.equal(autoSectionOf(result('f', 'assets/take.mp3')), 'other');
  /* a run named by its words (the path says what it is) is classified by the path, not the title */
  assert.equal(autoSectionOf({ id: 'g', name: 'a quiet morning', path: 'saved/generated/music-g.mp3' }), 'music');
});

test('grouped into the person\'s folders first (an empty one stays), then the automatic ones that have anything', () => {
  const items = [
    result('a', 'saved/generated/music-a.mp3'),
    result('b', 'saved/generated/sfx-b.mp3'),
    result('c', 'saved/generated/vo-c.mp3'),
    result('d', 'assets/d.mp3'),
  ];
  let folders = empty();
  folders = addFolder(folders, 'Takes', 'f1');
  folders = addFolder(folders, 'Empty', 'f2');
  folders = assignResult(folders, 'saved/generated/sfx-b.mp3', 'f1');
  const sections = groupResults(items, folders);
  assert.deepEqual(sections.map((one) => [one.id, one.items.map((item) => item.id), one.items.length]), [
    ['f1', ['b'], 1], ['f2', [], 0], ['auto:music', ['a'], 1], ['auto:tts', ['c'], 1], ['auto:other', ['d'], 1],
  ]);
});

test('a hidden result is left out, and the same result listed twice is drawn once', () => {
  const items = [result('a', 'saved/generated/music-a.mp3'), result('a', 'saved/generated/music-a.mp3'), result('b', 'assets/b.mp3')];
  const folders = hideResult(empty(), 'saved/generated/music-a.mp3');
  assert.deepEqual(groupResults(items, folders).map((one) => one.items.map((item) => item.id)), [['b']]);
});

test('a folder renamed keeps its results; a folder removed sends them back to their automatic section', () => {
  let folders = addFolder(empty(), 'Takes', 'f1');
  folders = addFolder(folders, 'Other', 'f2');
  folders = assignResult(folders, 'saved/generated/music-a.mp3', 'f1');
  folders = renameFolder(folders, 'f1', '  Best takes ');
  assert.deepEqual(folders.folders[0], { id: 'f1', name: 'Best takes' });
  const after = removeFolder(folders, 'f1');
  assert.deepEqual(after.folders.map((one) => one.id), ['f2']);
  assert.deepEqual(after.assign, {});
  assert.deepEqual(groupResults([result('a', 'saved/generated/music-a.mp3')], after).map((one) => one.id), ['f2', 'auto:music']);
});

test('assigning to nothing, or to a folder that is not there, clears the assignment', () => {
  const folders = assignResult(addFolder(empty(), 'Takes', 'f1'), 'assets/a.mp3', 'f1');
  assert.deepEqual(folders.assign, { 'assets/a.mp3': 'f1' });
  assert.deepEqual(assignResult(folders, 'assets/a.mp3', null).assign, {});
  assert.deepEqual(assignResult(folders, 'assets/a.mp3', 'gone').assign, {});
});

test('a section folds and unfolds; a blank folder name makes no folder', () => {
  const folders = addFolder(empty(), '   ');
  assert.deepEqual(folders, empty());
  assert.deepEqual(toggleSection(empty(), 'auto:music').collapsed, ['auto:music']);
  assert.deepEqual(toggleSection(toggleSection(empty(), 'auto:music'), 'auto:music').collapsed, []);
});

test('the store is scoped by project, and a dirty read falls back to a sane shape', () => {
  const kept = store();
  writeResultFolders('D:/one', addFolder(empty(), 'Takes', 'f1'), kept);
  assert.deepEqual(readResultFolders('D:/one', kept).folders, [{ id: 'f1', name: 'Takes' }]);
  assert.deepEqual(readResultFolders('D:/two', kept), empty());
  assert.equal(resultFoldersKey(' D:/one '), 'hhai.audioResults.v1:D:/one');

  kept.setItem(resultFoldersKey('D:/one'), '{oops');
  assert.deepEqual(readResultFolders('D:/one', kept), empty());

  kept.setItem(resultFoldersKey('D:/one'), JSON.stringify({
    folders: [{ id: 'f1', name: '' }, { id: 'f2', name: 'Good' }, { id: 'f2', name: 'Again' }, 'nope'],
    assign: { a: 'f2', b: 'gone', c: 3 },
    collapsed: ['f2', 'auto:music', 'gone', 2],
    hidden: ['a', 'a', ''],
  } as unknown as ResultFolders));
  assert.deepEqual(readResultFolders('D:/one', kept), {
    folders: [{ id: 'f2', name: 'Good' }],
    assign: { a: 'f2' },
    collapsed: ['f2', 'auto:music'],
    hidden: ['a'],
  });
});

test('without a store the read is empty and the write is quietly skipped', () => {
  assert.deepEqual(readResultFolders('D:/one', null), empty());
  assert.doesNotThrow(() => writeResultFolders('D:/one', empty(), null));
});
