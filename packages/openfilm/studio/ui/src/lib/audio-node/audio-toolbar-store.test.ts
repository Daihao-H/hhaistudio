import assert from 'node:assert/strict';
import test from 'node:test';
import { useAudioNodeToolbar, TOOLBAR_PRIMARY, TOOLBAR_SECONDARY, TOOLBAR_ACTIONS } from './audio-toolbar-store.ts';
import { applyOrigin, emptyForms, hasEveryModeForm, useSeedAudioPanel } from './seed-audio-panel-store.ts';
import { AUDIO_GEN_MODES, type AudioOrigin } from './audio-node-meta.ts';

const rect = (x: number, y: number, width = 100, height = 40) =>
  ({ x, y, width, height, top: y, left: x, right: x + width, bottom: y + height, toJSON: () => ({}) }) as DOMRect;

function freshToolbar() {
  useAudioNodeToolbar.getState().reset();
  return useAudioNodeToolbar;
}

function freshPanel() {
  useSeedAudioPanel.getState().reset();
  return useSeedAudioPanel;
}

test('toolbar: the seven things are grouped four, a divider, three', () => {
  assert.deepEqual([...TOOLBAR_ACTIONS], ['analyze', 'trim', 'speed', 'stem', 'storyboard', 'library', 'export']);
  assert.deepEqual([...TOOLBAR_PRIMARY], ['analyze', 'trim', 'speed', 'stem']);
  assert.deepEqual([...TOOLBAR_SECONDARY], ['storyboard', 'library', 'export']);
});

test('toolbar: picking a clip no longer floats the bar; picking another starts from a clean slate', () => {
  const t = freshToolbar();
  t.getState().select(['a']);
  assert.deepEqual(t.getState().selectedIds, ['a']);
  assert.equal(t.getState().visible, false, 'the bar is not raised any more — the disc carries the actions');
  t.getState().openPopover('speed');
  assert.equal(t.getState().activePopover, 'speed');
  t.getState().select(['b']);
  assert.equal(t.getState().activePopover, null, "the previous clip's popover does not follow the new selection");
  assert.equal(t.getState().activeDrawer, null);
});

test('toolbar: nothing picked hides the toolbar and closes what it had open', () => {
  const t = freshToolbar();
  t.getState().select(['a']);
  t.getState().openDrawer('analyze');
  t.getState().select([]);
  assert.equal(t.getState().visible, false);
  assert.equal(t.getState().activeDrawer, null);
});

test('toolbar: a repeated selection changes nothing', () => {
  const t = freshToolbar();
  t.getState().select(['a', 'b']);
  const before = t.getState();
  t.getState().select(['a', 'b']);
  assert.equal(t.getState(), before, 'the same selection is not a new state');
  t.getState().select(['b', 'a']);
  assert.notEqual(t.getState(), before, 'another order is another selection');
});

test('toolbar: a duplicate id is kept once', () => {
  const t = freshToolbar();
  t.getState().select(['a', 'a', 'b']);
  assert.deepEqual(t.getState().selectedIds, ['a', 'b']);
});

test('toolbar: hiding the toolbar closes its popover and drawer too', () => {
  const t = freshToolbar();
  t.getState().select(['a']);
  t.getState().openPopover('stem');
  t.getState().setVisible(false);
  assert.equal(t.getState().activePopover, null);
});

test('toolbar: Escape takes one layer at a time — a popover, then a drawer (the bar itself is never out)', () => {
  const t = freshToolbar();
  t.getState().select(['a']);
  t.getState().openDrawer('storyboard');
  assert.equal(t.getState().activeDrawer, 'storyboard');
  t.getState().openPopover('export');
  assert.equal(t.getState().activeDrawer, null, 'a popover and a drawer are never open together');

  assert.equal(t.getState().escape(), 'popover');
  assert.equal(t.getState().activePopover, null);
  assert.equal(t.getState().visible, false, 'the bar is not out under the popover — it is not out at all');

  t.getState().openDrawer('analyze');
  assert.equal(t.getState().escape(), 'drawer');
  assert.equal(t.getState().activeDrawer, null);

  assert.equal(t.getState().escape(), null, 'nothing left to close: the bar itself is never out');
});

test('toolbar: where the clip is gets written again on every measure, and an unchanged one is not a new state', () => {
  const t = freshToolbar();
  t.getState().select(['a']);
  t.getState().setAnchor(rect(10, 20), 'top');
  const first = t.getState();
  assert.equal(first.placement, 'top');
  t.getState().setAnchor(rect(10, 20), 'top');
  assert.equal(t.getState(), first, 'the same place does not re-render');
  t.getState().setAnchor(rect(10, 20), 'bottom');
  assert.equal(t.getState().placement, 'bottom', 'flipping is a change even at the same place');
  t.getState().setAnchor(rect(11, 20), 'bottom');
  assert.equal(t.getState().anchorRect?.x, 11);
  t.getState().setAnchor(null, 'top');
  assert.equal(t.getState().anchorRect, null);
});

test('toolbar: what is being done to a clip is kept by clip and taken off when it is done', () => {
  const t = freshToolbar();
  t.getState().select(['a', 'b']);
  t.getState().setBusy('a', 'analyze', 0.4);
  t.getState().setBusy('b', 'stem', 1.9);
  assert.deepEqual(t.getState().busy, { a: { type: 'analyze', progress: 0.4 }, b: { type: 'stem', progress: 1 } });
  t.getState().setBusy('b', 'stem', -2);
  assert.equal(t.getState().busy.b.progress, 0);
  t.getState().clearBusy('a');
  assert.deepEqual(Object.keys(t.getState().busy), ['b']);
  const before = t.getState();
  t.getState().clearBusy('a');
  assert.equal(t.getState(), before, 'clearing what is not there changes nothing');
});

test('panel: every mode has a form of its own from the start', () => {
  const p = freshPanel();
  assert.deepEqual([...AUDIO_GEN_MODES], ['generate', 'tts', 'dub', 'music']);
  assert.equal(hasEveryModeForm(p.getState().forms), true);
});

test('panel: switching modes keeps each mode form exactly as it was', () => {
  const p = freshPanel();
  p.getState().setForm('generate', { prompt: 'rain', duration: 12 });
  p.getState().setForm('tts', { text: '你好', voiceId: 'v-1' });
  p.getState().setForm('music', { genre: 'lo-fi', bpm: 84 });
  p.getState().setMode('tts');
  assert.equal(p.getState().activeMode, 'tts');
  p.getState().setMode('music');
  assert.equal(p.getState().activeMode, 'music');
  p.getState().setMode('generate');
  assert.equal(p.getState().forms.generate.prompt, 'rain');
  assert.equal(p.getState().forms.generate.duration, 12);
  assert.equal(p.getState().forms.tts.text, '你好');
  assert.equal(p.getState().forms.tts.voiceId, 'v-1');
  assert.equal(p.getState().forms.music.genre, 'lo-fi');
  assert.equal(p.getState().forms.music.bpm, 84);
});

test('panel: a change to one mode form does not touch the others', () => {
  const p = freshPanel();
  p.getState().setForm('dub', { voiceId: 'v-2' });
  assert.equal(p.getState().forms.dub.voiceId, 'v-2');
  assert.equal(p.getState().forms.dub.align, true, 'the rest of that form is as it was');
  assert.deepEqual(p.getState().forms.generate, emptyForms().generate);
});

test('panel: opening the panel closes the toolbar’s layers; closing it brings nothing back', () => {
  const t = freshToolbar();
  const p = freshPanel();
  t.getState().select(['a']);
  assert.equal(t.getState().visible, false, 'the bar is not raised any more');

  p.getState().openPanel();
  assert.equal(p.getState().open, true);
  assert.equal(t.getState().visible, false, 'the two levels never show at once');

  p.getState().closePanel();
  assert.equal(p.getState().open, false);
  assert.equal(t.getState().visible, false, 'the floating bar does not come back — the disc carries its actions');
});

test('panel: closing the panel with nothing selected leaves the toolbar hidden', () => {
  const t = freshToolbar();
  const p = freshPanel();
  p.getState().openPanel();
  p.getState().closePanel();
  assert.equal(t.getState().visible, false);
});

test('panel: closing a panel that is not open changes nothing', () => {
  const p = freshPanel();
  const before = p.getState();
  p.getState().closePanel();
  assert.equal(p.getState(), before);
});

test('panel: opening it from nothing keeps the last mode and model; from a clip it takes that clip record', () => {
  const p = freshPanel();
  p.getState().setMode('music');
  p.getState().setModel('seedaudio-1.5-pro');
  p.getState().setForm('music', { genre: 'jazz' });
  p.getState().closePanel();
  p.getState().openPanel();
  assert.equal(p.getState().activeMode, 'music', 'the panel remembers where it was left');
  assert.equal(p.getState().selectedModelId, 'seedaudio-1.5-pro');
  assert.equal(p.getState().forms.music.genre, 'jazz');

  const origin: AudioOrigin = { mode: 'tts', model: 'seedaudio-1.5', prompt: '读这段', voiceId: 'v-7', params: { speed: 1.3 } };
  p.getState().openPanel(origin, 'clip-1');
  assert.equal(p.getState().activeMode, 'tts');
  assert.equal(p.getState().selectedModelId, 'seedaudio-1.5');
  assert.equal(p.getState().sourceClipId, 'clip-1');
  assert.equal(p.getState().forms.tts.text, '读这段');
  assert.equal(p.getState().forms.tts.voiceId, 'v-7');
  assert.equal(p.getState().forms.tts.speed, 1.3);
  assert.equal(p.getState().forms.music.genre, 'jazz', "another mode's form is still as it was");
});

test('panel: a clip record fills the form of each mode back in from its own fields', () => {
  const forms = emptyForms();
  assert.equal(applyOrigin(forms, { mode: 'generate', model: 'm', prompt: 'wind', params: { duration: 9, loop: true, clarity: 'clean' } }).generate.duration, 9);
  assert.equal(applyOrigin(forms, { mode: 'generate', model: 'm', prompt: 'wind', params: { duration: 9, loop: true } }).generate.loop, true);
  assert.equal(applyOrigin(forms, { mode: 'generate', model: 'm', prompt: 'wind', params: { duration: 9, clarity: 'clean' } }).generate.clarity, 'clean');
  assert.equal(applyOrigin(forms, { mode: 'tts', model: 'm', params: { text: 'hi', pitch: 2 } }).tts.pitch, 2);
  assert.equal(applyOrigin(forms, { mode: 'dub', model: 'm', voiceId: 'v', params: { align: false, segments: [{ text: 'a', start: 0, end: 1 }] } }).dub.align, false);
  assert.deepEqual(applyOrigin(forms, { mode: 'dub', model: 'm', params: { segments: [{ text: 'a', start: 0, end: 1 }] } }).dub.segments, [{ text: 'a', start: 0, end: 1 }]);
  assert.equal(applyOrigin(forms, { mode: 'music', model: 'm', params: { genre: 'rock', bpm: 140, structure: ['intro'] } }).music.bpm, 140);
  assert.deepEqual(applyOrigin(forms, { mode: 'music', model: 'm', params: { genre: 'rock', structure: ['intro'] } }).music.structure, ['intro']);
});

test('panel: a clip record with nothing in it leaves the form as it was', () => {
  const forms = emptyForms();
  forms.generate.prompt = 'kept';
  const next = applyOrigin(forms, { mode: 'generate', model: 'm', params: null });
  assert.equal(next.generate.prompt, 'kept');
  assert.equal(next.generate.duration, 5);
});

test('panel: a field of the wrong kind in a clip record is not taken', () => {
  const forms = emptyForms();
  const next = applyOrigin(forms, {
    mode: 'music', model: 'm',
    params: { genre: 42, bpm: 'fast', duration: null, withDrums: 'yes', clarity: 'nope' },
  });
  assert.equal(next.music.genre, '', 'a genre that is not text is not a genre');
  assert.equal(next.music.bpm, 120);
  assert.equal(next.music.duration, 30);
  assert.equal(next.music.withDrums, true);
});

test('panel: the shared parts are kept apart from the mode forms', () => {
  const p = freshPanel();
  p.getState().setSmart({ polish: true, referenceAudio: 'assets/ref.wav' });
  p.getState().setInsertMode('newTrack');
  p.getState().setSampleRate(48000);
  p.getState().setPreviewPrompt(true);
  p.getState().setLocalInference(true);
  assert.deepEqual(p.getState().smart, { polish: true, denoise: false, referenceAudio: 'assets/ref.wav', saveToLibrary: false });
  assert.equal(p.getState().insertMode, 'newTrack');
  assert.equal(p.getState().sampleRate, 48000);
  assert.equal(p.getState().previewPrompt, true);
  assert.equal(p.getState().localInference, true);
  assert.equal(p.getState().forms.generate.prompt, '', 'none of that is a mode form');
});

test('panel: the service status and the task list are what the bottom bar shows', () => {
  const p = freshPanel();
  p.getState().setApiStatus('down');
  assert.equal(p.getState().apiStatus, 'down');
  p.getState().setApiStatus('ok');
  assert.equal(p.getState().apiStatus, 'ok');
  p.getState().setTasks([{ id: 't1', kind: 'generate', label: 'x', state: 'pending', progress: 0, position: 0, exclusive: false, params: null, createdAt: 0 }]);
  assert.equal(p.getState().tasks.length, 1);
});
