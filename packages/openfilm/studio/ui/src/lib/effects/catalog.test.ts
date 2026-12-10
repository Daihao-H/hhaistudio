/**
 * The catalogue's pure logic: searching, grouping, counting, the second drop check and the drag encoding.
 *
 * Every test drives the real registry (imported through './index.ts', which registers the builtins) but a static word
 * table instead of i18n — the same thing production binds `phrasesUnder(key, language)` to. That is what keeps the
 * three ways of naming one effect (its Chinese name, its English name, its id) honestly in one test.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import './index.ts';
import { en } from '../../i18n/en.ts';
import { zhCN } from '../../i18n/zh-CN.ts';
import { effectRegistry, addableEffectsOf, effectDefOf } from './registry.ts';
import type { EffectDef } from './model.ts';
import {
  CATEGORY_ORDER, canAddEffectTo, categoryCounts, defaultCategoryKeyOf, groupByCategory, initialCatalogState,
  previewInstanceOf, searchEffects,
} from './catalog.ts';
import type { SearchEffectsOptions, SearchTextResolver } from './catalog.ts';
import {
  FX_EFFECT_DRAG_TYPE, acceptsEffectDrag, clearEffectDrag, decodeEffectDrag, encodeEffectDrag, peekEffectDrag,
  readEffectDrag, setEffectDragData,
} from './catalog-drag.ts';

/** What `phrasesUnder(key, 'zh-CN')` returns for the builtins: the Chinese and the English words of each key. */
const PHRASES: Record<string, readonly string[]> = {
  'effects.adjust.brightness.title': ['亮度', 'Brightness'],
  'effects.adjust.brightness.description': ['让画面更亮或更暗。', 'Make the picture lighter or darker.'],
  'effects.adjust.contrast.title': ['对比度', 'Contrast'],
  'effects.adjust.saturate.title': ['饱和度', 'Saturation'],
  'effects.adjust.hue.title': ['色相', 'Hue'],
  'effects.adjust.grayscale.title': ['灰度', 'Grayscale'],
  'effects.blur.gaussian.title': ['高斯模糊', 'Gaussian blur'],
  'effects.blur.gaussian.description': ['均匀柔化画面。', 'Soften the picture evenly.'],
  'effects.blur.sharpen.title': ['锐化', 'Sharpen'],
  'effects.perspective.dropShadow.title': ['投影', 'Drop shadow'],
  'effects.perspective.stroke.title': ['描边', 'Stroke'],
  'effects.perspective.innerShadow.title': ['内阴影', 'Inner shadow'],
  'effects.color.lut.title': ['LUT', 'LUT'],
  'effects.keying.color.title': ['色键', 'Color key'],
  'effects.keying.color.description': ['纯色背景', 'solid-color background'],
  'effects.ai.cutout.title': ['AI 抠图', 'AI cutout'],
  'effects.ai.cutout.description': ['用 AI 抠像把主体从画面中分离，需要接入抠像服务。', 'Cut the subject out with AI matting. Needs the matting service.'],
  'effects.category.adjust': ['调整', 'Adjust'],
  'effects.category.blur-sharpen': ['模糊与锐化', 'Blur & sharpen'],
  'effects.category.distort': ['扭曲', 'Distort'],
  'effects.category.perspective': ['透视', 'Perspective'],
  'effects.category.stylize': ['风格化', 'Stylize'],
  'effects.category.motion': ['运动', 'Motion'],
  'effects.category.audio': ['音频', 'Audio'],
  'effects.category.keying': ['抠像', 'Keying'],
  'effects.category.generate': ['生成', 'Generate'],
  'effects.category.temporal': ['时间', 'Temporal'],
  'effects.category.ai': ['AI', 'AI'],
};

const RESOLVE: SearchTextResolver = { locale: 'zh-CN', phrases: (key: string) => PHRASES[key] ?? [] };

/** The catalogue list for a video clip, exactly as the panel asks for it. */
const VIDEO: readonly EffectDef[] = addableEffectsOf('video');

const ids = (defs: readonly EffectDef[]): string[] => defs.map((def) => def.id);

const search = (query: string, extra: Partial<SearchEffectsOptions> = {}): string[] =>
  ids(searchEffects(VIDEO, query, { resolve: RESOLVE, ...extra }));

/* ── searching ── */

test('one effect answers to its Chinese name, its English name and its id alike', () => {
  const chinese = search('亮度');
  assert.deepEqual(chinese, ['adjust.brightness']);
  assert.deepEqual(search('brightness'), chinese);
  assert.deepEqual(search('adjust.brightness'), chinese);
  /* trimmed and case-folded before matching, so a pasted word with spaces still lands */
  assert.deepEqual(search('  BRIGHTNESS  '), chinese);
});

test('a search matches titles, descriptions and category names by substring', () => {
  assert.deepEqual(search('高斯'), ['blur.gaussian']);
  assert.deepEqual(search('柔化'), ['blur.gaussian']);
  assert.deepEqual(search('模糊与锐化').sort(), ['blur.directional', 'blur.gaussian', 'blur.mosaic', 'blur.sharpen']);
  /* four effects live under `blur.`: gaussian, sharpen, directional and mosaic */
  assert.deepEqual(search('blur').sort(), ['blur.directional', 'blur.gaussian', 'blur.mosaic', 'blur.sharpen']);
  /* E-14: the cut-out answers to its own words, not to the keying category name */
  assert.deepEqual(search('抠图'), ['ai.cutout']);
  assert.deepEqual(search('cutout'), ['ai.cutout']);
});

test('descriptions take part in matching unless the caller opts out', () => {
  assert.deepEqual(search('darker'), ['adjust.brightness']);
  assert.deepEqual(search('darker', { includeDescription: false }), []);
});

test('an empty query filters nothing and hands back a shallow copy', () => {
  const all = searchEffects(VIDEO, '', { resolve: RESOLVE });
  assert.notEqual(all, VIDEO);
  assert.equal(all.length, VIDEO.length);
  assert.equal(all[0], VIDEO[0]);
  assert.deepEqual(ids(all), ids(VIDEO));
  assert.deepEqual(search('   '), ids(VIDEO));
  /* the input is never touched */
  assert.equal(VIDEO.length, 32);
});

test('special characters are matched literally and never throw', () => {
  assert.deepEqual(search('('), []);
  assert.deepEqual(search('a+b'), []);
  assert.deepEqual(search('*'), []);
  assert.deepEqual(search('\\'), []);
  assert.deepEqual(search('[.]'), []);
  /* every id is dotted, so a dot alone matches the whole list rather than acting as a wildcard */
  assert.deepEqual(search('.').sort(), ids(VIDEO).sort());
});

test('the category is an intersection with the query, not a replacement for it', () => {
  assert.deepEqual(search('', { category: 'perspective' }).sort(),
    ['perspective.dropShadow', 'perspective.innerShadow', 'perspective.stroke', 'perspective.vignette']);
  assert.deepEqual(search('blur', { category: 'perspective' }), []);
  assert.deepEqual(search('', { category: 'all' }), ids(VIDEO));
});

test('a medium drops fixed items and everything that does not apply', () => {
  const everything = [...effectRegistry.values()];
  const forVideo = searchEffects(everything, '', { resolve: RESOLVE, kind: 'video' });
  assert.equal(forVideo.length, 32);
  assert.deepEqual(forVideo.filter((def) => def.fixed === true), []);
  /* no addable audio effect exists yet, and the audio fixed items are not addable */
  assert.deepEqual(searchEffects(everything, '', { resolve: RESOLVE, kind: 'audio' }), []);
  /* the word is in one title and in the category's name, so every effect of that category answers to it */
  assert.deepEqual(ids(searchEffects(everything, '锐化', { resolve: RESOLVE, kind: 'video' })),
    ['blur.gaussian', 'blur.sharpen', 'blur.directional', 'blur.mosaic']);
});

/* ── grouping and counting ── */

test('the category order is fixed and covers every registered category', () => {
  assert.deepEqual([...CATEGORY_ORDER],
    ['color', 'adjust', 'blur-sharpen', 'distort', 'perspective', 'stylize', 'motion', 'generate', 'temporal', 'audio', 'keying', 'ai']);
  for (const def of effectRegistry.values()) {
    assert.ok(CATEGORY_ORDER.includes(def.category), `${def.id} has an unknown category ${def.category}`);
  }
  assert.equal(defaultCategoryKeyOf('blur-sharpen'), 'effects.category.blur-sharpen');
});

test('counts are the addable cards per category, in the fixed order', () => {
  assert.deepEqual(categoryCounts(VIDEO), {
    color: 6, adjust: 9, 'blur-sharpen': 4, distort: 1, perspective: 4, stylize: 3,
    motion: 0, generate: 3, temporal: 0, audio: 0, keying: 1, ai: 1,
  });
});

test('grouping produces every category bucket, empty ones included', () => {
  const buckets = groupByCategory(VIDEO);
  assert.deepEqual(buckets.map((bucket) => bucket.category), [...CATEGORY_ORDER]);
  assert.equal(buckets.reduce((sum, bucket) => sum + bucket.count, 0), VIDEO.length);
  for (const bucket of buckets) {
    assert.equal(bucket.count, bucket.defs.length);
    assert.equal(bucket.empty, bucket.count === 0);
    for (const def of bucket.defs) assert.equal(def.category, bucket.category);
  }
  assert.deepEqual(buckets.filter((bucket) => bucket.empty).map((bucket) => bucket.category),
    ['motion', 'temporal', 'audio']);
  assert.deepEqual(buckets.find((bucket) => bucket.category === 'blur-sharpen')?.defs.map((def) => def.id),
    ['blur.gaussian', 'blur.sharpen', 'blur.directional', 'blur.mosaic']);
});

test('the panel opens with no query, every category and empty ones hidden', () => {
  assert.deepEqual({ ...initialCatalogState }, { query: '', category: 'all', collection: 'all', showAllCategories: false });
  /* frozen: closing a panel hands this very object back, so a stray write would poison every later opening */
  assert.throws(() => { (initialCatalogState as { query: string }).query = 'x'; }, TypeError);
});

/* ── the second check before a write ── */

test('canAddEffectTo accepts addable effects of the medium and nothing else', () => {
  assert.equal(canAddEffectTo('adjust.brightness', 'video'), true);
  assert.equal(canAddEffectTo('blur.gaussian', 'mg'), true);
  assert.equal(canAddEffectTo('adjust.brightness', 'audio'), false);
  assert.equal(canAddEffectTo('fixed.motion', 'video'), false);
  assert.equal(canAddEffectTo('fixed.volume', 'audio'), false);
  assert.equal(canAddEffectTo('no.such.effect', 'video'), false);
  assert.equal(canAddEffectTo('', 'video'), false);
});

/* ── drag encoding ── */

test('a drag payload survives encoding and decoding', () => {
  const payload = { effectId: 'adjust.brightness', source: 'catalog' } as const;
  assert.deepEqual(decodeEffectDrag(encodeEffectDrag(payload)), payload);
  /* unknown extra keys are dropped rather than carried along */
  assert.deepEqual(decodeEffectDrag('{"effectId":"blur.gaussian","source":"catalog","extra":1}'),
    { effectId: 'blur.gaussian', source: 'catalog' });
});

test('anything that is not our own payload decodes to null', () => {
  assert.equal(decodeEffectDrag(undefined), null);
  assert.equal(decodeEffectDrag(null), null);
  assert.equal(decodeEffectDrag(''), null);
  assert.equal(decodeEffectDrag('not json'), null);
  assert.equal(decodeEffectDrag('{}'), null);
  assert.equal(decodeEffectDrag('[]'), null);
  assert.equal(decodeEffectDrag('"adjust.brightness"'), null);
  assert.equal(decodeEffectDrag('{"effectId":"","source":"catalog"}'), null);
  assert.equal(decodeEffectDrag('{"effectId":"   ","source":"catalog"}'), null);
  assert.equal(decodeEffectDrag('{"effectId":42,"source":"catalog"}'), null);
  assert.equal(decodeEffectDrag('{"source":"catalog"}'), null);
  /* a source this version does not know is refused instead of guessed at */
  assert.equal(decodeEffectDrag('{"effectId":"adjust.brightness","source":"badge"}'), null);
});

/** A data transfer stand-in: `setData` writes into a map, `types` grows as it does, `getData` reads it back. */
function fakeTransfer(initial: Record<string, string> = {}): {
  store: Map<string, string>;
  data: Pick<DataTransfer, 'setData' | 'getData' | 'types'>;
} {
  const store = new Map<string, string>(Object.entries(initial));
  const types: string[] = Object.keys(initial);
  const data: Pick<DataTransfer, 'setData' | 'getData' | 'types'> = {
    setData: (format: string, value: string) => {
      store.set(format, value);
      if (!types.includes(format)) types.push(format);
    },
    getData: (format: string) => store.get(format) ?? '',
    get types() { return types; },
  };
  return { store, data };
}

test('a drag start writes our MIME type and the bare id, and is readable while the data is hidden', () => {
  clearEffectDrag();
  const { store, data } = fakeTransfer();
  setEffectDragData(data, { effectId: 'adjust.brightness', source: 'catalog' });

  assert.equal(store.get('text/plain'), 'adjust.brightness');
  assert.deepEqual(decodeEffectDrag(store.get(FX_EFFECT_DRAG_TYPE)),
    { effectId: 'adjust.brightness', source: 'catalog' });
  assert.equal(acceptsEffectDrag(data), true);
  assert.deepEqual(readEffectDrag(data), { effectId: 'adjust.brightness', source: 'catalog' });

  /* a target that cannot read the data still learns what is coming from the live payload */
  const empty = fakeTransfer();
  assert.equal(empty.data.getData(FX_EFFECT_DRAG_TYPE), '');
  assert.deepEqual(readEffectDrag(empty.data), { effectId: 'adjust.brightness', source: 'catalog' });

  clearEffectDrag();
  assert.equal(peekEffectDrag(), null);
  /* the live payload is gone, so a data transfer with nothing on it is not an effect drag */
  assert.equal(readEffectDrag(empty.data), null);
});

test('a broken payload starts no drag and a foreign drag is never accepted', () => {
  clearEffectDrag();
  const { store, data } = fakeTransfer();
  setEffectDragData(data, { effectId: '   ', source: 'catalog' });
  assert.equal(store.size, 0);
  assert.equal(peekEffectDrag(), null);
  assert.equal(acceptsEffectDrag(data), false);
  assert.equal(acceptsEffectDrag(null), false);
  assert.equal(acceptsEffectDrag(undefined), false);
  /* a drag of a project file (the timeline's other kind of drag) is not an effect */
  assert.equal(acceptsEffectDrag(fakeTransfer({ 'application/x-openfilm-resource': '{}' }).data), false);
});

/* ── words ── */

/** Every leaf of a words table as `path → text`. */
function flatten(value: unknown, prefix = ''): Map<string, string> {
  const out = new Map<string, string>();
  if (typeof value === 'string') {
    out.set(prefix, value);
    return out;
  }
  if (value && typeof value === 'object') {
    for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
      for (const [path, text] of flatten(child, prefix ? `${prefix}.${key}` : key)) out.set(path, text);
    }
  }
  return out;
}

const placeholders = (text: string): string[] => [...text.matchAll(/\{\w+\}/g)].map((match) => match[0]).sort();

test('the catalogue speaks both languages: same keys, no blanks, same placeholders', () => {
  const english = flatten(en.effects.catalog);
  const chinese = flatten(zhCN.effects?.catalog);

  /* every key the panel reads is there in both tables */
  const required = [
    'title', 'search.placeholder', 'search.clear', 'category.all', 'collection.all', 'collection.favorites', 'collection.recent',
    'favorite', 'unfavorite', 'showAllCategories', 'soon', 'appliesTo',
    'added', 'add', 'close', 'empty.search', 'empty.noEffects', 'empty.allHidden', 'empty.favorites', 'empty.recent', 'drop.invalid', 'drop.chain',
    'preview.simplified', 'hint.dblclick', 'hint.drag',
  ];
  for (const path of required) assert.ok(english.has(path), `effects.catalog.${path} is missing in English`);
  assert.deepEqual([...chinese.keys()].sort(), [...english.keys()].sort());

  for (const [path, text] of english) {
    assert.ok(text.trim().length > 0, `effects.catalog.${path} is blank in English`);
    const translated = chinese.get(path) ?? '';
    assert.ok(translated.trim().length > 0, `effects.catalog.${path} is blank in Chinese`);
    assert.deepEqual(placeholders(translated), placeholders(text), `effects.catalog.${path} placeholders differ`);
  }
});

test('every key the catalogue UI asks for is there in both languages', () => {
  const english = flatten(en.effects);
  const chinese = flatten(zhCN.effects);
  /* the paths the panel, the cards, the chain panel and the timeline read, template-built ones expanded */
  const used = [
    'catalog.title', 'catalog.close', 'catalog.search.placeholder', 'catalog.search.clear', 'catalog.category.all',
    'catalog.collection.all', 'catalog.collection.favorites', 'catalog.collection.recent', 'catalog.favorite', 'catalog.unfavorite',
    'catalog.showAllCategories', 'catalog.soon', 'catalog.appliesTo', 'catalog.added', 'catalog.drop.chain',
    'catalog.drop.invalid', 'catalog.empty.search', 'catalog.empty.noEffects', 'catalog.empty.allHidden', 'catalog.empty.favorites', 'catalog.empty.recent',
    'catalog.hint.dblclick', 'catalog.hint.drag', 'catalog.preview.simplified',
    ...['video', 'image', 'audio', 'mg'].map((kind) => `catalog.kind.${kind}`),
    ...CATEGORY_ORDER.map((category) => `category.${category}`),
    /* the P0 keys these screens also read */
    'add.label', 'panel.empty', 'panel.noFixed', 'section.chain', 'step.add', 'unknown.title',
  ];
  for (const path of used) {
    assert.ok((english.get(path) ?? '').trim().length > 0, `effects.${path} is missing in English`);
    assert.ok((chinese.get(path) ?? '').trim().length > 0, `effects.${path} is missing in Chinese`);
  }
});

/* ── what T05 closes: the corners the panel actually meets ── */

test('a category and a medium are both applied, and never cancel each other', () => {
  const everything = [...effectRegistry.values()];
  /* adjust × sound: the correction effects are pictures', so nothing is left */
  assert.deepEqual(searchEffects(everything, '', { resolve: RESOLVE, category: 'adjust', kind: 'audio' }), []);
  assert.deepEqual(ids(searchEffects(everything, '', { resolve: RESOLVE, category: 'adjust', kind: 'video' })),
    ['adjust.brightness', 'adjust.contrast', 'adjust.saturate', 'adjust.hue', 'adjust.grayscale', 'adjust.highlights', 'adjust.shadows', 'adjust.light', 'adjust.fade']);
  /* a reserved, empty category stays empty whatever is typed into the search box */
  assert.deepEqual(searchEffects(everything, 'adjust', { resolve: RESOLVE, category: 'ai', kind: 'video' }), []);
});

test('an empty list still yields every category bucket, all of them empty', () => {
  const buckets = groupByCategory([]);
  assert.deepEqual(buckets.map((bucket) => bucket.category), [...CATEGORY_ORDER]);
  for (const bucket of buckets) {
    assert.deepEqual(bucket.defs, []);
    assert.equal(bucket.count, 0);
    assert.equal(bucket.empty, true);
  }
  assert.deepEqual(categoryCounts([]), {
    color: 0, adjust: 0, 'blur-sharpen': 0, distort: 0, perspective: 0, stylize: 0,
    motion: 0, generate: 0, temporal: 0, audio: 0, keying: 0, ai: 0,
  });
});

test('the counts add up to the cards the catalogue shows, for every medium', () => {
  for (const kind of ['video', 'image', 'mg', 'audio'] as const) {
    const defs = addableEffectsOf(kind);
    const counts = categoryCounts(defs);
    const total = Object.values(counts).reduce((sum, count) => sum + count, 0);
    assert.equal(total, defs.length, `counts do not add up for ${kind}`);
    assert.deepEqual(Object.keys(counts).sort(), [...CATEGORY_ORDER].sort());
  }
});

/* ── the instance a hover paints (T04) ── */

test('a hovered effect shows: a no-op default is previewed at half its range', () => {
  assert.equal(previewInstanceOf(effectDefOf('adjust.brightness')!).params.amount, 50);
  assert.equal(previewInstanceOf(effectDefOf('adjust.hue')!).params.amount, 90);
  assert.equal(previewInstanceOf(effectDefOf('blur.gaussian')!).params.amount, 20);
  /* a stroke is nothing at width 0: the hover shows one */
  assert.equal(previewInstanceOf(effectDefOf('perspective.stroke')!).params.width, 10);
});

test('an effect whose defaults already paint keeps them, and every preview stays in range', () => {
  for (const def of VIDEO) {
    const preview = previewInstanceOf(def);
    assert.equal(preview.effectId, def.id);
    assert.equal(preview.enabled, true);
    assert.notEqual(preview.id, '');

    const numeric = def.params.filter((spec) => spec.kind === 'number' || spec.kind === 'percent' || spec.kind === 'angle');
    const neutral = numeric.length > 0 && numeric.every((spec) => Number(spec.default) === 0);
    if (!neutral) {
      /* a shadow's own offset shows it as it is: nothing is invented for it */
      assert.deepEqual(preview.params, {}, `${def.id} should keep its defaults`);
    }

    for (const spec of def.params) {
      if (!(spec.key in preview.params)) continue;
      const value = Number(preview.params[spec.key]);
      assert.ok(Number.isFinite(value), `${def.id}.${spec.key} is not a number`);
      if (spec.min != null) assert.ok(value >= spec.min, `${def.id}.${spec.key} is below its minimum`);
      if (spec.max != null) assert.ok(value <= spec.max, `${def.id}.${spec.key} is above its maximum`);
      if (neutral) assert.notEqual(value, 0, `${def.id}.${spec.key} previews its own no-op`);
    }
  }
  /* the registry is read, never written: previewing changes nothing that a later add would see */
  assert.deepEqual(effectDefOf('adjust.brightness')!.params.map((spec) => spec.default), [0]);
});

/* ── the doors that open the catalogue (R1 / T02) ── */

/*
 * The catalogue is a **controlled** popover: `Popover` only reports what the trigger asked for (`onOpenChange(!open)`),
 * and the chain panel owns `catalogOpen`. So both halves of the toggle have to meet somewhere, and the bug this guards
 * (B1: `+` did nothing) was exactly a discarded `true` branch — a wiring gap no pure function can express. Read as
 * text, the way `stage-window.test.ts` states its invariant.
 *
 * The cost of that form is that these two read the components as *text*: reformatting the `onOpenChange` arrow or
 * renaming `onOpen` turns them red without anything being wrong. That is the trade for catching the one class of bug
 * this feature actually shipped — **whoever touches that wiring, adjust these two with it** rather than deleting them.
 */
test('the header + and the stack add row both open the catalogue', () => {
  const panel = readFileSync(new URL('../../components/effects/EffectCatalogPanel.tsx', import.meta.url), 'utf8');
  assert.match(panel, /open,\s*onOpen,/, 'the panel takes an `onOpen` beside `onClose`');
  assert.match(panel, /onOpenChange=\{\(next\) => \{ if \(next\)/, 'and reports the opening half to it');
  assert.match(panel, /onOpen\(\)/, 'which turns the panel on');

  const chain = readFileSync(new URL('../../components/effects/EffectChainPanel.tsx', import.meta.url), 'utf8');
  assert.match(chain, /<EffectCatalogPanel open=\{catalogOpen\} onOpen=\{\(\) => setCatalogOpen\(true\)\}/,
    'the `+` hands the opening back to the state that owns it');
  /* two entrances, one state: the title bar's `+`, and the row at the foot of the stack */
  assert.ok((chain.match(/setCatalogOpen\(true\)/g) ?? []).length >= 2,
    'both entrances open the very same catalogue');
  assert.ok(chain.includes('<EffectCatalogPanel'), 'the catalogue is still the effects section’s aside');
  /* the row that stays on screen: an empty chain has to say what to do next, and the timeline no longer does */
  assert.match(chain, /data-fx-add-row/, 'the stack ends with an add row');
  assert.match(chain, /onClick=\{\(event\) => openCatalogFromRow\(event\.currentTarget\)\}/,
    'which opens the catalogue the `+` opens, handing over its own element');
  /* the panel points at the control that was used: the header's `+` or the row that opened it */
  assert.match(chain, /anchor=\{catalogOpener\}/, 'the catalogue is told which control opened it');
  assert.match(chain, /catalogOpener\.current = null/, 'and forgets that control as soon as it closes');
});

test('the FX badge is gone from the timeline and from the app around it', () => {
  const timeline = readFileSync(new URL('../../components/Timeline.tsx', import.meta.url), 'utf8');
  const view = readFileSync(new URL('../../components/ProjectView.tsx', import.meta.url), 'utf8');
  /* the clip's info strip carries no FX node, and nothing hands one in: the inspector is the only entrances left */
  assert.doesNotMatch(timeline, /fxBadge/, 'the timeline takes no badge node');
  assert.doesNotMatch(view, /<FxBadge/, 'and the app draws none');
  assert.doesNotMatch(view, /timelineMenuWithFx/, 'a clip’s menu is the plain one again');
});

test('collection views keep global order, show their own count and centralize recent-use recording', () => {
  const panel = readFileSync(new URL('../../components/effects/EffectCatalogPanel.tsx', import.meta.url), 'utf8');
  assert.match(panel, /ui\.collection === 'all' \? shown\.map\(bucketBlock\)/);
  assert.match(panel, /\{list\.map\(cardOf\)\}/);
  assert.match(panel, /category\.all'\)\} \(\{collectionDefs\.length\}\)/);

  const view = readFileSync(new URL('../../components/ProjectView.tsx', import.meta.url), 'utf8');
  assert.match(view, /addEffect: \(loc, effectId\) => \{ film\.fx\.addEffect\(loc, effectId\); recordRecentEffect\(effectId\); \}/);
  assert.match(view, /addEffectAt: \(loc, effectId, index, id\) => \{ film\.fx\.addEffectAt\(loc, effectId, index, id\); recordRecentEffect\(effectId\); \}/);
  assert.match(view, /film\.fx\.addEffect\(loc, effectId\);\s*recordRecentEffect\(effectId\);\s*requestReveal\(loc\)/);
});

test('the favorite button consumes keyboard activation instead of adding its card', () => {
  const card = readFileSync(new URL('../../components/effects/CatalogEffectCard.tsx', import.meta.url), 'utf8');
  assert.match(card, /onKeyDown=\{\(event\) => event\.stopPropagation\(\)\}/);
});

test('Escape gives up the search words before the panel (B1b)', () => {
  const panel = readFileSync(new URL('../../components/effects/EffectCatalogPanel.tsx', import.meta.url), 'utf8');
  /* the popover eats Esc on `window` in the capture phase, so the field itself can never win: the hook it offers is
     the only place that can decide to spend the key instead of closing */
  assert.match(panel, /onEscapeKeyDown=\{/);
  assert.doesNotMatch(panel, /onKeyDown=\{\(event\) => \{ if \(event\.key === 'Escape'/,
    'the field does not pretend to handle Esc on its own');
});
