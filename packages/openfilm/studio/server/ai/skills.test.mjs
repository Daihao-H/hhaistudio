import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { HttpError } from '../http.mjs';
import { skillsRoute } from './skills.mjs';

/**
 * 这个测试钉住什么：
 *  - 技能按图片/音乐/视频三类分好（分类是**推出来的**，不是既有字段 —— 这一点钉住，免得以后当成事实）；
 *  - 一个技能的话与它带来的文件都在答案里；
 *  - 「按媒体用哪个技能优化」读写往返存在既有的 prefs.optimizeSkill 里；
 *  - 写一个不存在的技能 uid 是拒绝的，不拿别的顶替。
 */

/** 一次调用（像 server.mjs 那样：路径拆开，每一段解码）。 */
const call = async (/** @type {any} */ deps, /** @type {string} */ method, /** @type {string} */ path, /** @type {unknown} */ body) => {
  const res = { status: 0, body: '', writeHead(/** @type {number} */ s) { this.status = s; }, end(/** @type {string} */ b) { this.body = b; } };
  const parts = path.split('?')[0].split('/').filter(Boolean).map(decodeURIComponent);
  const req = Object.assign(Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))]), { method, url: `/api/ai/${path}` });
  try {
    await skillsRoute(/** @type {any} */ (req), /** @type {any} */ (res), parts, deps);
    return { status: res.status, body: res.body ? JSON.parse(res.body) : null, error: null };
  } catch (e) {
    if (e instanceof HttpError) return { status: e.status, body: { error: e.message, ...(e.extra ?? {}) }, error: e };
    throw e;
  }
};

/** 一份在内存里的 prefs。 */
const prefsOf = (start = {}) => {
  const data = { promptAssistant: null, optimizeSkill: null, ...start };
  return {
    data,
    read: () => data,
    write: (/** @type {Record<string, any>} */ patch) => {
      for (const [key, value] of Object.entries(patch)) {
        if (value && typeof value === 'object' && !Array.isArray(value) && data[key] && typeof data[key] === 'object') data[key] = { ...data[key], ...value };
        else data[key] = value;
      }
      return data;
    },
  };
};

/** 一个技能（像既有来源里读出来的那些）：一个文件夹、一个 SKILL.md。 */
const skillOf = (/** @type {string} */ folder, /** @type {string} */ name, /** @type {string} */ description, /** @type {string} */ body, /** @type {string[]} */ extra = []) => {
  const dir = join(folder, name);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'SKILL.md'), `---\nname: ${name}\ndescription: ${description}\n---\n\n${body}\n`);
  for (const file of extra) writeFileSync(join(dir, file), 'x');
  return {
    uid: `local/${name}`,
    name,
    description,
    folder: dir,
    source: 'mine',
    file: join(dir, 'SKILL.md'),
    scripts: [],
  };
};

test('技能按图片、音乐、视频三类分好，别的算 other', async () => {
  const root = mkdtempSync(join(tmpdir(), 'of-skills-'));
  try {
    const skills = [
      skillOf(root, 'poster', 'make a poster of a cat', 'poster rules'),
      skillOf(root, 'song', 'write a song for a film', 'song rules'),
      skillOf(root, 'clip', 'cut a video clip', 'clip rules'),
      skillOf(root, 'house', 'how a house is built', 'house rules'),
    ];
    const deps = { prefs: prefsOf(), skills: () => skills };
    const got = await call(deps, 'GET', 'skills');
    assert.equal(got.status, 200);
    const byName = Object.fromEntries(got.body.skills.map((/** @type {any} */ s) => [s.name, s]));
    assert.equal(byName.poster.category, 'image');
    assert.equal(byName.song.category, 'music');
    assert.equal(byName.clip.category, 'video');
    assert.equal(byName.house.category, 'other');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('技能的话与它带来的文件都在答案里', async () => {
  const root = mkdtempSync(join(tmpdir(), 'of-skills-'));
  try {
    const skills = [skillOf(root, 'poster', 'make a poster', 'always use warm light', ['style.png'])];
    const deps = { prefs: prefsOf(), skills: () => skills };
    const got = await call(deps, 'GET', 'skills');
    const one = got.body.skills[0];
    assert.equal(one.uid, 'local/poster');
    assert.equal(one.name, 'poster');
    assert.ok(one.instructions.includes('always use warm light'), '技能的话要拿出来');
    assert.ok(one.refs.includes('style.png'), '技能带来的文件要列出来');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('「按媒体用哪个技能优化」读写往返，存在既有的 prefs.optimizeSkill 里', async () => {
  const prefs = prefsOf();
  const deps = { prefs, skills: () => [{ uid: 'local/poster', name: 'poster', description: 'a poster', folder: '', file: '', source: 'mine', scripts: [] }] };
  const before = await call(deps, 'GET', 'skills');
  assert.deepEqual(before.body.optimizeSkill, { image: 'auto', music: 'auto', video: 'auto' }, '没配就是 auto');
  const put = await call(deps, 'PUT', 'skills/optimize', { image: 'local/poster', music: 'default' });
  assert.equal(put.status, 200);
  assert.equal(put.body.optimizeSkill.image, 'local/poster');
  assert.equal(put.body.optimizeSkill.music, 'default');
  assert.equal(put.body.optimizeSkill.video, 'auto');
  /* 存在 prefs.optimizeSkill 里，不另建存储 */
  assert.deepEqual(prefs.data.optimizeSkill, { image: 'local/poster', music: 'default' });
  const after = await call(deps, 'GET', 'skills');
  assert.equal(after.body.optimizeSkill.image, 'local/poster');
});

test('写一个不存在的技能，是拒绝的', async () => {
  const deps = { prefs: prefsOf(), skills: () => [] };
  const put = await call(deps, 'PUT', 'skills/optimize', { image: 'local/nope' });
  assert.equal(put.status, 400);
  assert.equal(put.error?.extra?.code, 'no-such-skill');
});

test('这里没有的路径，是它自己的 404', async () => {
  const deps = { prefs: prefsOf(), skills: () => [] };
  const got = await call(deps, 'GET', 'skills/nope');
  assert.equal(got.status, 404);
  assert.equal(got.error?.extra?.code, 'no-such-api');
});

test('不给 skills 的时候，走的是既有的技能来源（offeredSkills），不是抛错', async () => {
  /* 这个人自己的技能与装好的，都指到空目录去：这一条只证明「不传也能读」，不证明读到了什么 */
  const empty = mkdtempSync(join(tmpdir(), 'of-skills-empty-'));
  const before = { mine: process.env.OPENFILM_SKILLS, official: process.env.OPENFILM_OFFICIAL_SKILLS, shared: process.env.OPENFILM_SHARED_HOME };
  process.env.OPENFILM_SKILLS = empty;
  process.env.OPENFILM_OFFICIAL_SKILLS = empty;
  process.env.OPENFILM_SHARED_HOME = empty;
  try {
    const deps = { prefs: prefsOf() };
    const got = await call(deps, 'GET', 'skills');
    assert.equal(got.status, 200);
    assert.ok(Array.isArray(got.body.skills), '技能是一个列表');
    for (const one of got.body.skills) {
      assert.equal(typeof one.uid, 'string');
      assert.ok(['image', 'music', 'video', 'other'].includes(one.category));
      assert.equal(typeof one.instructions, 'string');
      assert.ok(Array.isArray(one.refs));
    }
  } finally {
    if (before.mine === undefined) delete process.env.OPENFILM_SKILLS; else process.env.OPENFILM_SKILLS = before.mine;
    if (before.official === undefined) delete process.env.OPENFILM_OFFICIAL_SKILLS; else process.env.OPENFILM_OFFICIAL_SKILLS = before.official;
    if (before.shared === undefined) delete process.env.OPENFILM_SHARED_HOME; else process.env.OPENFILM_SHARED_HOME = before.shared;
    rmSync(empty, { recursive: true, force: true });
  }
});
