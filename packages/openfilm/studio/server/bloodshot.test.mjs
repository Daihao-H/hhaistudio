// @ts-check
/**
 * 程序化影片引擎（bloodshot.mjs）：参数表解析、渲染参数、进度解析、运行时定位。
 * 纯函数级，不拉起真渲染；真渲染在 qa/bloodshot-smoke 里手工跑（见 docs/BLOODSHOT-TUTORIAL）。
 */
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { discardGenerator, filmsIn, locateBloodshot, parseFilmParams, parseRenderLine, planOutput, readGenerators, rememberGenerator, renderArgs, renderEnv, runFilm } from './bloodshot.mjs';

test('parseFilmParams reads float and time rows, including ranges and durations', () => {
  const text = [
    'lift=220ms  (time; default 220ms; 0..500ms; duration 1480ms)  Start of the camera rise',
    'key_x=-2.85  (float; default -2.85; -5.0..5.0)  Left or right position of the key in scene units',
    'glaze=0.215  (float; default 0.215; 0.05..0.8)  Coat roughness of the cup'
  ].join('\n');
  const params = parseFilmParams(text);
  assert.equal(params.length, 3);
  assert.deepEqual(params[0], {
    name: 'lift', kind: 'time', value: 220, default: 220, min: 0, max: 500, unit: 'ms', durationMs: 1480,
    help: 'Start of the camera rise'
  });
  assert.equal(params[1].name, 'key_x');
  assert.equal(params[1].value, -2.85);
  assert.equal(params[1].min, -5);
  assert.equal(params[1].max, 5);
  assert.equal(params[1].unit, '');
  assert.equal(params[2].default, 0.215);
});

test('parseFilmParams ignores help text and empty lines instead of inventing params', () => {
  assert.deepEqual(parseFilmParams(''), []);
  assert.deepEqual(parseFilmParams('Usage: bloodshot [OPTIONS]\n\n  --still <STILL>  Render one still'), []);
});

test('renderArgs never passes --spp (it is an env var) and always carries --set', () => {
  const args = renderArgs({ out: 'C:\\out.mp4', size: '1920x1080', fps: 30, spp: 16, shutterSamples: 1, backend: 'nvenc', sets: { glaze: 0.4 } });
  assert.deepEqual(args, ['-o', 'C:\\out.mp4', '--size', '1920x1080', '--fps', '30', '--backend', 'nvenc', '--shutter-samples', '1', '--set', 'glaze=0.4']);
  assert.equal(args.includes('--spp'), false);
  assert.equal(renderEnv({ spp: 16 }, {}).BLOODSHOT_SPP, '16');
  /* 快门 auto 不传，让影片自己按运动量取 */
  assert.equal(renderArgs({ out: 'a.mp4', shutterSamples: 'auto' }).includes('--shutter-samples'), false);
});

test('parseRenderLine reads the progress line and rejects anything else', () => {
  assert.deepEqual(parseRenderLine('render: frame 45/60 (75%, ~0.1 fps, 302100 ms)'), {
    frame: 45, total: 60, percent: 75, fps: 0.1, elapsedMs: 302100
  });
  assert.equal(parseRenderLine('rendered: D:/x.mp4 (1920x1080 @ 30fps, 60 frames)'), null);
  assert.equal(parseRenderLine('trace: wgpu 1280x720, 48 spp'), null);
});

test('locateBloodshot prefers the env root and falls back to nothing rather than guessing', () => {
  const dir = join(tmpdir(), `bloodshot-locate-${process.pid}`);
  mkdirSync(join(dir, 'films'), { recursive: true });
  const found = locateBloodshot({ env: { HHAI_BLOODSHOT_ROOT: dir }, resourcesPath: '', extra: [] });
  assert.equal(found.root, dir);
  assert.equal(found.films, join(dir, 'films'));
  const empty = locateBloodshot({ env: {}, resourcesPath: '', extra: ['Z:\\nowhere-at-all'] });
  assert.deepEqual(empty, { root: '', films: '', bin: '' });
});

test('locateBloodshot takes the library-root shape too: films/ beside win/bin', () => {
  const root = join(tmpdir(), `bloodshot-lib-${process.pid}`);
  mkdirSync(join(root, 'films'), { recursive: true });
  mkdirSync(join(root, 'win', 'bin'), { recursive: true });
  writeFileSync(join(root, 'films', 'celadon.exe'), '');
  const found = locateBloodshot({ env: {}, resourcesPath: '', extra: [join(root, 'nowhere'), root] });
  assert.equal(found.root, root);
  assert.equal(found.bin, join(root, 'win', 'bin'), 'DLL 目录是 win/bin（不塞进 PATH 影片起不来）');
  assert.deepEqual(filmsIn(found.films).map((one) => one.id), ['celadon']);
});

test('renderArgs only adds --no-verify when the caller asks for it', () => {
  assert.equal(renderArgs({ out: 'a.mp4' }).includes('--no-verify'), false);
  const skipped = renderArgs({ out: 'a.mp4', noVerify: true });
  assert.equal(skipped[skipped.length - 1], '--no-verify');
});

test('filmsIn keeps film executables and drops the ffmpeg/blood/wgpu helpers', () => {
  const dir = join(tmpdir(), `bloodshot-films-${process.pid}`);
  mkdirSync(dir, { recursive: true });
  for (const name of ['celadon.exe', 'copper_relay.exe', 'ffmpeg.exe', 'ffprobe.exe', 'blood.exe', 'wgpu_native.exe', 'notes.txt']) {
    writeFileSync(join(dir, name), '');
  }
  const ids = filmsIn(dir).map((one) => one.id);
  assert.deepEqual(ids, ['celadon', 'copper_relay']);
});

test('planOutput falls back to the studio folder when no project is given, and sanitizes the name', async () => {
  const dataDir = join(tmpdir(), `bloodshot-out-${process.pid}`);
  const plan = await planOutput({ name: '陶瓷杯 / 02', film: 'cele/don' }, dataDir);
  assert.equal(plan.path, '');
  assert.ok(plan.out.startsWith(join(dataDir, 'blood-renders')));
  const file = plan.out.slice(plan.out.replace(/\\/g, '/').lastIndexOf('/') + 1);
  /* 片名进文件名前洗过：不留路径分隔符与空格，时间戳让它唯一 */
  assert.match(file, /^陶瓷杯-02-cele-don-[0-9a-z]+\.mp4$/);
});

test('planOutput ignores a project id it cannot resolve rather than writing somewhere odd', async () => {
  const dataDir = join(tmpdir(), `bloodshot-out-bad-${process.pid}`);
  const plan = await planOutput({ projectId: 'no-such-project-at-all', film: 'celadon' }, dataDir);
  assert.equal(plan.path, '');
  assert.ok(plan.out.includes('blood-renders'));
});

test('a project render is half-written under a dot name, then renamed to the one the asset pane lists', async () => {
  const home = join(tmpdir(), `bloodshot-home-${process.pid}`);
  const before = process.env.OPENFILM_HOME;
  process.env.OPENFILM_HOME = home;
  try {
    const { openProject } = await import('./projects.mjs');
    const project = await openProject(join(tmpdir(), `bloodshot-proj-${process.pid}`), { create: true });
    const plan = await planOutput({ projectId: project.id, name: '画布', film: 'celadon' }, home);
    const file = plan.path.slice('assets/blood/'.length);
    assert.match(plan.path, /^assets\/blood\/画布-celadon-[0-9a-z]+\.mp4$/);
    /* 半成品以点开头：影片自己会在后面再挂 `.bloodshot-tmp.mp4`，两种名字都不进素材面板 */
    assert.equal(plan.out, join(project.path, 'assets', 'blood', `.${file}.part.mp4`));
    assert.equal(plan.final, join(project.path, 'assets', 'blood', file));
    /* 有工程才带 projectPath：渲染完参数要记到工程的旁挂索引里（film.html 不动） */
    assert.equal(plan.projectPath, project.path);
  } finally {
    if (before === undefined) delete process.env.OPENFILM_HOME; else process.env.OPENFILM_HOME = before;
  }
});

/* 真机踩到的：影片失败时输出已经被按行分发掉了，错误消息只剩「退出码 1：」，
   /render 里那条「认 verify 就跳过预检重跑」的判断就永远认不出来。所以失败消息必须带整场输出。 */
test('runFilm keeps the whole output in the failure message even when it ends with a newline', async () => {
  const error = await runFilm({
    exe: process.execPath,
    args: ['-e', 'console.log("bloodshot error [ErrorKind.Verify]: pre-render verify failed"); process.exit(3)']
  }).then(() => null, (e) => e);
  assert.ok(error instanceof Error);
  assert.match(error.message, /退出码 3/);
  assert.match(error.message, /ErrorKind\.Verify/);
});

test('runFilm hands the whole output back on success too', async () => {
  const done = await runFilm({ exe: process.execPath, args: ['-e', 'console.log("frame 48/48 (100%, ~1 fps, 1000 ms)")'] });
  assert.equal(done.code, 0);
  assert.match(done.log, /frame 48\/48/);
});

/* 生成器索引：参数旁挂在工程里，片段本身还是普通视频片段。五条边界：没有索引当空、坏索引当空、
   新→旧、同一路径只留一条、早一版的名字（不带点）仍能读且写一次就清掉那个会出现在素材列表里的旧文件。 */
test('readGenerators answers an empty list for a project that never made one and for a broken file', async () => {
  const projectPath = join(tmpdir(), `bloodshot-gen-empty-${process.pid}`);
  mkdirSync(join(projectPath, 'assets', 'blood'), { recursive: true });
  assert.deepEqual(await readGenerators(projectPath), []);
  writeFileSync(join(projectPath, 'assets', 'blood', '.generators.json'), '{"items":[{"path":"assets/blood/a.mp4"', 'utf8');
  assert.deepEqual(await readGenerators(projectPath), []);
  writeFileSync(join(projectPath, 'assets', 'blood', '.generators.json'), '{"items":[{"film":"celadon"},"nope"]}', 'utf8');
  assert.deepEqual(await readGenerators(projectPath), []);
});

test('the index is a hidden file, and an older non-hidden one is read once then cleared', async () => {
  const projectPath = join(tmpdir(), `bloodshot-gen-legacy-${process.pid}`);
  mkdirSync(join(projectPath, 'assets', 'blood'), { recursive: true });
  /* 早一版写在 assets/blood/generators.json：会以 JSON 的样子混进素材列表，所以改成隐藏名 */
  writeFileSync(join(projectPath, 'assets', 'blood', 'generators.json'), '{"items":[{"path":"assets/blood/old.mp4","film":"celadon","quality":"draft"}]}', 'utf8');
  assert.deepEqual((await readGenerators(projectPath)).map((one) => one.path), ['assets/blood/old.mp4']);
  await rememberGenerator(projectPath, { path: 'assets/blood/new.mp4', film: 'celadon', quality: 'preview' });
  assert.equal(existsSync(join(projectPath, 'assets', 'blood', 'generators.json')), false);
  assert.equal(existsSync(join(projectPath, 'assets', 'blood', '.generators.json')), true);
  assert.deepEqual((await readGenerators(projectPath)).map((one) => one.path), ['assets/blood/new.mp4', 'assets/blood/old.mp4']);
});

test('rememberGenerator puts the newest first, keeps one record per file, and writes a whole file', async () => {
  const projectPath = join(tmpdir(), `bloodshot-gen-write-${process.pid}`);
  const first = { path: 'assets/blood/a.mp4', film: 'celadon', quality: 'draft', params: { glaze: 0.5 } };
  const second = { path: 'assets/blood/b.mp4', film: 'copper_relay', quality: 'preview', params: { bpm: 96 } };
  await rememberGenerator(projectPath, first);
  await rememberGenerator(projectPath, second);
  const items = await readGenerators(projectPath);
  assert.deepEqual(items.map((one) => one.path), ['assets/blood/b.mp4', 'assets/blood/a.mp4']);
  /* 同一个文件重渲一次：覆盖，不叠两条 */
  await rememberGenerator(projectPath, { ...first, quality: 'final', params: { glaze: 0.7 } });
  const again = await readGenerators(projectPath);
  assert.equal(again.length, 2);
  assert.equal(again[0].quality, 'final');
  assert.deepEqual(again[0].params, { glaze: 0.7 });
  assert.equal(existsSync(join(projectPath, 'assets', 'blood', '.generators.json.tmp')), false);
});

/* 重渲是「把这一条重做一次」（2026-12-29：原先落在播放头处，两条同轨重叠又自动交叉淡化）：
   换成新成片后旧的那份既没有片段再用、也不该再留在工程的素材里。四条边界 —— 有人还在用就不删文件、
   只删索引条目；路径被约束在 assets/blood 里；本来就没记过就不凭空写空索引；删完不留临时文件。 */
const discardProject = (name) => {
  const projectPath = join(tmpdir(), `bloodshot-discard-${name}-${process.pid}`);
  mkdirSync(join(projectPath, 'assets', 'blood'), { recursive: true });
  return projectPath;
};

test('a replaced render loses its record, and its file goes when no clip plays it any more', async () => {
  const projectPath = discardProject('gone');
  const old = 'assets/blood/old-celadon-abc.mp4';
  writeFileSync(join(projectPath, old), 'x');
  writeFileSync(join(projectPath, 'film.html'), '<video id="v" src="assets/blood/new-celadon-def.mp4"></video>', 'utf8');
  await rememberGenerator(projectPath, { path: old, film: 'celadon', quality: 'draft' });
  const done = await discardGenerator(projectPath, old);
  assert.deepEqual(done, { removed: true });
  assert.equal(existsSync(join(projectPath, old)), false);
  assert.deepEqual(await readGenerators(projectPath), []);
  assert.equal(existsSync(join(projectPath, 'assets', 'blood', '.generators.json.tmp')), false);
});

test('a file a copied clip still plays stays on disk: only the record goes', async () => {
  const projectPath = discardProject('used');
  const old = 'assets/blood/old-celadon-abc.mp4';
  writeFileSync(join(projectPath, old), 'x');
  /* 复制过片段：同一个 src 还在 film.html 里 */
  writeFileSync(join(projectPath, 'film.html'), `<video id="a" src="${old}"></video><audio id="b" src='${old}'></audio>`, 'utf8');
  await rememberGenerator(projectPath, { path: old, film: 'celadon', quality: 'draft' });
  const done = await discardGenerator(projectPath, old);
  assert.deepEqual(done, { removed: false, stillUsed: true });
  assert.equal(existsSync(join(projectPath, old)), true);
  assert.deepEqual(await readGenerators(projectPath), []);
});

test('discard refuses anything outside assets/blood, and leaves a project that never recorded it alone', async () => {
  const projectPath = discardProject('guard');
  writeFileSync(join(projectPath, 'film.html'), '<video id="v" src="assets/blood/a.mp4"></video>', 'utf8');
  writeFileSync(join(projectPath, 'assets', 'blood', 'a.mp4'), 'x');
  for (const path of ['assets/a.mp4', 'assets/blood/../a.mp4', 'assets/blood/a.txt', '']) {
    const done = await discardGenerator(projectPath, path);
    assert.equal(done.removed, false, path);
  }
  assert.equal(existsSync(join(projectPath, 'assets', 'blood', 'a.mp4')), true);
  /* 没记过这一条：不写空索引 */
  const fresh = discardProject('fresh');
  assert.deepEqual(await discardGenerator(fresh, 'assets/blood/never-recorded.mp4'), { removed: false, why: 'not on disk' });
  assert.equal(existsSync(join(fresh, 'assets', 'blood', '.generators.json')), false);
});
