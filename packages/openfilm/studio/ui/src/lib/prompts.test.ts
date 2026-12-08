import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  PROMPT_CONTENT_MAX, duplicatePrompt, isAutoChoice, isDefaultChoice, normalizeTags,
  promptExcerpt, promptMatches, promptName, promptProblem, searchPrompts, toDraft,
  withChoice, skillCategory, skillsByCategory, loadPrompts, savePrompt, editPrompt,
  removePrompt, setPromptFavorite, CATEGORY_WORDS, type PromptApi, type PromptAsset,
} from './prompts.ts';

/**
 * 这个测试钉住提示词库（方案一 C26）的前端侧：
 *  - 一条提示词的样子与服务端一致（id/title/content/tags/favorite/created/updated）；
 *  - 搜索能命中标题、正文与标签，收藏的排在前面；
 *  - 存之前收拾干净：空标题不送、标签去重、正文去空白；
 *  - 空的正文与太长的正文都存不进去（上限与服务端 PROMPT_CONTENT_MAX 一样）；
 *  - 复制出来的是一条新的：标题带「（副本）」，收藏不跟着走；
 *  - 优化技能的三个媒体各是哪一个，改一个不动另一个。
 */

const one = (patch: Partial<PromptAsset> = {}): PromptAsset => ({
  id: 'p1', content: '一只在雨里的猫', tags: [], favorite: false, created: 1, updated: 2, ...patch,
});

test('a prompt has the shape the server keeps (studio/server/prompts.mjs)', () => {
  const prompt = one({ title: '雨中的猫', tags: ['cat', 'rain'], favorite: true, created: 10, updated: 20 });
  assert.equal(prompt.id, 'p1');
  assert.equal(prompt.title, '雨中的猫');
  assert.equal(prompt.content, '一只在雨里的猫');
  assert.deepEqual(prompt.tags, ['cat', 'rain']);
  assert.equal(prompt.favorite, true);
  assert.equal(prompt.created, 10);
  assert.equal(prompt.updated, 20);
});

test('a prompt shows its title, or the first line of its text when it has no title', () => {
  assert.equal(promptName({ title: '雨中的猫', content: 'x' }), '雨中的猫');
  assert.equal(promptName({ content: '\n\n  第一行\n第二行' }), '第一行');
  assert.equal(promptName({ content: '   ' }), '');
});

test('the search finds a prompt by its title, its text or a tag', () => {
  const prompt = one({ title: '雨中的猫', content: '一只在雨里的猫', tags: ['cat', 'rain'] });
  assert.equal(promptMatches(prompt, '雨中的猫'), true);
  assert.equal(promptMatches(prompt, '雨里'), true);
  assert.equal(promptMatches(prompt, 'CAT'), true);
  assert.equal(promptMatches(prompt, '猫'), true);
  assert.equal(promptMatches(prompt, '狗'), false);
  /* nothing asked for: everything is there */
  assert.equal(promptMatches(prompt, '   '), true);
});

test('the search lists the favourites first, then the ones changed last', () => {
  const list = [
    one({ id: 'old', updated: 1 }),
    one({ id: 'new', updated: 9 }),
    one({ id: 'kept', favorite: true, updated: 2 }),
  ];
  assert.deepEqual(searchPrompts(list, '').map((p) => p.id), ['kept', 'new', 'old']);
  assert.deepEqual(searchPrompts(list, '猫').map((p) => p.id), ['kept', 'new', 'old']);
});

test('the tags are cleaned: the empty ones go, the doubled ones stay once', () => {
  assert.deepEqual(normalizeTags([' cat ', 'cat', 'CAT', '', '  ', 'rain']), ['cat', 'rain']);
  assert.deepEqual(normalizeTags([]), []);
});

test('what is stored is trimmed, and an empty title is not stored at all', () => {
  assert.deepEqual(toDraft({ title: '   ', content: '  一只猫  ', tags: ['cat', 'cat'] }), { content: '一只猫', tags: ['cat'] });
  assert.deepEqual(toDraft({ title: ' 雨中的猫 ', content: 'x', tags: [] }), { title: '雨中的猫', content: 'x' });
});

test('an empty text and a text too long are both refused', () => {
  assert.equal(promptProblem({ content: '' }), 'empty');
  assert.equal(promptProblem({ content: '   ' }), 'empty');
  assert.equal(promptProblem({ content: 'x'.repeat(PROMPT_CONTENT_MAX + 1) }), 'too-long');
  assert.equal(promptProblem({ content: 'x'.repeat(PROMPT_CONTENT_MAX) }), null);
  assert.equal(promptProblem({ content: '一只猫' }), null);
});

test('a copy is a new one: its title says so, and it is not a favourite', () => {
  const draft = duplicatePrompt(one({ title: '雨中的猫', tags: ['cat'], favorite: true }), '（副本）');
  assert.equal(draft.title, '雨中的猫（副本）');
  assert.equal(draft.content, '一只在雨里的猫');
  assert.deepEqual(draft.tags, ['cat']);
  assert.equal((draft as { favorite?: boolean }).favorite, undefined);
});

test('the excerpt is one line, shortened when it is long', () => {
  assert.equal(promptExcerpt({ content: '一只\n在雨里\n的猫' }), '一只 在雨里 的猫');
  const short = promptExcerpt({ content: 'x'.repeat(200) }, 20);
  assert.equal(short.length, 20);
  assert.ok(short.endsWith('…'));
});

test('each kind of media has its own optimizing skill, and changing one leaves the others', () => {
  assert.equal(isAutoChoice('auto'), true);
  assert.equal(isAutoChoice('openfilm/prompt'), false);
  assert.equal(isDefaultChoice('default'), true);
  assert.equal(isDefaultChoice(undefined), false);
  const choice = withChoice({ image: 'auto' }, 'music', 'openfilm/prompt');
  assert.equal(choice.image, 'auto');
  assert.equal(choice.music, 'openfilm/prompt');
  assert.equal(choice.video, undefined);
});

test('a skill says which kind of media it is for, and the three are kept apart', () => {
  /* the server's own category wins */
  assert.equal(skillCategory({ uid: 'a/b', name: 'b', category: 'music' }), 'music');
  /* without one, the name and the description are read */
  assert.equal(skillCategory({ uid: 'openfilm/camera', name: 'camera moves', description: 'photo shots' }), 'image');
  assert.equal(skillCategory({ uid: 'openfilm/beat', name: 'beat', description: 'music and sfx' }), 'music');
  assert.equal(skillCategory({ uid: 'openfilm/cut', name: 'cut', description: 'video clips' }), 'video');
  assert.equal(skillCategory({ uid: 'openfilm/plan', name: 'plan', description: 'how a film is made' }), 'other');
  const grouped = skillsByCategory([
    { uid: 'a', name: 'camera' },
    { uid: 'b', name: 'beat', description: 'music' },
    { uid: 'c', name: 'plain' },
  ]);
  assert.deepEqual(grouped.image.map((s) => s.uid), ['a']);
  assert.deepEqual(grouped.music.map((s) => s.uid), ['b']);
  assert.deepEqual(grouped.video, []);
  assert.deepEqual(grouped.other.map((s) => s.uid), ['c']);
});

test('the words that say which kind of media a skill is for are the same on both ends', () => {
  /* 服务端是回答的那一头（GET /api/ai/skills 的 category），前端这一份只是没有分类时的兜底 —— 词表必须一样 */
  const server = readFileSync(new URL('../../../server/ai/skills.mjs', import.meta.url), 'utf8');
  for (const kind of ['image', 'music', 'video'] as const) {
    const found = server.match(new RegExp(`${kind}:\\s*\\[([^\\]]*)\\]`));
    assert.ok(found, `服务端也得有 ${kind} 那一组词`);
    const words = found[1].split(',').map((one) => one.trim().replace(/^'|'$/g, ''));
    assert.deepEqual(words, CATEGORY_WORDS[kind], `${kind} 的词表两边要一样`);
  }
});

/** 假的那一套接口：记下它被怎么问的，回答假的提示词。 */
const fakeApi = () => {
  const asked: { list?: unknown; created?: unknown; updated?: [string, unknown]; deleted?: string } = {};
  const one = (patch: Partial<PromptAsset> = {}): PromptAsset => ({ id: 'p1', content: 'x', tags: [], favorite: false, created: 1, updated: 2, ...patch });
  const api: PromptApi = {
    prompts: async (ask) => { asked.list = ask; return [one({ id: 'p1' }), one({ id: 'p2', favorite: true })]; },
    promptCreate: async (body) => { asked.created = body; return one({ id: 'new', ...body }); },
    promptUpdate: async (id, patch) => { asked.updated = [id, patch]; return one({ id, ...patch }); },
    promptDelete: async (id) => { asked.deleted = id; return { ok: true }; },
  };
  return { api, asked };
};

test('the prompts are read and written through the four methods api.ts already has', async () => {
  const { api, asked } = fakeApi();
  const list = await loadPrompts(api, { q: 'cat' });
  assert.equal(list.length, 2);
  assert.deepEqual(asked.list, { q: 'cat' });
  /* new: what is stored is cleaned first */
  const made = await savePrompt(api, { title: '  ', content: '  一只猫  ', tags: ['cat', 'cat'] });
  assert.equal(made.id, 'new');
  assert.deepEqual(asked.created, { content: '一只猫', tags: ['cat'] });
  /* edit */
  await editPrompt(api, 'p1', { content: '改了' });
  assert.deepEqual(asked.updated, ['p1', { content: '改了' }]);
  /* favourite: only that one field */
  await setPromptFavorite(api, one({ id: 'p9' }), true);
  assert.deepEqual(asked.updated, ['p9', { favorite: true }]);
  /* remove */
  await removePrompt(api, 'p9');
  assert.equal(asked.deleted, 'p9');
});
